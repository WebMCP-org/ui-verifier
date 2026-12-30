import { screenEvidence } from "./screen.ts";
import { observeCommits, commitEvidence } from "../behavior/commits.ts";
import { replaySearch } from "../behavior/search.ts";
import { searchDriver } from "../behavior/search-dom.ts";
import { addons } from "storybook/preview-api";
import {
  PLAY_FUNCTION_THREW_EXCEPTION,
  STORY_RENDER_PHASE_CHANGED,
  STORY_FINISHED,
  STORY_CHANGED,
} from "storybook/internal/core-events";
import inputs from "virtual:ui-verifier/inputs";
import { report, sameRun, type Finding, type Identity, type Report } from "../policy/report.ts";
import { checkAction, painted } from "../behavior/action-dom.ts";
import { checkAxe } from "../browser/axe.ts";
import { checkFocus, inspectReferences } from "../browser/accessibility.ts";
import { checkCanvas, checkLayout } from "../browser/layout.ts";
import { inspectTextSpace } from "../browser/text-space.ts";
import { trees, type Tree } from "../browser/tree.ts";
import { checkRenderedComposition } from "../composition/dom.ts";
import { checkShadow } from "../browser/shadow.ts";
import { checkElements } from "../browser/elements.ts";
import { replayQuantity } from "../behavior/quantity.ts";
import { quantityDriver } from "../behavior/quantity-dom.ts";
import { completionEvidence, interactionFailure, type Completion } from "./completion.ts";
import { events, type Ready } from "./channel.ts";

type Stage = "initial" | "rendered" | "played" | "failed";
interface Bridge extends Ready {
  stage: Stage;
  completed: boolean;
  verify(runId: string): Promise<Report>;
}

declare global {
  interface Window {
    __uiVerifier?: Bridge;
  }
}

const channel = addons.getChannel();
let pending: { id: Identity; controller: AbortController } | undefined;

function invalidate() {
  pending?.controller.abort();
  pending = undefined;
  if (window.__uiVerifier) channel.emit(events.changed, window.__uiVerifier.storyId);
  delete window.__uiVerifier;
}

function ready(storyId: string, stage: Stage, completion: Finding[]) {
  invalidate();
  const target = inputs.targets[storyId];
  const { policy, revision } = target?.overrides ?? inputs.defaults;
  const inputRevision = [inputs.revision, revision, target?.revision, stage, crypto.randomUUID()]
    .filter(Boolean)
    .join("-");
  const key = { storyId, inputRevision };
  async function verify(runId: string) {
    if (window.__uiVerifier?.inputRevision !== inputRevision) throw new Error("Expired preview.");
    const id = { ...key, runId };
    pending?.controller.abort();
    const controller = new AbortController();
    pending = { id, controller };
    const { signal } = controller;
    try {
      const root = document.getElementById("storybook-root");
      if (!root || document.body.classList.contains("sb-show-errordisplay"))
        throw new Error("Unavailable canvas.");
      await document.fonts.ready;
      await painted(signal);
      await painted(signal);
      const findings = [...inputs.evidence, ...(target?.evidence ?? []), ...completion];
      const { rules } = policy;
      const enabled = (name: string) =>
        Object.hasOwn(rules, name) && !!rules[name] && rules[name].severity !== "off";
      if (enabled("composition"))
        for (const contract of target?.renderedComposition ?? [])
          findings.push(checkRenderedComposition(root, storyId, contract));
      if (enabled("canvas")) findings.push(checkCanvas(root));
      if (enabled("LY01")) findings.push(checkLayout(document, rules.LY01?.limit ?? 0));
      // These synchronous observations share a single discovery of open roots.
      // Start afresh for every run, including replays after a DOM replacement.
      let roots: Tree[] | undefined;
      const observedTrees = () => (roots ??= [...trees(document)]);
      for (const id of ["LY03", "LY06"] as const) {
        if (enabled(id))
          findings.push(
            inspectTextSpace(
              observedTrees(),
              document.documentElement.clientWidth,
              id,
              rules[id]?.limit ?? 24,
            ),
          );
      }
      if (enabled("AX01")) findings.push(inspectReferences(observedTrees()));
      if (enabled("AX06")) findings.push(checkFocus(document));
      if (enabled("axe")) findings.push(...(await checkAxe(document)));
      signal.throwIfAborted();
      if (inputs.contracts.length)
        findings.push(...(await checkElements(inputs.contracts, signal, enabled)));
      if (target?.shadow)
        findings.push(
          ...(await checkShadow(root, inputs.contracts, target.shadow, enabled, signal)),
        );
      if (target?.search && enabled("AS01"))
        findings.push(
          await replaySearch(
            searchDriver(root, target.search, signal),
            target.search.input,
            "browser",
          ),
        );
      if (target?.action && enabled("ST08"))
        findings.push(await checkAction(root, target.action, signal));
      if (target?.quantity && ["FC01", "FC02", "FC03", "WR02"].some(enabled)) {
        const driver = quantityDriver(root, target.quantity, signal);
        findings.push(...(await replayQuantity(driver, target.quantity.form)));
      }
      signal.throwIfAborted();
      return report(id, policy, revision, findings, {
        stage,
        width: innerWidth,
        height: innerHeight,
        theme:
          document.documentElement.dataset.theme ??
          (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
        motion: matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduce" : "normal",
        preset: document.documentElement.dataset.preset ?? "default",
      });
    } finally {
      if (pending?.controller === controller) pending = undefined;
    }
  }
  const completed = completion.some((item) => item.ruleId === "story" && item.outcome === "pass");
  window.__uiVerifier = { ...key, stage, completed, verify };
  channel.emit(events.ready, key);
}

let played: string | undefined;
let errored: string | undefined;
let completed: Finding[] = [];
let failure: ReturnType<typeof interactionFailure> | undefined;
channel.on(PLAY_FUNCTION_THREW_EXCEPTION, (error) => {
  failure = interactionFailure(error);
});
let edits: ReturnType<typeof observeCommits> | undefined;
function clearEdits() {
  edits?.stop();
  edits = undefined;
}
channel.on(STORY_CHANGED, () => {
  clearEdits();
  invalidate();
});
channel.on(
  STORY_RENDER_PHASE_CHANGED,
  ({ newPhase, storyId }: { newPhase: string; storyId: string }) => {
    if (newPhase === "preparing" || newPhase === "loading") {
      played = undefined;
      errored = undefined;
      failure = undefined;
    }
    if (["preparing", "loading", "rendering", "aborted"].includes(newPhase)) clearEdits();
    if (newPhase === "playing") {
      clearEdits();
      const target = inputs.targets[storyId]?.commits;
      if (target) edits = observeCommits(document, target);
    }
    if (newPhase === "errored") errored = storyId;
    if (newPhase === "playing" || newPhase === "played") played = storyId;
    if (["preparing", "loading", "rendering", "errored", "aborted"].includes(newPhase))
      invalidate();
  },
);
channel.on(STORY_FINISHED, (event: Completion) => {
  const { storyId } = event;
  if (document.body.classList.contains("sb-show-errordisplay")) {
    clearEdits();
    return;
  }
  const embedded = new URLSearchParams(location.search).get("embed") === "true";
  completed = completionEvidence(event, errored === storyId, {
    played: played === storyId,
    initial: embedded,
    failure,
  });
  const screen = inputs.targets[storyId]?.screen;
  if (screen) {
    const { policy } = inputs.targets[storyId]?.overrides ?? inputs.defaults;
    completed.push(
      ...screenEvidence(screen, event.reporters, played === storyId, policy.rules.commits?.limit),
    );
  }
  const target = inputs.targets[storyId]?.commits;
  if (target) {
    completed.push(
      ...(edits
        ? edits.finish(played === storyId && errored !== storyId)
        : Object.entries(target.fields).flatMap(([name, field]) =>
            commitEvidence(name, field.streams ?? target.streams),
          )),
    );
  }
  clearEdits();
  ready(
    storyId,
    completed.some((f) => f.outcome === "error")
      ? "failed"
      : played === storyId
        ? "played"
        : embedded
          ? "initial"
          : "rendered",
    completed,
  );
});
channel.on(events.query, (storyId: string) => {
  const bridge = window.__uiVerifier;
  if (bridge?.storyId === storyId)
    channel.emit(events.ready, { storyId, inputRevision: bridge.inputRevision });
});
channel.on(events.cancel, (id: Identity) => {
  if (pending && sameRun(pending.id, id)) pending.controller.abort();
});
channel.on(events.check, async (id: Identity) => {
  const bridge = window.__uiVerifier;
  if (bridge?.storyId !== id.storyId || bridge.inputRevision !== id.inputRevision) return;
  try {
    const result = await bridge.verify(id.runId);
    if (window.__uiVerifier === bridge) channel.emit(events.result, result);
  } catch {
    if (window.__uiVerifier === bridge) channel.emit(events.failure, id);
  }
});
let resizing: ReturnType<typeof setTimeout>;
window.addEventListener("resize", () => {
  const bridge = window.__uiVerifier;
  if (!bridge) return;
  channel.emit(events.changed, bridge.storyId);
  pending?.controller.abort();
  clearTimeout(resizing);
  resizing = setTimeout(() => {
    if (window.__uiVerifier === bridge) ready(bridge.storyId, bridge.stage, completed);
  }, 150);
});
window.addEventListener("pagehide", invalidate);
