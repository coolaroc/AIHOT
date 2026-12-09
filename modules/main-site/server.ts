import { defineServerModule } from "@aihot/backend/modules";

export default defineServerModule({
  name: "main-site",
  trustedEditorialSources: ["feixiaohao-flash", "feixiaohao-article"],
  sourceInterval: ({ id, tier }) => {
    if (id === "feixiaohao-flash" || id === "feixiaohao-article") return 5;
    return tier === "T1" || tier === "T1_5" ? 15 : 30;
  },
});
