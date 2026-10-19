import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Env } from "./env";
import { ListPage, LoginPage } from "./pages";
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
    const { results } = await c.env.DB.prepare("SELECT id, title FROM opportunity ORDER BY title").all<{
      id: string;
      title: string;
    }>();
    return c.html(<ListPage opportunities={results} />);
  });

  return {
    fetch: app.fetch,
    // Jobs (search, detail, digest) arrive in later tickets.
    async scheduled() {},
  };
}
