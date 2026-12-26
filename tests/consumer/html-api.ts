import { resolvePolicy, type Preset } from "@mcp-b/ui-verifier/policy";
import { type Finding } from "@mcp-b/ui-verifier/report";
import preset from "./orders/policy.js";
import { tokenNames, checkHtml } from "@mcp-b/ui-verifier/html";
import { checkReferences } from "@mcp-b/ui-verifier/web";
import { checkService } from "@mcp-b/ui-verifier/service";
const app = { name: "orders", version: "1", extends: [preset] } satisfies Preset;
resolvePolicy(app);
const findings: Finding[] = checkHtml("", {
  subject: "app.html",
  contracts: [],
  tokens: tokenNames(""),
});
findings.push(checkReferences(document));
export const review = { findings, checkService };
