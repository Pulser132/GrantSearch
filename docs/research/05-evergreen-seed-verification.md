# Evergreen seed list verification (ticket #10)

Checked 2026-10-19 against official pages. Seed file: `config/evergreen.json`.

| Entry | Verified from | Notes |
|---|---|---|
| USDA RD W&WD | Search snippet of the official PA page; the host returns HTTP 403 to scripts | Year-round intake; towns of 10,000 or fewer; loan with grant where funds allow. Re-check in a browser. |
| EPA WIFIA | epa.gov/wifia fetched | Loans; letters of interest. Rolling status and minimum size not stated on that page. The rolling label comes from docs/research/01. |
| FEMA HMGP | Search snippets of fema.gov | Post-disaster; state-administered; subapplicants need an approved mitigation plan. The page returns 403 to scripts. |
| PENNVEST | pa.gov/agencies/pennvest fetched; cut-offs from docs/research/04 | The CWSRF relationship is not stated on the home page; it is in the FFY 2026 IUP (see research 04). |
| State CDBG | dced.pa.gov fetched | The page lists municipalities, not counties or authorities, as applicants. Window not stated. |
| Small Water and Sewer, H2O PA | dced.pa.gov fetched | Neither page states a window or match. Closed status comes from the CFA schedule (research 04). |
| LSA Statewide | dced.pa.gov fetched | Window from the CFA schedule PDF. Sewer fit confirmed by the Authority's own award. |
| Act 13 SFP | dced.pa.gov fetched | Act 537 planning only; $100,000 maximum; 50% match. |

## Open items for the maintainer
- Open the USDA RD and FEMA pages in a browser to confirm them; scripts get 403.
- Confirm current PA windows with DCED. The CFA schedule PDF is dated Nov 2025.
- The IUP priority-list link is not in the seed file: the decision treats it as a link on the page, not an entry. Add it when the page template exists.
- The `howItWorks` values (`rolling`, `formula`, `quarterly-cutoff`, `annual-window`) are proposed here. The build-time check should use this set.
