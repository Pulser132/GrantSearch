# Email transport

Ticket #12 (spike). Digest and alert emails are sent from the Worker through a dedicated Gmail account over SMTP with an app password.

## Status

**Provisional: SMTP.** The sender is implemented and unit-tested against a scripted fake server. The one manual acceptance check, a real delivery from a deployed free-plan Worker, has **not** been run yet. Record the outcome in "Spike result" below; if it fails, switch to the Gmail API fallback.

## How it works

- `src/smtp.ts`: minimal SMTP client (implicit TLS, `AUTH PLAIN`, one message per connection) over `cloudflare:sockets`.
- Target: `smtp.gmail.com:465`. Port 25 is blocked for Workers; 465 (implicit TLS) avoids needing STARTTLS.
- The sender sits behind `Deps.sendEmail` (`src/worker.tsx`); tests inject a fake that captures emails.
- Secrets `GMAIL_USER` and `GMAIL_APP_PASSWORD` are Worker secrets, never in the repo (`.dev.vars` is git-ignored).

## Running the spike

1. In the Gmail account: enable 2-step verification, then create an app password (Google Account > Security > App passwords).
2. `npx wrangler secret put GMAIL_USER` and `npx wrangler secret put GMAIL_APP_PASSWORD`.
3. `npm run deploy`.
4. Sign in to the site in a browser, then from the browser console on the site:
   `fetch("/admin/test-email?to=you@example.com", { method: "POST" }).then(r => r.text()).then(console.log)`
5. Confirm the email arrives and note any constraints below.

`POST /admin/test-email` is behind the shared-password session. Remove it once the digest ticket (#20) sends real mail.

## Spike result

_Not yet run._ Fill in: date, whether delivery succeeded, inbox vs spam, any limits seen (Gmail allows about 500 recipients/day for personal accounts), and the final transport decision.

## Fallback: Gmail API

If Workers cannot reach `smtp.gmail.com:465` or Gmail rejects the app password, use the Gmail API `users.messages.send` with an OAuth refresh token. Set the OAuth consent screen to "In production" so the refresh token does not expire after 7 days. Only `src/index.ts` and `src/smtp.ts` change; callers use `Deps.sendEmail`.
