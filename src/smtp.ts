import type { Email } from "./worker";

/** The byte streams of a connected socket; `cloudflare:sockets` sockets satisfy this. */
export interface SmtpSocket {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  fromName: string;
}

export interface SmtpDeps {
  /** Opens a TLS-wrapped connection (implicit TLS, e.g. port 465). */
  connect: (host: string, port: number) => SmtpSocket;
  now: () => Date;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (s: string) => {
  let bin = "";
  for (const b of enc.encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
};

/** Base64 wrapped at 76 columns, as MIME requires. */
const b64Lines = (s: string) => b64(s).replace(/(.{76})/g, "$1\r\n");

function noNewlines(value: string, what: string): string {
  if (/[\r\n]/.test(value)) throw new Error(`${what} must not contain line breaks`);
  return value;
}

/** RFC 2047 encoded-word for headers that are not plain ASCII. */
const headerText = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

function buildMessage(config: SmtpConfig, email: Email, now: Date): string {
  const headers: string[] = [
    `From: ${headerText(config.fromName)} <${config.user}>`,
    `To: ${noNewlines(email.to, "recipient")}`,
    `Subject: ${headerText(noNewlines(email.subject, "subject"))}`,
    `Date: ${now.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${crypto.randomUUID()}@${config.user.split("@")[1]}>`,
    "MIME-Version: 1.0",
  ];
  for (const [name, value] of Object.entries(email.headers ?? {})) {
    headers.push(`${noNewlines(name, "header name")}: ${noNewlines(value, "header value")}`);
  }
  const part = (type: string, body: string) =>
    `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64Lines(body)}`;
  if (!email.html) return `${headers.join("\r\n")}\r\n${part("text/plain", email.text)}`;
  const boundary = `=_${crypto.randomUUID()}`;
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
  return (
    `${headers.join("\r\n")}\r\n\r\n` +
    `--${boundary}\r\n${part("text/plain", email.text)}\r\n` +
    `--${boundary}\r\n${part("text/html", email.html)}\r\n` +
    `--${boundary}--`
  );
}

/** Yields one complete (possibly multi-line) SMTP reply per call. */
function replyReader(readable: ReadableStream<Uint8Array>) {
  const reader = readable.getReader();
  let buffer = "";
  return async function next(): Promise<string> {
    for (;;) {
      const lines = buffer.split("\r\n");
      const complete = lines.slice(0, -1);
      if (/^\d{3} /.test(complete.at(-1) ?? "")) {
        buffer = lines.at(-1)!;
        return complete.join("\n");
      }
      const { value, done } = await reader.read();
      if (done) throw new Error(`SMTP connection closed unexpectedly: ${buffer.trim()}`);
      buffer += dec.decode(value, { stream: true });
    }
  };
}

/**
 * Minimal SMTP submission client: one connection, AUTH PLAIN, one message.
 * Gmail accepts this on smtp.gmail.com:465 with an app password.
 */
export function createSmtpSender(config: SmtpConfig, deps: SmtpDeps): (email: Email) => Promise<void> {
  return async (email) => {
    const message = buildMessage(config, email, deps.now());
    noNewlines(email.to, "recipient");
    const socket = deps.connect(config.host, config.port);
    const writer = socket.writable.getWriter();
    const next = replyReader(socket.readable);

    const command = async (line: string | null, code: number, what: string) => {
      if (line !== null) await writer.write(enc.encode(`${line}\r\n`));
      const reply = await next();
      if (!reply.startsWith(String(code))) throw new Error(`SMTP ${what} failed: ${reply}`);
    };

    try {
      await command(null, 220, "greeting");
      await command("EHLO grantsearch.worker", 250, "EHLO");
      await command(`AUTH PLAIN ${b64(`\0${config.user}\0${config.password}`)}`, 235, "authentication");
      await command(`MAIL FROM:<${config.user}>`, 250, "MAIL FROM");
      await command(`RCPT TO:<${email.to}>`, 250, "RCPT TO");
      await command("DATA", 354, "DATA");
      // Base64 bodies cannot start a line with ".", so no dot-stuffing is needed.
      await command(`${message}\r\n.`, 250, "message");
      await writer.write(enc.encode("QUIT\r\n"));
    } finally {
      await writer.close().catch(() => {});
    }
  };
}
