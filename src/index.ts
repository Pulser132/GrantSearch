import { connect } from "cloudflare:sockets";
import { env } from "cloudflare:workers";
import { createSmtpSender } from "./smtp";
import { createWorker } from "./worker";

export default createWorker({
  now: () => new Date(),
  fetchUpstream: (input, init) => fetch(input, init),
  sendEmail: (email) =>
    createSmtpSender(
      { host: "smtp.gmail.com", port: 465, user: env.GMAIL_USER, password: env.GMAIL_APP_PASSWORD, fromName: "GrantSearch" },
      { connect: (host, port) => connect({ hostname: host, port }, { secureTransport: "on", allowHalfOpen: false }), now: () => new Date() },
    )(email),
});
