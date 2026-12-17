import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { evidenceEnabled, readSnapshots } from "../backend/event-evidence.ts";
import { credential } from "@aihot/backend/config";
import { currentEvents, readOutlooks, outlookEnabled } from "../backend/outlooks.ts";

export function registerOutlooks(app: FastifyInstance, load = currentEvents) {
  function authorized(req: FastifyRequest, reply: FastifyReply, enabled: boolean) {
    reply.header("Cache-Control", "private, no-store");
    if (!enabled) { reply.code(404).send(); return false; }
    const expected = Buffer.from(`Bearer ${credential("integrations", "EVENT_OUTLOOK_TOKEN")}`);
    const auth = Buffer.from(req.headers.authorization ?? "");
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) { reply.code(401).send(); return false; }
    return true;
  }
  app.get("/api/internal/event-evidence", async (req, reply) => {
    if (!authorized(req, reply, evidenceEnabled())) return reply;
    const { key, from, to } = req.query as Record<string, unknown>;
    if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key) || typeof from !== "string" || typeof to !== "string" ||
        !/^\d{13}$/.test(from) || !/^\d{13}$/.test(to) || +to < +from || +to - +from > 86_400_000 || +to > Date.now() + 5000) {
      return reply.code(400).send();
    }
    return readSnapshots(key, +from, Math.min(+to, Date.now()));
  });
  app.get("/api/internal/event-outlooks", async (req, reply) => {
    if (!authorized(req, reply, outlookEnabled())) return reply;
    const rows = await readOutlooks(await load());
    return { version: 1, asOf: new Date().toISOString(), events: rows.filter(r => r.candidates.length > 0) };
  });
}
