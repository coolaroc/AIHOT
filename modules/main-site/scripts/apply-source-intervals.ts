// Apply the site's collection pace to an existing database without fetching sources or calling models.
// node --env-file=.env modules/main-site/scripts/apply-source-intervals.ts
import { closeDb } from "@aihot/backend/db";
import { installModules } from "@aihot/backend/modules";
import { adaptIntervals } from "@aihot/backend/sources/collect";
import { SERVER_MODULES } from "@aihot/site/modules/server";

installModules(SERVER_MODULES);
try {
  console.log(JSON.stringify(await adaptIntervals()));
} finally {
  await closeDb();
}
