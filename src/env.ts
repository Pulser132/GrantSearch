export interface Env {
  DB: D1Database;
  /** The one password shared by Authority staff. Secret. */
  SHARED_PASSWORD: string;
  /** HMAC key for the session cookie. Secret. */
  SESSION_SECRET: string;
}
