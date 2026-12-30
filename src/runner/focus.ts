import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { readHealthRevision } from "../health/builds.ts";
import { bootstrapStacks } from "./worker-block.ts";
import { withBrowser } from "./browser.ts";
import { serveStorybook } from "./preview-server.ts";
import { selectStories, storyResults, type StorySelection } from "./scan.ts";
import { policyInput } from "../policy/revision.ts";
import { report, type Finding, type Report } from "../policy/report.ts";
import { pressFinding } from "../behavior/press.ts";
import { pressControl, pressControls, selectPresses, type PressTarget } from "./press-controls.ts";
import { visitControl } from "./press-preview.ts";
import { BlockedRequests } from "./requests.ts";
import { checkPressFocus, pressTiming, type PressOptions } from "./press.ts";

const activation = policyInput({
  name: "keyboard-activation",
  version: "1.0.0",
  definitions: [
    {
      id: "AX07",
      version: "1.0.0",
      owner: "component",
      adapter: "browser",
      category: "Accessibility",
      claim: "Keyboard activation preserves usable focus and Escape restores it after dismissal.",
      remedy:
        "Move focus before hiding, disabling or removing the control. Return focus when closing a popup.",
    },
  ],
  rules: { AX07: "error" },
});

export interface FocusOptions
  extends StorySelection, Pick<PressOptions, "settleMs" | "key" | "escape"> {
  /** Bind saved evidence to a matching book in this build's health.json. */
  book?: string;
  /** true checks one control per title and signature. "variants" also
   * checks one repeated control in each story where sampling skips any. */
  sample?: boolean | "variants";
  /** Use one wall-clock instant in every browser mount. Timers still advance. */
  fixedTime?: Date;
  /** One-based position among eligible controls in one specific story. */
  control?: number;
  /** Run the story play function before discovering controls. Requires the addon. */
  played?: boolean;
  /** Scope discovery to these CSS matches in the document and open shadow roots. */
  selector?: string;
}

interface Story {
  id: string;
  controls: number;
  blocked: BlockedRequests;
  blockedWorkers: number;
  stage: string;
  findings: Map<number, Finding>;
}

async function parallel<T>(items: T[], workers: number, task: (item: T) => Promise<void>) {
  const queue = items.values();
  async function work() {
    for (const item of queue) await task(item);
  }
  await Promise.all(Array.from({ length: Math.min(items.length, workers) }, work));
}

/** Discover one story at a time per component so sampling remains stable
 * across worker counts. Reuse discovery for its first press only. */
export async function scanFocus(directory: string, options: FocusOptions = {}) {
  const { root, theme, viewport, workers, timeout, selected, index } = selectStories(
    directory,
    options,
  );
  const { sample = false, control, played = false, selector, key = "Enter" } = options;
  const { settleMs } = pressTiming({ ...options, timeout });
  const fixedTime = options.fixedTime?.getTime();
  if (fixedTime !== undefined && !Number.isFinite(fixedTime))
    throw new Error("Use a valid fixed time.");
  if (key !== "Enter" && key !== "Space") throw new Error("Choose Enter or Space.");
  if (typeof sample !== "boolean" && sample !== "variants")
    throw new Error('Choose true, false or "variants" for sample.');
  if (
    control !== undefined &&
    (!Number.isSafeInteger(control) || control < 1 || selected.length !== 1 || sample)
  )
    throw new Error("Use a positive --control position with one story and no sampling.");
  const addon = existsSync(resolve(root, "ui-verifier.json"));
  if (played && !addon) throw new Error("Install the addon to confirm play completion.");
  const stories: Story[] = selected.map((id) => ({
    id,
    controls: 0,
    blocked: new BlockedRequests(),
    blockedWorkers: 0,
    stage: "unconfirmed",
    findings: new Map(),
  }));
  for (const { id } of stories)
    if (index[id]?.type !== "story") throw new Error("Unknown story " + id);
  const groups = Map.groupBy(stories, ({ id }) => (sample ? (index[id]?.title ?? id) : id));
  const { book } = options;
  const revision = book === undefined ? undefined : readHealthRevision(root, book);
  const server = await serveStorybook(root, { sandboxAssets: options.sandboxAssets });
  try {
    return await withBrowser("chromium", {}, async (browser) => {
      const bootstrap = await bootstrapStacks(
        browser,
        new URL("/iframe.html", server.base),
        timeout,
      );
      const preview = {
        browser,
        fixedTime,
        base: server.base,
        theme,
        viewport,
        timeout,
        addon,
        played,
        bootstrap,
      };
      const pending: { story: Story; target: PressTarget }[] = [];
      async function visit(story: Story, seen?: Set<string>, repeat?: PressTarget) {
        if (options.stop?.()) throw new Error("Stopped by operator.");
        let target = repeat;
        const { duringCheck, blockedWorkers, stage, finding } = await visitControl(
          { ...preview, blocked: story.blocked },
          story.id,
          async (page, beginCheck) => {
            const nodes = await pressControls(page, selector);
            if (!repeat) {
              story.controls = nodes.length;
              const [first, ...others] = selectPresses(story.id, nodes, {
                control,
                seen,
                variants: sample === "variants",
              });
              target = first;
              for (const next of others) pending.push({ story, target: next });
            }
            if (!target)
              return control === undefined
                ? undefined
                : pressFinding("unknown", "The requested control is absent.");
            const node = nodes[target.position - 1];
            if (!node || node.signature !== target.signature)
              return pressFinding(
                "unknown",
                "The control changed between mounts. Isolate a stable fixture.",
              );
            beginCheck();
            return checkPressFocus(pressControl(page, node.index, selector), {
              key,
              settleMs,
              timeout,
              escape: options.escape,
            });
          },
        );
        story.blockedWorkers += blockedWorkers;
        if (!repeat) story.stage = stage;
        else if (story.stage !== stage) story.stage = "unconfirmed";
        if (finding && target && duringCheck.count)
          finding.witness = { ...finding.witness, ...duringCheck.fields() };
        if (finding) story.findings.set(target?.position ?? 0, finding);
      }
      await parallel([...groups.values()], workers, async (group) => {
        const seen = sample ? new Set<string>() : undefined;
        for (const story of group) await visit(story, seen);
      });
      await parallel(pending, workers, ({ story, target }) => visit(story, undefined, target));
      if (revision !== undefined && readHealthRevision(root, book) !== revision)
        throw new Error("Preview changed during keyboard activation.");
      const result = focusResults(stories, {
        ...viewport,
        theme,
        key,
        settleMs,
        escape: options.escape === false ? "off" : "auto",
        browser: "Chromium " + browser.version(),
        ...(fixedTime !== undefined && { fixedTime: new Date(fixedTime).toISOString() }),
        selection:
          sample === "variants" ? "variants" : sample ? "sample" : control ? "control" : "all",
        ...(selector !== undefined && { selector: "custom" }),
        ...(played && { play: "requested" }),
      });
      return { ...result, ...(revision !== undefined && { book, revision }) };
    });
  } finally {
    await server.close();
  }
}

function focusResults(stories: Story[], environment: Report["environment"]) {
  const controls = stories.reduce((n, row) => n + row.controls, 0);
  const empty = !controls && stories.every((row) => !row.findings.size);
  const reports = stories.map(
    ({ id, controls: available, blocked, blockedWorkers, stage, findings }) => {
      const evidence = [...findings]
        .sort(([a], [b]) => a - b)
        .map(([position, f]) =>
          position
            ? { ...f, subject: "Control " + position, coverage: { position, available } }
            : f,
        );
      const checked = evidence.filter((f) => f.coverage).length;
      if (!evidence.length)
        evidence.push(
          pressFinding(
            empty ? "unknown" : "not_applicable",
            available
              ? "All matching controls were skipped by sampling."
              : "No eligible activation control in this story.",
          ),
        );
      return report(
        { storyId: id, inputRevision: crypto.randomUUID(), runId: crypto.randomUUID() },
        activation.policy,
        activation.revision,
        evidence,
        {
          ...environment,
          stage,
          ...(blockedWorkers && { blockedServiceWorkerRegistrations: blockedWorkers }),
          controls: available,
          checked,
          skipped: available - checked,
          ...blocked.fields(),
        },
      );
    },
  );
  const checked = reports.reduce((sum, row) => sum + Number(row.environment.checked), 0);
  return { ...storyResults(reports), controls, checked, skipped: controls - checked };
}
