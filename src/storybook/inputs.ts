import { validateScreen, type ConfiguredStep, type ScreenStep } from "./screen.ts";
import type { RenderedComposition } from "../composition/dom.ts";
import { type CommitTarget, validateCommits } from "../behavior/commits.ts";
import type { SearchTarget } from "../behavior/search-dom.ts";
import { checkService } from "../behavior/service.ts";
import type { ShadowTarget } from "../browser/shadow.ts";
import { revision, policyInput } from "../policy/revision.ts";
import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import type { ActionTarget } from "../behavior/action-dom.ts";
import { checkMemo, type Scope } from "../react/memo.ts";
import { checkJsxComposition, type JsxComposition } from "../composition/jsx.ts";
import type { Preset, Policy } from "../policy/resolve.ts";
import type { Finding } from "../policy/report.ts";
import { recommended } from "../policy/recommended.ts";
import { isRecord, isStringList } from "../json.ts";
import type { BrowserElementContract } from "../browser/elements.ts";
import { readManifests } from "../markup/manifest.ts";
import { checkQuantityModel, type Transition } from "../behavior/quantity.ts";
import type { QuantityTarget } from "../behavior/quantity-dom.ts";

export interface Target {
  service?: { contract: string; fixtures: string };
  memo?: { file: string; scope?: Scope };
  composition?: { file: string; contract: JsxComposition }[];
  renderedComposition?: RenderedComposition[];
  action?: ActionTarget;
  search?: SearchTarget;
  commits?: CommitTarget;
  screen?: readonly ScreenStep[];
  shadow?: ShadowTarget;
  quantity?: QuantityTarget;
  /** The transition function used by the fixture. No model is inferred from DOM behavior. */
  model?: Transition;
  /** Local sources or fixtures whose changes invalidate the rendered result. */
  files?: string[];
  policy?: Preset;
}

export interface Options {
  manifests?: string[];
  /** Manifest attributes that must use attributeChangedCallback, by tag. */
  requiredObservedAttributes?: Record<string, readonly string[]>;
  preset?: Preset;
  targets?: Record<string, Target>;
}

export interface Inputs {
  contracts: BrowserElementContract[];
  evidence: Finding[];
  revision: string;
  defaults: { policy: Policy; revision: string };
  targets: Record<
    string,
    {
      action?: ActionTarget;
      search?: SearchTarget;
      commits?: CommitTarget;
      screen?: readonly ConfiguredStep[];
      shadow?: ShadowTarget;
      renderedComposition?: RenderedComposition[];
      quantity?: QuantityTarget;
      evidence: Finding[];
      revision: string;
      overrides?: Inputs["defaults"];
    }
  >;
}

/** Only the findings and reviewable policy cross into the preview, never the input module or its source. */
export function collect(
  { preset = recommended, targets = {}, manifests = [], requiredObservedAttributes = {} }: Options,
  root: string,
  watch: (path: string) => void,
): Inputs {
  const missing: Finding[] = [];
  const documents = manifests.flatMap((path) => {
    const file = resolve(root, path);
    watch(file);
    try {
      return [readFileSync(file, "utf8")];
    } catch (error) {
      const absent = error instanceof Error && "code" in error && error.code === "ENOENT";
      missing.push({
        ruleId: "manifest",
        scope: "configured custom elements",
        subject: relative(root, file).split(sep).join("/"),
        method: "source",
        outcome: absent ? "unknown" : "error",
        summary: absent ? "Manifest unavailable." : "Manifest is unreadable or invalid.",
        reason: "Regenerate the declared manifest before verifying this Storybook.",
      });
      return [];
    }
  });
  let contracts: BrowserElementContract[] = [];
  try {
    contracts = readManifests(documents);
  } catch {
    missing.push({
      ruleId: "manifest",
      method: "source",
      scope: "configured custom elements",
      subject: "manifests",
      outcome: "error",
      summary: "The configured manifests could not be linked.",
      reason: "Check schema, duplicate declarations and superclass references.",
    });
  }
  if (!isRecord(requiredObservedAttributes))
    throw new Error("Group requiredObservedAttributes by tag.");
  for (const [tag, names] of Object.entries(requiredObservedAttributes)) {
    const contract = contracts.find((entry) => entry.tag === tag);
    // A missing or invalid manifest already has its own actionable finding.
    if (!contract && missing.length) continue;
    if (
      !contract ||
      !isStringList(names) ||
      new Set(names).size !== names.length ||
      names.some((name) => !contract.attributes.includes(name))
    )
      throw new Error(
        "Specify distinct manifest attributes for " + tag + " in requiredObservedAttributes.",
      );
    contract.requiredObservedAttributes = names;
  }
  const inputs: Inputs = {
    defaults: policyInput(preset),
    targets: {},
    contracts,
    evidence: missing,
    revision: revision(JSON.stringify({ contracts, missing })),
  };
  for (const [
    storyId,
    {
      memo,
      composition,
      renderedComposition,
      action,
      policy,
      quantity,
      model,
      files,
      shadow,
      search,
      service,
      commits,
      screen,
    },
  ] of Object.entries(targets)) {
    if (!storyId.trim() || Object.hasOwn(Object.prototype, storyId))
      throw new Error("Invalid story target.");
    if (commits) validateCommits(commits);
    if (screen !== undefined) validateScreen(screen);
    const sources = (files ?? []).map((path) => {
      const file = resolve(root, path);
      watch(file);
      return revision(readFileSync(file, "utf8"));
    });
    const evidence: Finding[] = [];
    let source = "";
    if (memo) {
      const file = resolve(root, memo.file);
      watch(file);
      const subject = relative(root, file).split(sep).join("/");
      try {
        source = readFileSync(file, "utf8");
      } catch {
        evidence.push({
          ruleId: "RC01",
          scope: memo.scope ?? "direct-bindings",
          subject,
          method: "formula",
          outcome: "unknown",
          summary: "Source unavailable.",
          reason: "Check the configured component path.",
        });
      }
      if (!evidence.length) {
        const finding = checkMemo(source, subject, memo.scope);
        const conflict = finding.outcome === "fail" && finding.witness.conflicts[0];
        evidence.push({
          ...finding,
          ...(conflict && { source: { line: conflict.line, column: conflict.column } }),
        });
      }
    }
    for (const entry of composition ?? []) {
      const file = resolve(root, entry.file);
      const subject = relative(root, file).split(sep).join("/");
      watch(file);
      let text;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        evidence.push({
          ruleId: "composition",
          method: "formula",
          scope: "explicit JSX slots",
          subject,
          outcome: "unknown",
          summary: "Composition source unavailable.",
          reason: "Check the configured component path.",
        });
        continue;
      }
      sources.push(revision(text));
      evidence.push(checkJsxComposition(text, subject, entry.contract));
    }
    if (service) {
      const read = (path: string) => {
        const file = resolve(root, path);
        watch(file);
        const json = readFileSync(file, "utf8");
        sources.push(revision(json));
        return JSON.parse(json);
      };
      evidence.push(...checkService(read(service.contract), read(service.fixtures)));
    }
    if (model) evidence.push(checkQuantityModel(model));
    const overrides =
      policy && policyInput({ ...policy, extends: [preset, ...(policy.extends ?? [])] });
    inputs.targets[storyId] = {
      action,
      commits,
      screen: screen?.map((step) =>
        step.kind === "composition"
          ? { ...step, contractRevision: revision(JSON.stringify(step.contract)) }
          : step,
      ),
      shadow,
      renderedComposition,
      search,
      quantity,
      evidence,
      overrides,
      revision: revision(
        JSON.stringify({
          action,
          source,
          memo,
          composition,
          renderedComposition,
          quantity,
          evidence,
          sources,
          shadow,
          search,
          commits,
          screen,
        }),
      ),
    };
  }
  return inputs;
}
