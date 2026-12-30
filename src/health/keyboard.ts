import { isCount, isMember, records } from "../json.ts";

export interface KeyboardIssue {
  outcome: "fail" | "unknown" | "error";
  summary: string;
  /** A story can fail before the first control is discovered. */
  position?: number;
  clickBeforeKey?: true;
  tooltipDismissed?: true;
}

export interface KeyboardStory {
  id: string;
  controls: number;
  skipped: number;
  passed: number;
  issues: KeyboardIssue[];
}

export interface KeyboardRun {
  book: string;
  revision: string;
  browser: string;
  key: "Enter" | "Space";
  escape: "auto" | "off";
  selection: "sample" | "variants" | "all" | "control";
  theme: "light" | "dark";
  width: number;
  height: number;
  settleMs: number;
  fixedTime?: string;
  selector?: "custom";
  play?: "requested";
  stories: KeyboardStory[];
}

export type KeyboardEvidence = KeyboardRun | { unavailable: "missing" | "invalid" | "older" };

function validStory(value: Record<string, unknown>, selection: unknown) {
  const { controls, skipped, passed, issues } = value;
  if (!isCount(controls) || !isCount(skipped) || !isCount(passed) || !records(issues)) return false;
  if ((selection === "all" && skipped !== 0) || (selection === "control" && controls - skipped > 1))
    return false;
  if (selection === "variants" && controls > 0 && skipped === controls) return false;
  const positions = new Set<number>();
  for (const issue of issues) {
    const { position, outcome, summary, clickBeforeKey, tooltipDismissed } = issue;
    if (
      !isMember(["fail", "unknown", "error"], outcome) ||
      typeof summary !== "string" ||
      !summary.trim() ||
      (clickBeforeKey !== undefined && clickBeforeKey !== true) ||
      (tooltipDismissed !== undefined && tooltipDismissed !== true)
    )
      return false;
    if (position === undefined) {
      if (outcome === "fail" || passed || issues.length > 1) return false;
    } else {
      if (!isCount(position) || !position || position > controls || positions.has(position))
        return false;
      positions.add(position);
    }
  }
  return passed + skipped + positions.size === controls;
}

function validRun(value: Record<string, unknown>, revision: string, inventory: Set<string>) {
  if (
    value.revision !== revision ||
    typeof value.book !== "string" ||
    !value.book ||
    value.book.includes("/") ||
    typeof value.browser !== "string" ||
    !value.browser.trim() ||
    !isMember(["light", "dark"], value.theme) ||
    !isMember(["Enter", "Space"], value.key) ||
    !isMember(["auto", "off"], value.escape) ||
    !isMember(["sample", "variants", "all", "control"], value.selection) ||
    !isCount(value.width) ||
    !value.width ||
    !isCount(value.height) ||
    !value.height ||
    value.width > 8192 ||
    value.height > 8192 ||
    !isCount(value.settleMs) ||
    value.settleMs >= 120000 ||
    (value.selector !== undefined && value.selector !== "custom") ||
    (value.play !== undefined && value.play !== "requested") ||
    (value.fixedTime !== undefined &&
      (typeof value.fixedTime !== "string" ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.fixedTime) ||
        !Number.isFinite(Date.parse(value.fixedTime)))) ||
    !records(value.stories) ||
    !value.stories.length ||
    (value.selection === "control" && value.stories.length !== 1)
  )
    return false;
  const seen = new Set<string>();
  for (const story of value.stories) {
    if (
      typeof story.id !== "string" ||
      seen.has(story.id) ||
      !inventory.has(value.book + "/" + story.id) ||
      !validStory(story, value.selection)
    )
      return false;
    seen.add(story.id);
  }
  return true;
}

export function validKeyboardEvidence(
  value: unknown,
  revision: string,
  inventory: Set<string>,
): value is KeyboardEvidence[] {
  return (
    records(value) &&
    value.length > 0 &&
    value.every((run) =>
      Object.hasOwn(run, "unavailable")
        ? Object.keys(run).length === 1 &&
          isMember(["missing", "invalid", "older"], run.unavailable)
        : validRun(run, revision, inventory),
    )
  );
}
