import { recommended } from "@mcp-b/ui-verifier";
import type { Preset } from "@mcp-b/ui-verifier/policy";

export default {
  name: "checkout",
  version: "1.0.0",
  extends: [recommended],
  rules: { RC01: { locked: true } },
} satisfies Preset;
