import { createWorker } from "./worker";

export default createWorker({
  now: () => new Date(),
  fetchUpstream: (input, init) => fetch(input, init),
  sendEmail: async () => {
    throw new Error("Email transport is not configured yet");
  },
});
