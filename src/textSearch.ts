/** Matching for the free-text search box and keyword chips. */

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const fold = (s: string) => squash(s).toLowerCase();

export const sameTerm = (a: string, b: string) => fold(a) === fold(b);

export function parseSearchText(value: string | undefined): string {
  return squash(value ?? "");
}

/** Blank and repeated chips are dropped; the first spelling wins. */
export function parseChips(values: string[] | undefined): string[] {
  const chips = (values ?? []).map(squash).filter(Boolean);
  return chips.filter((chip, i) => chips.findIndex((c) => sameTerm(c, chip)) === i);
}

/** Every term must appear, as a whole phrase, in at least one field. */
export function matchesTerms(terms: string[], fields: (string | null)[]): boolean {
  if (terms.length === 0) return true;
  const haystack = fields.map((f) => fold(f ?? ""));
  return terms.every((term) => haystack.some((field) => field.includes(fold(term))));
}
