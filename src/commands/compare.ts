import { parseArgs } from "node:util";
import { compareStorybook } from "../runner/comparison.ts";

export async function compareCommand(directory: string, args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      book: { type: "string" },
      out: { type: "string" },
      story: { type: "string", multiple: true },
      filter: { type: "string" },
      viewport: { type: "string", multiple: true },
      timeout: { type: "string", default: "24000" },
      "retry-timeout": { type: "string" },
      repeats: { type: "string", default: "2" },
      workers: { type: "string", default: "4" },
      theme: { type: "string", default: "light" },
      "sandbox-assets": { type: "string", multiple: true },
      prove: { type: "boolean" },
      json: { type: "boolean" },
    },
  });
  if (values.theme !== "light" && values.theme !== "dark")
    throw new Error("Choose --theme light or dark.");
  const viewports = values.viewport?.map((value) => {
    const match = /^(\d+)x(\d+)$/u.exec(value);
    if (!match) throw new Error("Use --viewport WIDTHxHEIGHT, e.g. 390x844.");
    return { width: Number(match[1]), height: Number(match[2]) };
  });
  const run = await compareStorybook(directory, {
    book: values.book,
    out: values.out,
    prove: values.prove,
    story: values.story,
    filter: values.filter,
    theme: values.theme,
    viewports,
    repeats: Number(values.repeats),
    timeout: Number(values.timeout),
    retryTimeout:
      values["retry-timeout"] === undefined ? undefined : Number(values["retry-timeout"]),
    concurrency: Number(values.workers),
    sandboxAssets: values["sandbox-assets"],
  });
  const { certificate } = run;
  if (values.json) console.log(JSON.stringify(run));
  else {
    const { stories, pairs, unresolved, repeats, signals, minimal, variable, groups } =
      run.comparison;
    console.log(
      `${stories} stories, ${repeats} repeats. ${pairs - unresolved} of ${pairs} pairs distinguishable.`,
    );
    if (run.retries.length) console.log("Retried", run.retries.length, "timed-out visits.");
    for (const [i, changed] of variable.entries())
      if (changed.length) console.log(`${signals[i]} varied in ${changed.length} stories.`);
    for (const set of minimal)
      console.log("Minimal set • " + set.map((i) => signals[i]).join(" + "));
    const example = groups.find((group) => group.indices.length === 0);
    if (example)
      console.log(
        "Review these stories for differences in behavior • " + example.example.join(" / "),
      );
    if (certificate)
      console.log("Lean checked all signal selections • " + certificate.evidence.proofSha256);
  }
  // This is an analysis. A match alone is never a reason to delete a story.
  return 0;
}
