import { isCount, isRecord } from "../json.ts";
import type { Finding } from "../policy/report.ts";

export interface RegionPlan {
  /** Keep this boundary mounted across the action. */
  region: string;
  /** A different boundary that should update during the same action. */
  control: string;
  maxCommits: number;
}

interface Sample {
  ready: boolean;
  controlCommits: number;
  commits: number;
  mounts: number;
  renderMs: number;
}

/** Aggregate measurements only. A missing observation never counts as zero. */
export interface RegionObservation extends Partial<Sample> {
  region?: string;
  control?: string;
  changed?: boolean;
  retained?: boolean;
}

function valid(plan: RegionPlan) {
  const label = (name: unknown) => typeof name === "string" && !!name && name.trim() === name;
  return (
    label(plan?.region) &&
    label(plan.control) &&
    plan.region !== plan.control &&
    isCount(plan.maxCommits)
  );
}

const help = "Choose distinct region and control names and a nonnegative integer commit limit.";

/** Give each screen instance one observer before it mounts. The callback
 * accepts the first three arguments of React's Profiler without importing React. */
export function trackCommits(plan: RegionPlan) {
  if (!valid(plan)) throw new Error(help);
  const { region, control } = plan;
  let seenRegion = false;
  let seenControl = false;
  let open: Sample | undefined;

  function onRender(
    id: string,
    phase: "mount" | "update" | "nested-update",
    actualDuration: number,
  ) {
    if (id !== region && id !== control) return;
    if (
      !["mount", "update", "nested-update"].includes(phase) ||
      !Number.isFinite(actualDuration) ||
      actualDuration < 0
    ) {
      if (open) open.ready = false;
      return;
    }
    if (phase === "mount") {
      if (id === region) seenRegion = true;
      else seenControl = true;
    }
    if (!open) return;
    if (id === control) {
      if (phase === "mount") open.ready = false;
      else open.controlCommits++;
      return;
    }
    open.commits++;
    if (phase === "mount") open.mounts++;
    open.renderMs += actualDuration;
  }

  function begin(find: () => Element | null) {
    if (open) throw new Error("Finish the previous observation before starting the next one.");
    const anchor = find();
    const sample: Sample = {
      ready: seenRegion && seenControl && !!anchor?.isConnected,
      commits: 0,
      controlCommits: 0,
      mounts: 0,
      renderMs: 0,
    };
    open = sample;
    return (changed: boolean): RegionObservation => {
      if (open !== sample) throw new Error("This observation has already finished.");
      open = undefined;
      const current = find();
      const retained = !anchor?.isConnected ? false : current ? current === anchor : undefined;
      return { region, control, ...sample, changed, retained };
    };
  }
  return { onRender, begin };
}

/** Allow only configured names, flags and finite measurements on the story channel. */
export function regionObservation(plan: RegionPlan, raw: unknown): RegionObservation {
  if (!isRecord(raw) || raw.region !== plan.region || raw.control !== plan.control) return {};
  const { ready, changed, retained, commits, controlCommits, mounts, renderMs } = raw;
  if (!isCount(commits) || !isCount(controlCommits) || !isCount(mounts) || mounts > commits)
    return {};
  if (
    renderMs !== undefined &&
    (typeof renderMs !== "number" ||
      !Number.isFinite(renderMs) ||
      renderMs < 0 ||
      (!commits && renderMs > 0))
  )
    return {};
  return {
    region: plan.region,
    control: plan.control,
    ready: ready === true,
    changed: changed === true,
    retained: typeof retained === "boolean" ? retained : undefined,
    commits,
    controlCommits,
    mounts,
    renderMs,
  };
}

const count = (n: number) => n + (n === 1 ? " commit" : " commits");

export function checkRegion(
  subject: string,
  plan: RegionPlan,
  observation: RegionObservation,
): Finding {
  const base = {
    ruleId: "commits",
    subject,
    method: "measurement",
    scope: "One retained region during one observed screen update",
    assumptions: [
      "Use a unique name for each boundary. Keep profiling enabled from mount until the change settles.",
      "A boundary commit can include work anywhere inside it. Render time excludes layout and paint.",
    ],
  } as const;
  if (!valid(plan)) return { ...base, outcome: "error", summary: help };
  const { region, control, maxCommits } = plan;
  const { ready, changed, retained, commits, controlCommits, mounts, renderMs } = regionObservation(
    plan,
    observation,
  );
  const missing = (reason: string): Finding => ({
    ...base,
    outcome: "unknown",
    summary: "Could not measure " + region + " during the update to " + control + ".",
    reason,
  });
  if (!ready || commits === undefined || mounts === undefined)
    return missing(
      "Use a profiling build. Observe both mounts and find the tracked element before starting.",
    );
  if (!changed)
    return missing("Confirm the expected change in the UI before finishing the measurement.");
  if (!controlCommits)
    return missing("Check that the " + control + " boundary recorded an update during the action.");
  if (retained === undefined) return missing("Look up the same element again after the action.");
  const kept = retained && !mounts;
  return {
    ...base,
    outcome: kept && commits <= maxCommits ? "pass" : "fail",
    summary: kept
      ? region + " recorded " + count(commits) + " during the update to " + control + "."
      : region + " remounted or its tracked element changed.",
    expected: "Keep " + region + " mounted with at most " + count(maxCommits) + ".",
    observed:
      control +
      " recorded " +
      count(controlCommits) +
      ". " +
      region +
      " recorded " +
      count(commits) +
      (renderMs !== undefined ? " (" + renderMs.toFixed(2) + " ms rendering)." : "."),
    coverage: {
      commits,
      controlCommits,
      mounts,
      limit: maxCommits,
      ...(renderMs !== undefined && { renderMs }),
    },
  };
}
