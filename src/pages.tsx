import type { FC, PropsWithChildren } from "hono/jsx";
import searchConfig from "../config/search.json";
import { sameTerm } from "./textSearch";

const Layout: FC<PropsWithChildren<{ title: string }>> = ({ title, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title} · GrantSearch</title>
    </head>
    <body>
      <main>{children}</main>
    </body>
  </html>
);

export const LoginPage: FC<{ error?: boolean }> = ({ error }) => (
  <Layout title="Sign in">
    <h1>GrantSearch</h1>
    <form method="post" action="/login">
      <label>
        Password <input type="password" name="password" required autofocus />
      </label>
      <button type="submit">Sign in</button>
      {error && <p role="alert">Incorrect password.</p>}
    </form>
  </Layout>
);

export interface OpportunityRow {
  id: string;
  title: string;
  source: string;
  agency: string | null;
  funding_type: "grant" | "loan" | "principal_forgiveness";
  status: string;
  close_date: string | null;
  official_url: string | null;
  /** Hidden by the relevance rule unless the toggle is on. */
  filtered_out: boolean;
}

/** Query-string values; the empty default is Open + forecasted. */
const STATUS_FILTERS = { "": "Open + forecasted", posted: "Open", forecasted: "Forecasted", closed: "Closed" } as const;
export type StatusFilter = keyof typeof STATUS_FILTERS;

export function parseStatusFilter(value: string | undefined): StatusFilter {
  return value === "posted" || value === "forecasted" || value === "closed" ? value : "";
}

export interface ListView {
  status: StatusFilter;
  showFilteredOut: boolean;
  /** Free-text search, matched like one more chip. */
  q: string;
  chips: string[];
}

function listUrl({ status, showFilteredOut, q, chips }: ListView): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (showFilteredOut) params.set("filtered", "1");
  if (q) params.set("q", q);
  for (const chip of chips) params.append("chip", chip);
  return params.size ? `/?${params}` : "/";
}

const FUNDING_LABEL = { grant: "grant", loan: "loan", principal_forgiveness: "principal forgiveness" } as const;

export const ListPage: FC<{ opportunities: OpportunityRow[]; view: ListView; hiddenMatches: number }> = ({
  opportunities,
  view,
  hiddenMatches,
}) => (
  <Layout title="Grant opportunities">
    <h1>Grant opportunities</h1>
    <form method="get" action="/">
      <label>
        Search <input type="search" name="q" value={view.q} />
      </label>{" "}
      <label>
        Add keyword <input type="text" name="chip" />
      </label>{" "}
      <label>
        Status{" "}
        <select name="status">
          {Object.entries(STATUS_FILTERS).map(([value, label]) => (
            <option value={value} selected={value === view.status}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {view.chips.map((chip) => (
        <input type="hidden" name="chip" value={chip} />
      ))}
      {view.showFilteredOut && <input type="hidden" name="filtered" value="1" />}
      <button type="submit">Apply</button>
    </form>
    <p>
      Keywords:
      {view.chips.map((chip, i) => (
        <>
          {" "}
          <a href={listUrl({ ...view, chips: view.chips.filter((c) => c !== chip) })} id={`remove-chip-${i}`} aria-label={`Remove keyword ${chip}`}>
            {chip} ×
          </a>
        </>
      ))}
      {searchConfig.terms
        .filter((term) => !view.chips.some((chip) => sameTerm(chip, term)))
        .map((term) => (
          <>
            {" "}
            <a href={listUrl({ ...view, chips: [...view.chips, term] })} id={`add-chip-${term}`} aria-label={`Add keyword ${term}`}>
              + {term}
            </a>
          </>
        ))}
    </p>
    <p>
      <a href={listUrl({ ...view, showFilteredOut: !view.showFilteredOut })} id="filtered-toggle">
        {view.showFilteredOut ? "Hide filtered-out" : "Show filtered-out"}
      </a>
    </p>
    {hiddenMatches > 0 && (
      <p>
        {hiddenMatches} more {hiddenMatches === 1 ? "match is" : "matches are"} filtered-out.{" "}
        <a href={listUrl({ ...view, showFilteredOut: true })} id="include-filtered">
          {hiddenMatches === 1 ? "Include it" : "Include them"}
        </a>
      </p>
    )}
    {opportunities.length === 0 ? (
      <p>No opportunities to show.</p>
    ) : (
      <table>
        <thead>
          <tr>
            <th>Title</th>
            <th>Agency</th>
            <th>Source</th>
            <th>Funding type</th>
            <th>Status</th>
            <th>Closes</th>
          </tr>
        </thead>
        <tbody>
          {opportunities.map((o) => (
            <tr>
              <td>
                {o.official_url ? <a href={o.official_url}>{o.title}</a> : o.title}
                {o.filtered_out && <> <small>filtered-out</small></>}
              </td>
              <td>{o.agency}</td>
              <td>{o.source}</td>
              <td>{FUNDING_LABEL[o.funding_type]}</td>
              <td>{o.status === "posted" ? "open" : o.status}</td>
              <td>{o.close_date ?? "rolling"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </Layout>
);
