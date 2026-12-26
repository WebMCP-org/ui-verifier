import { resolve } from "node:path";
import { build } from "vite";
import { hasCollections } from "./snapshot.ts";

/** Compile a trusted local dashboard entry and its stylesheet into one HTML file.
 * The input report stays separate from the executable bundle. */
export async function buildHealthPage({
  entry,
  report,
  context = {},
}: {
  entry: string;
  /** Original UTF-8 health.json, including any trailing newline. */
  report: string;
  /** Public metadata such as a commit SHA or the run that produced this snapshot. */
  context?: Record<string, string>;
}): Promise<string> {
  if (!hasCollections(JSON.parse(report))) throw new Error("Unsupported health report");

  const result = await build({
    configFile: false,
    publicDir: false,
    envDir: false,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "error",
    build: {
      write: false,
      lib: {
        entry: resolve(entry),
        formats: ["iife"],
        name: "HealthPage",
        fileName: "health",
        cssFileName: "health",
      },
      cssCodeSplit: false,
      target: "es2022",
    },
  });

  const files = (Array.isArray(result) ? result : [result]).flatMap((bundle) =>
    "output" in bundle ? bundle.output : [],
  );
  const script = files.find((file) => file.type === "chunk" && file.isEntry);
  const style = files.find((file) => file.type === "asset" && file.fileName.endsWith(".css"));
  if (script?.type !== "chunk" || files.some((file) => file !== script && file !== style))
    throw new Error("A saved dashboard must bundle to one script and at most one stylesheet.");

  const css = style?.type === "asset" ? Buffer.from(style.source).toString("utf8") : "";
  if (/<\/style/i.test(css)) throw new Error("Cannot embed a closing style tag in the stylesheet.");
  // Store the original text as a JSON string. Escaping '<' prevents story text
  // from closing the data block. Parsing it gives the exact download bytes back.
  const payload = JSON.stringify({ report, context }).replaceAll("<", "\\u003c");
  const code = Buffer.from(script.code).toString("base64");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'">
<meta name="color-scheme" content="light dark">
<title>Design system health</title>
<style>
body{margin:0}
#health-root{box-sizing:border-box;max-inline-size:70rem;margin-inline:auto;padding:min(4vw,2.5rem)}
${css}
</style>
</head>
<body>
<div id="health-root"></div>
<script id="health-data" type="application/json">${payload}</script>
<script src="data:text/javascript;base64,${code}"></script>
</body>
</html>\n`;
}
