export interface Env {
  DB: D1Database;
  /** The one password shared by Authority staff. Secret. */
  SHARED_PASSWORD: string;
  /** HMAC key for the session cookie. Secret. */
  SESSION_SECRET: string;
  /** The dedicated Gmail account that sends digests. */
  GMAIL_USER: string;
  /** App password for GMAIL_USER (needs 2-step verification). Secret. */
  GMAIL_APP_PASSWORD: string;
}
