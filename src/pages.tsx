import type { FC, PropsWithChildren } from "hono/jsx";

const Layout: FC<PropsWithChildren<{ title: string }>> = ({ title, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title} · GrantSearch</title>
    </head>
    <body>
      <main>{children}</main>
    </body>
  </html>
);

export const LoginPage: FC<{ error?: boolean }> = ({ error }) => (
  <Layout title="Sign in">
    <h1>GrantSearch</h1>
    <form method="post" action="/login">
      <label>
        Password <input type="password" name="password" required autofocus />
      </label>
      <button type="submit">Sign in</button>
      {error && <p role="alert">Incorrect password.</p>}
    </form>
  </Layout>
);

export interface OpportunityRow {
  id: string;
  title: string;
  source: string;
  agency: string | null;
  funding_type: "grant" | "loan" | "principal_forgiveness";
  status: string;
  close_date: string | null;
  official_url: string | null;
  /** Hidden by the relevance rule unless the toggle is on. */
  filtered_out: boolean;
}

/** Query-string values; the empty default is Open + forecasted. */
const STATUS_FILTERS = { "": "Open + forecasted", posted: "Open", forecasted: "Forecasted", closed: "Closed" } as const;
export type StatusFilter = keyof typeof STATUS_FILTERS;

export function parseStatusFilter(value: string | undefined): StatusFilter {
  return value === "posted" || value === "forecasted" || value === "closed" ? value : "";
}

function listUrl(status: StatusFilter, showFilteredOut: boolean): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (showFilteredOut) params.set("filtered", "1");
  return params.size ? `/?${params}` : "/";
}

const FUNDING_LABEL = { grant: "grant", loan: "loan", principal_forgiveness: "principal forgiveness" } as const;

export const ListPage: FC<{ opportunities: OpportunityRow[]; status: StatusFilter; showFilteredOut: boolean }> = ({
  opportunities,
  status,
  showFilteredOut,
}) => (
  <Layout title="Grant opportunities">
    <h1>Grant opportunities</h1>
    <form method="get" action="/">
      <label>
        Status{" "}
        <select name="status">
          {Object.entries(STATUS_FILTERS).map(([value, label]) => (
            <option value={value} selected={value === status}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {showFilteredOut && <input type="hidden" name="filtered" value="1" />}
      <button type="submit">Apply</button>
    </form>
    <p>
      <a href={listUrl(status, !showFilteredOut)} id="filtered-toggle">
        {showFilteredOut ? "Hide filtered-out" : "Show filtered-out"}
      </a>
    </p>
    {opportunities.length === 0 ? (
      <p>No opportunities to show.</p>
    ) : (
      <table>
        <thead>
          <tr>
            <th>Title</th>
            <th>Agency</th>
            <th>Source</th>
            <th>Funding type</th>
            <th>Status</th>
            <th>Closes</th>
          </tr>
        </thead>
        <tbody>
          {opportunities.map((o) => (
            <tr>
              <td>
                {o.official_url ? <a href={o.official_url}>{o.title}</a> : o.title}
                {o.filtered_out && <> <small>filtered-out</small></>}
              </td>
              <td>{o.agency}</td>
              <td>{o.source}</td>
              <td>{FUNDING_LABEL[o.funding_type]}</td>
              <td>{o.status === "posted" ? "open" : o.status}</td>
              <td>{o.close_date ?? "rolling"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </Layout>
);
