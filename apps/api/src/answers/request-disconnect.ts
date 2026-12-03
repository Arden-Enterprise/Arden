import type { FastifyReply } from "fastify";

export function watchRequestDisconnect(reply: FastifyReply) {
  const controller = new AbortController();
  const closed = () => {
    if (!reply.raw.writableEnded) controller.abort();
  };
  reply.raw.once("close", closed);
  if (reply.raw.destroyed) closed();
  return { signal: controller.signal, dispose: () => reply.raw.removeListener("close", closed) };
}
