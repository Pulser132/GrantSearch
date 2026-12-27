import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { DAY_MS, json, searchBody, serve, setup } from "./harness";

const HOUR_MS = 60 * 60 * 1000;

async function view(ctx: ReturnType<typeof setup>, query = "") {
  const { cookie } = await ctx.login();
  const res = await ctx.fetch(`/${query}`, { cookie });
  expect(res.status).toBe(200);
  return res.text();
}

/** What the digest will read to decide a record is new. */
const newRecords = async () =>
  (await env.DB.prepare("SELECT id FROM opportunity WHERE relevant = 1 AND first_relevant_at IS NOT NULL AND digested_at IS NULL ORDER BY id").all<{ id: string }>())
    .results.map((r) => r.id);
const firstRelevantAt = async (id: string) =>
  (await env.DB.prepare("SELECT first_relevant_at AS t FROM opportunity WHERE id = ?").bind(id).first<{ t: string | null }>())!.t;

const sewer = { id: "1", title: "Sewer Works", closeDate: "12/31/2026" };
const other = { id: "2", title: "Stormwater Fund" };
const forecast = { id: "3", title: "PFAS Forecast", status: "forecasted" as const };

describe("closing", () => {
  it("shows a record missing from results only under the Closed status filter", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [sewer, other], forecasted: [forecast] });
    await ctx.runScheduled();
    ctx.clock.advance(HOUR_MS);
    serve(ctx.upstream, { posted: [other] });
    await ctx.runScheduled();

    for (const query of ["", "?status=posted", "?status=forecasted", "?filtered=1"]) {
      const page = await view(ctx, query);
      expect(page).not.toContain("Sewer Works");
      expect(page).not.toContain("PFAS Forecast");
    }
    const closed = await view(ctx, "?status=closed");
    expect(closed).toContain("Sewer Works");
    expect(closed).toContain("PFAS Forecast");
    expect(closed).toContain("<td>closed</td>");
    expect(closed).not.toContain("Stormwater Fund");
  });

  it("closes a record once its close date has passed in Eastern time, even if still in results", async () => {
    const ctx = setup("2026-12-31T14:00:00Z");
    serve(ctx.upstream, { posted: [sewer] });
    await ctx.runScheduled();
    expect(await view(ctx)).toContain("Sewer Works");

    ctx.clock.advance(14 * HOUR_MS); // 2027-01-01 04:00 UTC, still 31 December Eastern
    await ctx.runScheduled();
    expect(await view(ctx)).toContain("Sewer Works");

    ctx.clock.advance(HOUR_MS); // midnight Eastern
    await ctx.runScheduled();
    expect(await view(ctx)).not.toContain("Sewer Works");
    expect(await view(ctx, "?status=closed")).toContain("Sewer Works");
  });

  it("closes past-date records even while Grants.gov is failing", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [sewer, other] });
    await ctx.runScheduled();
    ctx.clock.advance(90 * DAY_MS);
    ctx.upstream.handler = async () => new Response("boom", { status: 500 });
    await ctx.runScheduled();
    const page = await view(ctx);
    expect(page).not.toContain("Sewer Works");
    expect(page).toContain("Stormwater Fund");
  });

  it("does not close missing records when either status search failed", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [other], forecasted: [forecast] });
    await ctx.runScheduled();
    // The forecast may have moved to posted, which we cannot see this hour.
    ctx.upstream.handler = async (req) =>
      req.body.oppStatuses === "posted" ? new Response("boom", { status: 500 }) : json(searchBody([]));
    await ctx.runScheduled();
    const page = await view(ctx);
    expect(page).toContain("PFAS Forecast");
    expect(page).toContain("Stormwater Fund");
  });

  it("does not close missing records when the results came back short", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [sewer, other] });
    await ctx.runScheduled();
    ctx.upstream.handler = async (req) => {
      const body = searchBody(req.body.oppStatuses === "posted" && req.body.startRecordNum === 0 ? [other] : []);
      if (req.body.oppStatuses === "posted") body.data.hitCount = 2;
      return json(body);
    };
    await ctx.runScheduled();
    expect(await view(ctx)).toContain("Sewer Works");
  });

  it("keeps a forecast that becomes posted open", async () => {
    const ctx = setup();
    serve(ctx.upstream, { forecasted: [forecast] });
    await ctx.runScheduled();
    serve(ctx.upstream, { posted: [{ ...forecast, status: "posted" }] });
    await ctx.runScheduled();
    expect(await view(ctx, "?status=posted")).toContain("PFAS Forecast");
  });
});

describe("closed records and newness", () => {
  it("is not new after closing, nor again after reopening", async () => {
    const ctx = setup("2026-10-19T14:00:00Z");
    serve(ctx.upstream, { posted: [sewer, other] });
    await ctx.runScheduled();
    expect(await newRecords()).toEqual(["1", "2"]);

    ctx.clock.advance(HOUR_MS);
    serve(ctx.upstream, { posted: [other] });
    await ctx.runScheduled();
    expect(await newRecords()).toEqual(["2"]);

    ctx.clock.advance(HOUR_MS);
    serve(ctx.upstream, { posted: [sewer, other] });
    await ctx.runScheduled();
    expect(await view(ctx)).toContain("Sewer Works");
    expect(await firstRelevantAt("1")).toBe("2026-10-19T14:00:00.000Z");
  });

  it("never marks a record new when it is already past its close date at first sight", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [{ ...sewer, closeDate: "10/01/2026" }] });
    await ctx.runScheduled();
    expect(await firstRelevantAt("1")).toBeNull();
    expect(await newRecords()).toEqual([]);
    expect(await view(ctx, "?status=closed")).toContain("Sewer Works");
  });
});

describe("status filter", () => {
  async function seeded() {
    const ctx = setup();
    serve(ctx.upstream, { posted: [other], forecasted: [forecast] });
    await ctx.runScheduled();
    return ctx;
  }

  it("defaults to Open + forecasted", async () => {
    const ctx = await seeded();
    const page = await view(ctx);
    expect(page).toContain("Stormwater Fund");
    expect(page).toContain("PFAS Forecast");
    expect(page).toMatch(/<option value="" selected="">Open \+ forecasted<\/option>/);
    expect(await view(ctx, "?status=nonsense")).toMatch(/<option value="" selected="">/);
  });

  it("narrows to Open or Forecasted", async () => {
    const ctx = await seeded();
    const open = await view(ctx, "?status=posted");
    expect(open).toContain("Stormwater Fund");
    expect(open).not.toContain("PFAS Forecast");
    expect(open).toMatch(/<option value="posted" selected="">Open<\/option>/);
    const forecasted = await view(ctx, "?status=forecasted");
    expect(forecasted).not.toContain("Stormwater Fund");
    expect(forecasted).toContain("PFAS Forecast");
  });
});

describe("show filtered-out toggle", () => {
  const toggle = (page: string) => /<a href="([^"]*)" id="filtered-toggle">([^<]*)<\/a>/.exec(page)!;
  const follow = (href: string) => href.replaceAll("&amp;", "&").slice(1);

  it("reveals not-relevant records in one click and switches back", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [other, { id: "9", title: "Research Agreement" }] });
    await ctx.runScheduled();

    const before = await view(ctx);
    expect(before).not.toContain("Research Agreement");
    expect(toggle(before)[2]).toBe("Show filtered-out");

    const shown = await view(ctx, follow(toggle(before)[1]!));
    expect(shown).toContain("Research Agreement");
    expect(shown).toContain("Stormwater Fund");
    expect(shown.match(/<small>filtered-out<\/small>/g)).toHaveLength(1);
    expect(toggle(shown)[2]).toBe("Hide filtered-out");

    expect(await view(ctx, follow(toggle(shown)[1]!))).not.toContain("Research Agreement");
  });

  it("keeps the status filter, and applies to closed records too", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [sewer, { id: "9", title: "Research Agreement" }] });
    await ctx.runScheduled();
    serve(ctx.upstream, { posted: [other] });
    await ctx.runScheduled();

    const closed = await view(ctx, "?status=closed");
    expect(closed).toContain("Sewer Works");
    expect(closed).not.toContain("Research Agreement");
    const all = await view(ctx, follow(toggle(closed)[1]!));
    expect(all).toContain("Sewer Works");
    expect(all).toContain("Research Agreement");
    expect(all).not.toContain("Stormwater Fund");
    // Changing status through the form keeps the toggle on.
    expect(all).toContain('<input type="hidden" name="filtered" value="1"/>');
  });
});
