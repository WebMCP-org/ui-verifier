import { engineVersion, type Preset } from "./policy.ts";
import { recommended } from "./recommended.ts";

const sigvelo: Preset = {
  name: "@mcp-b/ui-verifier/sigvelo",
  version: engineVersion,
  extends: [recommended],
  rules: {
    RC01: { locked: true },
    ST08: { locked: true },
    LY01: { locked: true },
    registration: { severity: "error", locked: true },
    FC04: { severity: "error", locked: true },
  },
};
export default sigvelo;
