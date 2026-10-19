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

export const ListPage: FC<{ opportunities: { id: string; title: string }[] }> = ({ opportunities }) => (
  <Layout title="Grant opportunities">
    <h1>Grant opportunities</h1>
    {opportunities.length === 0 ? (
      <p>No opportunities yet.</p>
    ) : (
      <ul>
        {opportunities.map((o) => (
          <li>{o.title}</li>
        ))}
      </ul>
    )}
  </Layout>
);
