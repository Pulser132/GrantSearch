import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { json, searchBody, serve, setup } from "./harness";

async function listPage(ctx: ReturnType<typeof setup>) {
  const { cookie } = await ctx.login();
  return (await ctx.fetch("/", { cookie })).text();
}

describe("hourly search", () => {
  it("stores opportunities and shows relevant ones in the table", async () => {
    const ctx = setup();
    serve(ctx.upstream, {
      posted: [
        { id: "1", title: "Wastewater Infrastructure Grant", closeDate: "12/31/2026" },
        { id: "2", title: "Rolling Stormwater Fund" },
      ],
      forecasted: [{ id: "3", title: "PFAS Treatment Forecast", status: "forecasted" }],
    });
    await ctx.runScheduled();
    const page = await listPage(ctx);
    expect(page).toContain("Wastewater Infrastructure Grant");
    expect(page).toContain("2026-12-31");
    expect(page).toContain("rolling");
    expect(page).toContain("open");
    expect(page).toContain("forecasted");
    expect(page).toContain("Grants.gov");
    expect(page).toContain("https://www.grants.gov/search-results-detail/1");
  });
});

describe("search request", () => {
  it("makes one call per status with the seed terms joined by OR", async () => {
    const ctx = setup();
    serve(ctx.upstream, {});
    await ctx.runScheduled();
    expect(ctx.upstream.requests.map((r) => r.body.oppStatuses).sort()).toEqual(["forecasted", "posted"]);
    for (const r of ctx.upstream.requests) {
      expect(r.url).toBe("https://api.grants.gov/v1/api/search2");
      expect(r.body.keyword).toBe("sewer OR wastewater OR stormwater OR PFAS OR biosolids");
    }
  });
});

describe("refresh", () => {
  it("updates records in place without duplicates", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [{ id: "1", title: "Sewer Fund", closeDate: "12/31/2026" }] });
    await ctx.runScheduled();
    serve(ctx.upstream, { posted: [{ id: "1", title: "Sewer Fund (extended)", closeDate: "01/31/2027" }] });
    await ctx.runScheduled();
    const page = await listPage(ctx);
    expect(page.match(/Sewer Fund/g)).toHaveLength(1);
    expect(page).toContain("Sewer Fund (extended)");
    expect(page).toContain("2027-01-31");
  });

  it("decodes HTML entities in titles", async () => {
    const ctx = setup();
    serve(ctx.upstream, { posted: [{ id: "1", title: "Sewer &amp; Water Fund&rsquo;s Round" }] });
    await ctx.runScheduled();
    expect(await listPage(ctx)).toContain("Sewer &amp; Water Fund\u2019s Round");
  });
});

describe("relevance", () => {
  it("stores but hides description-only matches and wrong applicant types", async () => {
    const ctx = setup();
    serve(ctx.upstream, {
      posted: [
        { id: "1", title: "Research Cooperative Agreement" },
        { id: "2", title: "Sewer Research Fellowship", applicantTypes: ["12"] },
        { id: "3", title: "Sewer Works", applicantTypes: ["12", "02"] },
      ],
    });
    await ctx.runScheduled();
    const page = await listPage(ctx);
    expect(page).not.toContain("Research Cooperative Agreement");
    expect(page).not.toContain("Sewer Research Fellowship");
    expect(page).toContain("Sewer Works");
    const { results } = await env.DB.prepare("SELECT id, relevant FROM opportunity ORDER BY id").all();
    expect(results).toEqual([
      { id: "1", relevant: 0 },
      { id: "2", relevant: 0 },
      { id: "3", relevant: 1 },
    ]);
  });

  it("records when a record first became relevant, once", async () => {
    const ctx = setup("2026-10-19T14:00:00Z");
    serve(ctx.upstream, { posted: [{ id: "1", title: "Sewer Works", applicantTypes: ["12"] }] });
    await ctx.runScheduled();
    const firstSeen = async () =>
      (await env.DB.prepare("SELECT first_relevant_at AS t FROM opportunity WHERE id = '1'").first<{ t: string | null }>())!.t;
    expect(await firstSeen()).toBeNull();

    ctx.clock.advance(60 * 60 * 1000);
    serve(ctx.upstream, { posted: [{ id: "1", title: "Sewer Works", applicantTypes: ["02"] }] });
    await ctx.runScheduled();
    expect(await firstSeen()).toBe("2026-10-19T15:00:00.000Z");

    ctx.clock.advance(60 * 60 * 1000);
    await ctx.runScheduled();
    expect(await firstSeen()).toBe("2026-10-19T15:00:00.000Z");
  });
});

describe("funding type", () => {
  it("maps loans and principal forgiveness", async () => {
    const ctx = setup();
    serve(ctx.upstream, {
      posted: [
        { id: "1", title: "Sewer Low-Interest Loan Program" },
        { id: "2", title: "Wastewater Principal Forgiveness Round" },
      ],
    });
    await ctx.runScheduled();
    const page = await listPage(ctx);
    expect(page).toContain("<td>loan</td>");
    expect(page).toContain("<td>principal forgiveness</td>");
  });
});

describe("bad upstream", () => {
  async function seeded() {
    const ctx = setup();
    serve(ctx.upstream, { posted: [{ id: "1", title: "Sewer Works", closeDate: "12/31/2026" }] });
    await ctx.runScheduled();
    return ctx;
  }

  const failures: [string, () => Promise<Response>][] = [
    ["HTTP 500", async () => new Response("boom", { status: 500 })],
    ["a timeout", async () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
    ["non-JSON", async () => new Response("<html>oops</html>")],
    ["an error code", async () => json({ errorcode: 5, msg: "Nope" })],
    ["a wrong shape", async () => json({ errorcode: 0, data: { hitCount: 1, oppHits: "x" } })],
    ["a malformed hit among good ones", async () => json({ errorcode: 0, data: { hitCount: 2, oppHits: [{ id: "9", title: "Sewer Bad Neighbour" }, { title: "no id" }] } })],
  ];

  for (const [name, handler] of failures) {
    it(`leaves stored data intact on ${name}`, async () => {
      const ctx = await seeded();
      ctx.upstream.handler = handler;
      await ctx.runScheduled();
      const page = await listPage(ctx);
      expect(page).toContain("Sewer Works");
      expect(page).toContain("2026-12-31");
      expect(page).not.toContain("Sewer Bad Neighbour");
    });
  }

  it("does not let one failing status block the other", async () => {
    const ctx = setup();
    ctx.upstream.handler = async (req) =>
      req.body.oppStatuses === "posted"
        ? new Response("boom", { status: 500 })
        : json(searchBody([{ id: "3", title: "PFAS Forecast", status: "forecasted" }]));
    await ctx.runScheduled();
    expect(await listPage(ctx)).toContain("PFAS Forecast");
  });
});
