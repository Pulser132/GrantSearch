import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Env } from "./env";
import { ListPage, LoginPage, parseStatusFilter, type ListView, type OpportunityRow } from "./pages";
import { matchesRelevanceRule, runSearch } from "./search";
import { matchesTerms, parseSearchText, parseChips } from "./textSearch";
import { issueSession, passwordMatches, SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, verifySession } from "./session";

export interface Email {
  to: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
}

/** The edges of the system, replaced by fakes in tests. */
export interface Deps {
  now: () => Date;
  fetchUpstream: typeof fetch;
  sendEmail: (email: Email) => Promise<void>;
}

export type Worker = Required<Pick<ExportedHandler<Env>, "fetch" | "scheduled">>;

export function createWorker(deps: Deps): Worker {
  const app = new Hono<{ Bindings: Env }>();

  app.get("/login", (c) => c.html(<LoginPage />));

  app.post("/login", async (c) => {
    const form = await c.req.parseBody();
    const given = typeof form.password === "string" ? form.password : "";
    if (!(await passwordMatches(c.env.SHARED_PASSWORD, given))) {
      return c.html(<LoginPage error />, 401);
    }
    setCookie(c, SESSION_COOKIE, await issueSession(c.env.SESSION_SECRET, deps.now()), {
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    return c.redirect("/");
  });

  // Everything below requires a valid session.
  app.use("*", async (c, next) => {
    if (await verifySession(c.env.SESSION_SECRET, getCookie(c, SESSION_COOKIE), deps.now())) return next();
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 302, { location: "/login" });
  });

  app.get("/", async (c) => {
    // The view lives only in the URL, so nothing is saved between visits.
    const view: ListView = {
      status: parseStatusFilter(c.req.query("status")),
      showFilteredOut: c.req.query("filtered") === "1",
      q: parseSearchText(c.req.query("q")),
      chips: parseChips(c.req.queries("chip")),
    };
    const { results } = await c.env.DB.prepare(
      `SELECT id, title, program_title, source, agency, funding_type, status, close_date, official_url, applicant_types, relevant, description
       FROM opportunity WHERE status IN (SELECT value FROM json_each(?))
       ORDER BY close_date IS NULL, close_date, title`,
    )
      .bind(JSON.stringify(view.status === "" ? ["posted", "forecasted"] : [view.status]))
      .all<
        Omit<OpportunityRow, "filtered_out"> & {
          program_title: string | null;
          description: string | null;
          applicant_types: string | null;
          relevant: number;
        }
      >();
    const terms = view.q ? [view.q, ...view.chips] : view.chips;
    const matches = results.filter((r) => matchesTerms(terms, [r.title, r.description, r.program_title]));
    // Closed records are never `relevant`, so judge them on the rest of the rule.
    const rows = matches.map((r) => ({ ...r, filtered_out: r.status === "closed" ? !matchesRelevanceRule(r) : r.relevant !== 1 }));
    const shown = view.showFilteredOut ? rows : rows.filter((r) => !r.filtered_out);
    // Only a search offers its hidden matches; the plain list has the toggle for that.
    const hiddenMatches = terms.length ? rows.length - shown.length : 0;
    return c.html(<ListPage opportunities={shown} view={view} hiddenMatches={hiddenMatches} />);
  });

  // Transport spike (#12): lets a signed-in owner prove the deployed sender works.
  app.post("/admin/test-email", async (c) => {
    const to = new URL(c.req.url).searchParams.get("to");
    if (!to) return c.text("Missing ?to=address", 400);
    try {
      await deps.sendEmail({ to, subject: "GrantSearch test email", text: "Sent from the GrantSearch Worker." });
    } catch (err) {
      return c.text(`Send failed: ${err instanceof Error ? err.message : err}`, 502);
    }
    return c.text(`Sent to ${to}`);
  });

  return {
    fetch: app.fetch,
    // The detail and digest jobs arrive in later tickets.
    async scheduled(_controller, env) {
      await runSearch(deps, env);
    },
  };
}
