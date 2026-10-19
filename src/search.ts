import searchConfig from "../config/search.json";
import type { Env } from "./env";
import type { Deps } from "./worker";

const SEARCH_URL = "https://api.grants.gov/v1/api/search2";
const STATUSES = ["forecasted", "posted"] as const;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const TIMEOUT_MS = 15_000;
const ELIGIBLE_APPLICANT_TYPES = ["01", "02", "25", "99"];

export type FundingType = "grant" | "loan" | "principal_forgiveness";

interface Hit {
  id: string;
  number: string | null;
  title: string;
  agency: string | null;
  status: (typeof STATUSES)[number];
  openDate: string | null;
  closeDate: string | null;
  applicantTypes: string[] | null;
  fundingType: FundingType | null;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—",
};

function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec, hex, name) => {
    if (dec) return String.fromCodePoint(Number(dec));
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return ENTITIES[name.toLowerCase()] ?? m;
  });
}

/** Grants.gov dates are MM/DD/YYYY; empty means none. */
function parseDate(s: unknown): string | null {
  const m = typeof s === "string" ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s) : null;
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
}

/** Null means the search result does not say, so a stored value is left alone. */
function mapFundingType(title: string, instruments: unknown): FundingType | null {
  const t = title.toLowerCase();
  if (t.includes("principal forgiveness")) return "principal_forgiveness";
  if (/\bloans?\b/.test(t)) return "loan";
  return Array.isArray(instruments) && instruments.length > 0 ? "grant" : null;
}

function parseHit(raw: any, queriedStatus: (typeof STATUSES)[number]): Hit {
  if (!raw || typeof raw.id !== "string" || !raw.id || typeof raw.title !== "string" || !raw.title) {
    throw new Error("malformed hit");
  }
  const title = decodeEntities(raw.title);
  return {
    id: raw.id,
    number: typeof raw.number === "string" ? raw.number : null,
    title,
    agency: typeof raw.agency === "string" ? decodeEntities(raw.agency) : null,
    status: raw.oppStatus === "forecasted" || raw.oppStatus === "posted" ? raw.oppStatus : queriedStatus,
    openDate: parseDate(raw.openDate),
    closeDate: parseDate(raw.closeDate),
    applicantTypes: Array.isArray(raw.applicantTypes) ? raw.applicantTypes.map(String) : null,
    fundingType: mapFundingType(title, raw.fundingInstruments),
  };
}

async function fetchStatus(deps: Deps, status: (typeof STATUSES)[number]): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await deps.fetchUpstream(SEARCH_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "GrantSearch (municipal authority grant finder)" },
      body: JSON.stringify({
        keyword: searchConfig.terms.join(" OR "),
        oppStatuses: status,
        rows: PAGE_SIZE,
        startRecordNum: page * PAGE_SIZE,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Grants.gov search returned HTTP ${res.status}`);
    const body: any = await res.json();
    if (body?.errorcode !== 0 || !Array.isArray(body?.data?.oppHits) || typeof body.data.hitCount !== "number") {
      throw new Error(`Grants.gov search failed: ${body?.msg ?? "unexpected response"}`);
    }
    hits.push(...body.data.oppHits.map((h: unknown) => parseHit(h, status)));
    if (body.data.oppHits.length === 0 || hits.length >= body.data.hitCount) return hits;
  }
  throw new Error("Grants.gov search returned too many pages");
}

/** Relevant: eligible applicant, actionable status, keyword in the title or program title. */
export function isRelevant(o: {
  title: string;
  program_title: string | null;
  status: string;
  applicant_types: string | null;
}): boolean {
  if (o.status !== "forecasted" && o.status !== "posted") return false;
  // Applicant types arrive with detail; until then the search result alone cannot rule a record out.
  if (o.applicant_types !== null) {
    const types: string[] = JSON.parse(o.applicant_types);
    if (!types.some((t) => ELIGIBLE_APPLICANT_TYPES.includes(t))) return false;
  }
  const text = `${o.title} ${o.program_title ?? ""}`.toLowerCase();
  return searchConfig.terms.some((term) => text.includes(term.toLowerCase()));
}

async function upsert(db: D1Database, hits: Hit[], nowIso: string) {
  if (hits.length === 0) return;
  const stmt = db.prepare(
    `INSERT INTO opportunity (id, title, number, agency, funding_type, status, open_date, close_date, applicant_types, official_url, last_seen_at)
     VALUES (?1, ?2, ?3, ?4, COALESCE(?5, 'grant'), ?6, ?7, ?8, ?9, ?10, ?11)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title, number = excluded.number, agency = excluded.agency,
       funding_type = COALESCE(?5, funding_type), status = excluded.status,
       open_date = excluded.open_date, close_date = excluded.close_date,
       applicant_types = COALESCE(excluded.applicant_types, applicant_types),
       official_url = excluded.official_url, last_seen_at = excluded.last_seen_at`,
  );
  // One batch is one transaction: a status's results land whole or not at all.
  await db.batch(
    hits.map((h) =>
      stmt.bind(
        h.id, h.title, h.number, h.agency, h.fundingType, h.status, h.openDate, h.closeDate,
        h.applicantTypes && JSON.stringify(h.applicantTypes),
        `https://www.grants.gov/search-results-detail/${h.id}`,
        nowIso,
      ),
    ),
  );
}

async function recomputeRelevance(db: D1Database, nowIso: string) {
  const { results } = await db
    .prepare("SELECT id, title, program_title, status, applicant_types, relevant FROM opportunity")
    .all<{ id: string; title: string; program_title: string | null; status: string; applicant_types: string | null; relevant: number }>();
  const update = db.prepare(
    "UPDATE opportunity SET relevant = ?2, first_relevant_at = CASE WHEN ?2 = 1 THEN COALESCE(first_relevant_at, ?3) ELSE first_relevant_at END WHERE id = ?1",
  );
  const changed = results.filter((r) => isRelevant(r) !== (r.relevant === 1));
  if (changed.length) await db.batch(changed.map((r) => update.bind(r.id, isRelevant(r) ? 1 : 0, nowIso)));
}

/** The hourly Search job. A failing status leaves stored data untouched and never blocks the other. */
export async function runSearch(deps: Deps, env: Env): Promise<void> {
  const nowIso = deps.now().toISOString();
  for (const status of STATUSES) {
    try {
      await upsert(env.DB, await fetchStatus(deps, status), nowIso);
    } catch (err) {
      console.error(`search (${status}) failed:`, err);
    }
  }
  await recomputeRelevance(env.DB, nowIso);
}
