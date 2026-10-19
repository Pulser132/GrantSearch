import { describe, expect, it } from "vitest";
import { createSmtpSender, type SmtpSocket } from "../src/smtp";

/** A scripted SMTP server: replies per client command, records what the client wrote. */
function fakeServer(replies: Record<string, string> = {}) {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const written: string[] = [];
  let push!: (s: string) => void;
  let close!: () => void;
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      push = (s) => c.enqueue(enc.encode(s));
      close = () => c.close();
    },
  });
  let inData = false;
  let buffer = "";
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      buffer += dec.decode(chunk);
      if (inData) {
        if (!buffer.endsWith("\r\n.\r\n")) return;
        written.push(buffer);
        buffer = "";
        inData = false;
        push(replies["<message>"] ?? "250 queued\r\n");
        return;
      }
      while (buffer.includes("\r\n") && !inData) {
        const end = buffer.indexOf("\r\n");
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        written.push(line);
        const key = Object.keys(replies).find((k) => line.startsWith(k));
        if (line === "DATA") {
          inData = true;
          push("354 go ahead\r\n");
        } else if (line.startsWith("QUIT")) {
          push("221 bye\r\n");
          close();
        } else if (key) push(replies[key]);
        else if (line.startsWith("EHLO")) push("250-smtp.test\r\n250 AUTH PLAIN\r\n");
        else if (line.startsWith("AUTH")) push("235 ok\r\n");
        else push("250 ok\r\n");
      }
    },
  });
  push("220 smtp.test ready\r\n");
  const socket: SmtpSocket = { readable, writable };
  return { socket, written };
}

const config = { host: "smtp.test", port: 465, user: "sender@example.test", password: "app pass word", fromName: "GrantSearch" };
const email = { to: "staff@example.test", subject: "Hello", text: "Plain body" };

function sender(server: ReturnType<typeof fakeServer>) {
  const calls: [string, number][] = [];
  const send = createSmtpSender(config, {
    connect: (host, port) => (calls.push([host, port]), server.socket),
    now: () => new Date("2026-10-19T14:00:00Z"),
  });
  return { send, calls };
}

const messageOf = (server: ReturnType<typeof fakeServer>) => server.written.find((l) => l.includes("Subject:"))!;

describe("smtp sender", () => {
  it("connects over implicit TLS, authenticates and sends one message", async () => {
    const server = fakeServer();
    const { send, calls } = sender(server);
    await send(email);
    expect(calls).toEqual([["smtp.test", 465]]);
    expect(server.written).toContain(`AUTH PLAIN ${btoa("\0sender@example.test\0app pass word")}`);
    expect(server.written).toContain("MAIL FROM:<sender@example.test>");
    expect(server.written).toContain("RCPT TO:<staff@example.test>");
    expect(server.written.at(-1)).toBe("QUIT");
  });

  it("builds a message with headers and a base64 body that decodes to the text", async () => {
    const server = fakeServer();
    await sender(server).send({ ...email, headers: { "List-Unsubscribe": "<https://x.test/u>" } });
    const message = messageOf(server);
    expect(message).toContain("From: GrantSearch <sender@example.test>");
    expect(message).toContain("To: staff@example.test");
    expect(message).toContain("Subject: Hello");
    expect(message).toContain("List-Unsubscribe: <https://x.test/u>");
    const body = message.split("\r\n\r\n")[1].replace(/\s/g, "").replace(/\.$/, "");
    expect(new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0)))).toBe("Plain body");
  });

  it("sends multipart/alternative when html is given and encodes non-ASCII subjects", async () => {
    const server = fakeServer();
    await sender(server).send({ ...email, subject: "Grant – café", html: "<p>Hi</p>" });
    const message = messageOf(server);
    expect(message).toContain("multipart/alternative");
    expect(message).toContain("text/html");
    expect(message).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/);
  });

  it("rejects when authentication fails, naming the server reply", async () => {
    const server = fakeServer({ AUTH: "535 5.7.8 Username and Password not accepted\r\n" });
    await expect(sender(server).send(email)).rejects.toThrow(/535.*not accepted/);
  });

  it("rejects when the recipient is refused", async () => {
    const server = fakeServer({ "RCPT TO": "550 no such user\r\n" });
    await expect(sender(server).send(email)).rejects.toThrow(/550/);
  });

  it("refuses header injection through the recipient or subject", async () => {
    const server = fakeServer();
    await expect(sender(server).send({ ...email, to: "a@b.test\r\nBcc: x@y.test" })).rejects.toThrow();
    await expect(sender(server).send({ ...email, subject: "Hi\r\nBcc: x@y.test" })).rejects.toThrow();
  });
});
