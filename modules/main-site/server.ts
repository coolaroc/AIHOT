import { sql } from "@aihot/backend/db";
import { collectSnapshots, evidenceEnabled } from "./backend/event-evidence.ts";
import { collectionEnabled, modelCallsEnabled } from "@aihot/backend/config";
import { outlookEnabled } from "./backend/outlooks.ts";
import { registerOutlooks } from "./api/outlooks.ts";
import { defineServerModule } from "@aihot/backend/modules";

export default defineServerModule({
  name: "main-site",
  http: registerOutlooks,
  models: { outlook: { label: "事件后续推演", env: "OUTLOOK_MODEL", purposes: ["event_outlook"] } },
  schedules: [{
    name: "main-site.event-evidence", cron: "* * * * *", when: () => evidenceEnabled() && collectionEnabled(), run: collectSnapshots,
  }, {
    name: "main-site.outlooks", cron: "*/3 * * * *", when: () => outlookEnabled() && modelCallsEnabled(),
    run: async () => (await import("./backend/write-outlooks.ts")).writeOutlooks(),
  }],
  tables: {
    main_event_outlooks: "bounded",
    main_event_snapshots: "bounded",
  },
  retention: async now => {
    const rows = await sql`DELETE FROM main_event_outlooks WHERE created_at < ${now}::timestamptz - interval '3 days'`;
    const old = await sql`DELETE FROM main_event_snapshots WHERE sampled_at < ${now}::timestamptz - interval '3 days'`;
    return { removedOutlooks: rows.count, removedSamples: old.count };
  },
  trustedEditorialSources: ["feixiaohao-flash", "feixiaohao-article"],
  sourceInterval: ({ id, tier }) => {
    if (id === "feixiaohao-flash" || id === "feixiaohao-article") return 5;
    return tier === "T1" || tier === "T1_5" ? 15 : 30;
  },
});
