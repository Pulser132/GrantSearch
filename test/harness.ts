import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { createWorker, type Deps, type Email } from "../src/worker";

export const PASSWORD = "test-shared-password";
export const DAY_MS = 24 * 60 * 60 * 1000;

export function fakeClock(start = "2026-10-19T14:00:00Z") {
  let t = Date.parse(start);
  return {
    now: () => new Date(t),
    advance: (ms: number) => void (t += ms),
  };
}

/** Fakes for the edges: Grants.gov upstream, email, clock. */
export function setup(start?: string) {
  const clock = fakeClock(start);
  const sent: Email[] = [];
  const upstream = {
    requests: [] as { url: string; body: any }[],
    handler: (async () => new Response("no fake upstream configured", { status: 500 })) as (req: { url: string; body: any }) => Promise<Response>,
  };
  const deps: Deps = {
    now: clock.now,
    fetchUpstream: async (input, init) => {
      const req = { url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined };
      upstream.requests.push(req);
      return upstream.handler(req);
    },
    sendEmail: async (email) => void sent.push(email),
  };
  const worker = createWorker(deps);

  async function fetch(path: string, init?: RequestInit & { cookie?: string }) {
    const headers = new Headers(init?.headers);
    if (init?.cookie) headers.set("cookie", init.cookie);
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request(`https://grants.test${path}`, { ...init, headers, redirect: "manual" }) as Request<unknown, IncomingRequestCfProperties>, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }

  async function runScheduled(cron = "0 * * * *") {
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController({ cron, scheduledTime: clock.now().getTime() }), env, ctx);
    await waitOnExecutionContext(ctx);
  }

  async function login(password = PASSWORD) {
    const res = await fetch("/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password }),
    });
    const cookie = res.headers.get("set-cookie")?.split(";")[0];
    return { res, cookie };
  }

  return { clock, sent, upstream, fetch, runScheduled, login };
}

export interface FakeHit {
  id: string;
  title: string;
  status?: "posted" | "forecasted";
  closeDate?: string;
  openDate?: string;
  agency?: string;
  applicantTypes?: string[];
  fundingInstruments?: string[];
}

/** A Grants.gov search2 success body in the recorded shape. */
export function searchBody(hits: FakeHit[]) {
  return {
    errorcode: 0,
    msg: "Webservice Succeeds",
    data: {
      hitCount: hits.length,
      startRecord: 0,
      oppHits: hits.map((h) => ({
        id: h.id,
        number: `NUM-${h.id}`,
        title: h.title,
        agencyCode: "EPA",
        agency: h.agency ?? "Environmental Protection Agency",
        openDate: h.openDate ?? "09/22/2026",
        closeDate: h.closeDate ?? "",
        oppStatus: h.status ?? "posted",
        docType: h.status === "forecasted" ? "forecast" : "synopsis",
        cfdaList: ["66.458"],
        ...(h.applicantTypes && { applicantTypes: h.applicantTypes }),
        ...(h.fundingInstruments && { fundingInstruments: h.fundingInstruments }),
      })),
    },
  };
}

export const json = (body: unknown) => Response.json(body);

/** Serve hits per queried status. */
export function serve(upstream: ReturnType<typeof setup>["upstream"], byStatus: Partial<Record<"posted" | "forecasted", FakeHit[]>>) {
  upstream.handler = async (req) => json(searchBody(byStatus[req.body.oppStatuses as "posted" | "forecasted"] ?? []));
}
