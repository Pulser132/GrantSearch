import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { serve, setup } from "./harness";

type Ctx = ReturnType<typeof setup>;

async function view(ctx: Ctx, query = "") {
  const { cookie } = await ctx.login();
  const res = await ctx.fetch(`/${query}`, { cookie });
  expect(res.status).toBe(200);
  return res.text();
}

const search = (q: string, ...chips: string[]) =>
  `?${new URLSearchParams([["q", q], ...chips.map((c) => ["chip", c])])}`;

/** Which of the seeded records the table lists. */
const listed = (page: string) => [...page.matchAll(/search-results-detail\/(\w+)"/g)].map((m) => m[1]!).sort();

/** Follow a rendered link by id. */
function href(page: string, id: string) {
  const m = new RegExp(`<a href="([^"]*)" id="${id}"`).exec(page);
  return m?.[1]!.replaceAll("&amp;", "&").slice(1);
}

/** Description and program name arrive with the Detail job, so seed them directly. */
const detail = (id: string, description: string, programTitle: string | null = null) =>
  env.DB.prepare("UPDATE opportunity SET description = ?2, program_title = ?3 WHERE id = ?1").bind(id, description, programTitle).run();

async function seeded() {
  const ctx = setup();
  serve(ctx.upstream, {
    posted: [
      { id: "1", title: "Sewer PFAS Design Grant" },
      { id: "2", title: "Wastewater Plant Upgrades" },
      { id: "3", title: "Stormwater Fund" },
      { id: "9", title: "Research Agreement" },
    ],
  });
  await ctx.runScheduled();
  await detail("2", "Covers engineering DESIGN work and PFAS\n  monitoring of Combined   Sewer outfalls.");
  await detail("3", "Green roofs.", "Clean Water Resilience Program");
  await detail("9", "A study of PFAS design.");
  return ctx;
}

describe("free-text search", () => {
  it("finds an opportunity by a word in title, description or program name", async () => {
    const ctx = await seeded();
    expect(listed(await view(ctx, search("upgrades")))).toEqual(["2"]);
    expect(listed(await view(ctx, search("roofs")))).toEqual(["3"]);
    expect(listed(await view(ctx, search("resilience")))).toEqual(["3"]);
    expect(listed(await view(ctx, search("zzz")))).toEqual([]);
    expect(listed(await view(ctx, search("   ")))).toEqual(["1", "2", "3"]);
  });

  it("keeps the search words in the box", async () => {
    const ctx = await seeded();
    expect(await view(ctx, search('"><script>'))).toContain('name="q" value="&quot;&gt;&lt;script&gt;"');
  });
});

describe("keyword chips", () => {
  it("narrows with AND across two chips, and with the search box", async () => {
    const ctx = await seeded();
    expect(listed(await view(ctx, search("", "PFAS")))).toEqual(["1", "2"]);
    expect(listed(await view(ctx, search("", "PFAS", "design")))).toEqual(["1", "2"]);
    expect(listed(await view(ctx, search("", "PFAS", "monitoring")))).toEqual(["2"]);
    expect(listed(await view(ctx, search("upgrades", "PFAS")))).toEqual(["2"]);
  });

  it("matches a multi-word chip as a phrase, case-insensitively", async () => {
    const ctx = await seeded();
    expect(listed(await view(ctx, search("", "combined sewer")))).toEqual(["2"]);
    expect(listed(await view(ctx, search("", "  Clean   WATER ")))).toEqual(["3"]);
    expect(listed(await view(ctx, search("", "sewer combined")))).toEqual([]);
    // A phrase does not span two fields.
    expect(listed(await view(ctx, search("", "fund clean water")))).toEqual([]);
  });

  it("adds chips from the form and removes them one at a time", async () => {
    const ctx = await seeded();
    // What the form submits: the existing chip as a hidden field plus the new keyword.
    const page = await view(ctx, "?q=&chip=PFAS&chip=monitoring&chip=pfas&chip=");
    expect(listed(page)).toEqual(["2"]);
    expect(page.match(/<input type="hidden" name="chip"/g)).toHaveLength(2);
    expect(page).toContain('<input type="hidden" name="chip" value="monitoring"/>');

    const without = await view(ctx, href(page, "remove-chip-1"));
    expect(without).not.toContain('value="monitoring"/>');
    expect(listed(without)).toEqual(["1", "2"]);
  });

  it("offers each seed term as a one-click chip", async () => {
    const ctx = await seeded();
    const page = await view(ctx);
    expect(listed(await view(ctx, href(page, "add-chip-PFAS")))).toEqual(["1", "2"]);
    expect(href(await view(ctx, search("", "pfas")), "add-chip-PFAS")).toBeUndefined();
  });
});

describe("filtered-out matches", () => {
  it("offers them without including them", async () => {
    const ctx = await seeded();
    const page = await view(ctx, search("", "PFAS", "design"));
    expect(listed(page)).toEqual(["1", "2"]);
    expect(page).toContain("1 more match is filtered-out.");

    const all = await view(ctx, href(page, "include-filtered"));
    expect(listed(all)).toEqual(["1", "2", "9"]);
    expect(all).not.toContain("include-filtered");
  });

  it("offers them when nothing relevant matches", async () => {
    const ctx = await seeded();
    const page = await view(ctx, search("study"));
    expect(listed(page)).toEqual([]);
    expect(listed(await view(ctx, href(page, "include-filtered")))).toEqual(["9"]);
  });

  it("makes no offer without a search", async () => {
    expect(await view(await seeded())).not.toContain("include-filtered");
  });

  it("counts only matches under the chosen status", async () => {
    const ctx = await seeded();
    expect(await view(ctx, "?status=forecasted&chip=PFAS")).not.toContain("include-filtered");
  });
});

describe("search state", () => {
  it("survives the status filter and the filtered-out toggle", async () => {
    const ctx = await seeded();
    const page = await view(ctx, "?status=posted&q=design&chip=PFAS");
    const toggled = href(page, "filtered-toggle")!;
    expect(Object.fromEntries(new URLSearchParams(toggled))).toEqual({ status: "posted", filtered: "1", q: "design", chip: "PFAS" });
  });

  it("is not saved between visits", async () => {
    const ctx = await seeded();
    const { cookie } = await ctx.login();
    const res = await ctx.fetch("/?q=upgrades&chip=PFAS", { cookie });
    expect(res.headers.get("set-cookie")).toBeNull();
    const next = await (await ctx.fetch("/", { cookie })).text();
    expect(listed(next)).toEqual(["1", "2", "3"]);
    expect(next).not.toContain('type="hidden" name="chip"');
    expect(next).toContain('name="q" value=""');
  });
});
