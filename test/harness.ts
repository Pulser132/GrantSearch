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
  const deps: Deps = {
    now: clock.now,
    fetchUpstream: async () => new Response("no fake upstream configured", { status: 500 }),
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

  return { clock, sent, fetch, runScheduled, login };
}
