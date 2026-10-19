import { describe, expect, it } from "vitest";
import { DAY_MS, setup } from "./harness";

describe("access control", () => {
  it("redirects any unauthenticated page to login and reveals nothing else", async () => {
    const { fetch } = setup();
    for (const path of ["/", "/anything/else"]) {
      const res = await fetch(path);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/login");
      expect(await res.text()).toBe("");
    }
  });

  it("serves only the login page to an unauthenticated visitor", async () => {
    const { fetch } = setup();
    const res = await fetch("/login");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('type="password"');
  });

  it("signs in with the correct password and shows the list page", async () => {
    const { fetch, login } = setup();
    const { res, cookie } = await login();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
    expect(cookie).toBeTruthy();

    const page = await fetch("/", { cookie });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Grant opportunities");
  });

  it("does not sign in with a wrong password", async () => {
    const { fetch, login } = setup();
    const { res, cookie } = await login("wrong");
    expect(res.status).toBe(401);
    expect(cookie).toBeUndefined();
    expect(await res.text()).toContain("Incorrect password");
    expect((await fetch("/")).status).toBe(302);
  });
});

describe("session cookie", () => {
  it("is persistent: it carries a long max-age and works on later visits", async () => {
    const { fetch, login, clock } = setup();
    const { res, cookie } = await login();
    const maxAge = Number(/Max-Age=(\d+)/i.exec(res.headers.get("set-cookie")!)![1]);
    expect(maxAge).toBeGreaterThanOrEqual(30 * 24 * 60 * 60);
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);

    clock.advance(20 * DAY_MS);
    expect((await fetch("/", { cookie })).status).toBe(200);
  });

  it("is rejected once it has expired", async () => {
    const { fetch, login, clock } = setup();
    const { cookie } = await login();
    clock.advance(400 * DAY_MS);
    expect((await fetch("/", { cookie })).status).toBe(302);
  });

  it("is rejected when tampered with", async () => {
    const { fetch, login } = setup();
    const { cookie } = await login();
    const [name, value] = cookie!.split("=");
    const [payload, sig] = value.split(".");
    const forgedExpiry = String(Number(payload) + 10 * DAY_MS);
    for (const forged of [`${forgedExpiry}.${sig}`, `${payload}.${sig.slice(0, -2)}AA`, "garbage"]) {
      expect((await fetch("/", { cookie: `${name}=${forged}` })).status).toBe(302);
    }
  });
});

describe("scheduled entry point", () => {
  it("runs under the harness with a fake clock and test secrets", async () => {
    const { runScheduled } = setup();
    await expect(runScheduled()).resolves.toBeUndefined();
  });
});

describe("test email (transport spike)", () => {
  it("requires a session and sends through the email dependency", async () => {
    const ctx = setup();
    expect((await ctx.fetch("/admin/test-email?to=a@b.test", { method: "POST" })).status).toBe(302);
    const { cookie } = await ctx.login();
    const res = await ctx.fetch("/admin/test-email?to=a@b.test", { method: "POST", cookie });
    expect(res.status).toBe(200);
    expect(ctx.sent.map((e) => e.to)).toEqual(["a@b.test"]);
  });
});
