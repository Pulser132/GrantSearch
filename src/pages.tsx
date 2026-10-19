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
}

const FUNDING_LABEL = { grant: "grant", loan: "loan", principal_forgiveness: "principal forgiveness" } as const;

export const ListPage: FC<{ opportunities: OpportunityRow[] }> = ({ opportunities }) => (
  <Layout title="Grant opportunities">
    <h1>Grant opportunities</h1>
    {opportunities.length === 0 ? (
      <p>No opportunities yet.</p>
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
              <td>{o.official_url ? <a href={o.official_url}>{o.title}</a> : o.title}</td>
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
