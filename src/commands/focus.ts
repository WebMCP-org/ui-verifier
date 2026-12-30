import { parseArgs } from "node:util";
import { diagnostic } from "../policy/report.ts";
import { scanFocus } from "../runner/focus.ts";
import { requestWarnings } from "../runner/requests.ts";

export async function focusCommand(dir: string, args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      book: { type: "string" },
      story: { type: "string", multiple: true },
      filter: { type: "string" },
      sample: { type: "boolean" },
      "sample-variants": { type: "boolean" },
      selector: { type: "string" },
      "no-escape": { type: "boolean" },
      control: { type: "string" },
      key: { type: "string", default: "Enter" },
      played: { type: "boolean" },
      "settle-ms": { type: "string" },
      "fixed-time": { type: "string" },
      width: { type: "string" },
      height: { type: "string" },
      theme: { type: "string" },
      workers: { type: "string" },
      timeout: { type: "string" },
      "sandbox-assets": { type: "string", multiple: true },
      json: { type: "boolean" },
    },
  });
  if (values.key !== "Enter" && values.key !== "Space") throw new Error("Choose Enter or Space.");
  if (values.sample && values["sample-variants"])
    throw new Error("Choose --sample or --sample-variants.");
  const number = (value?: string) => (value === undefined ? undefined : Number(value));
  const instant = values["fixed-time"];
  if (instant !== undefined && !/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(instant))
    throw new Error("Use a timestamp with an explicit time zone, such as 2026-06-01T12:00:00Z.");
  const scan = await scanFocus(dir, {
    fixedTime: instant === undefined ? undefined : new Date(instant),
    book: values.book,
    story: values.story,
    filter: values.filter,
    sample: values["sample-variants"] ? "variants" : values.sample,
    selector: values.selector,
    escape: !values["no-escape"],
    control: number(values.control),
    key: values.key,
    played: values.played,
    settleMs: number(values["settle-ms"]),
    width: number(values.width),
    height: number(values.height),
    theme: values.theme,
    workers: number(values.workers),
    timeout: number(values.timeout),
    sandboxAssets: values["sandbox-assets"],
  });
  if (values.json) console.log(JSON.stringify(scan));
  else {
    for (const run of scan.reports)
      for (const finding of run.findings) {
        if (finding.outcome === "pass" || finding.outcome === "not_applicable") continue;
        console.error(run.storyId, diagnostic(finding));
      }
    for (const warning of requestWarnings(scan.reports)) console.warn(warning);
    const stories = scan.reports.length === 1 ? "1 story" : `${scan.reports.length} stories`;
    const controls = scan.controls === 1 ? "1 control" : `${scan.controls} controls`;
    console.error(
      `${stories} · ${scan.checked} of ${controls} checked · ${scan.skipped} skipped`,
      scan.counts,
    );
  }
  return scan.exitCode;
}
