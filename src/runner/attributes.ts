import type { Page } from "playwright";
import type { CalibrationPlan, Failure } from "../policy/calibration.ts";
import type { Pairing } from "../policy/pairs.ts";
import type { BrowserScenario } from "./calibration.ts";

export type AttributeEdit =
  | { selector: string; name: string; from: string | null; to: string | null }
  | { selector: string; duplicate: true };

export interface AttributeControl {
  id: string;
  label?: string;
  edits: readonly AttributeEdit[];
  failures: readonly Failure[];
}

function witness(edits: readonly AttributeEdit[], restored: boolean) {
  return JSON.stringify(
    edits.map((edit) =>
      "duplicate" in edit
        ? [edit.selector, "count", 2]
        : [edit.selector, edit.name, restored ? edit.from : edit.to],
    ),
  );
}

// This function is serialized by Playwright. Resolve *all* nodes before
// mutation, including aliases that differ in selector or attribute case.
async function editPage({
  groups,
  undo,
}: {
  groups: readonly (readonly AttributeEdit[])[];
  undo: number[];
}) {
  const targets = new Map<Element, Set<string>>();
  const resolved = groups.map((group) =>
    group.map((edit) => {
      const nodes = document.querySelectorAll(edit.selector);
      const node = nodes[0];
      if (!node || nodes.length !== 1) throw new Error("Expected one match for " + edit.selector);
      if ("name" in edit) {
        const key = node instanceof HTMLElement ? edit.name.toLowerCase() : edit.name;
        const writes = targets.get(node) ?? new Set<string>();
        if (writes.has(key)) throw new Error("Two edits target the same attribute.");
        writes.add(key);
        targets.set(node, writes);
        if (edit.from === edit.to || node.getAttribute(edit.name) !== edit.from)
          throw new Error("Unexpected starting state for " + edit.selector + " / " + edit.name);
      }
      return { edit, node };
    }),
  );
  const layout = () =>
    new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  const apply = (restoring: boolean) => {
    for (const [i, group] of resolved.entries()) {
      if (restoring && !undo.includes(i)) continue;
      for (const { node, edit } of group) {
        if ("duplicate" in edit) node.after(node.cloneNode(true));
        else {
          const value = restoring ? edit.from : edit.to;
          if (value === null) node.removeAttribute(edit.name);
          else node.setAttribute(edit.name, value);
        }
      }
    }
  };
  const read = () =>
    resolved.map((group) =>
      JSON.stringify(
        group.map(({ edit, node }) => {
          const current = document.querySelectorAll(edit.selector);
          if ("duplicate" in edit) return [edit.selector, "count", current.length];
          if (current.length !== 1 || current[0] !== node)
            throw new Error("Edit target changed after layout.");
          const value = node.getAttribute(edit.name);
          if (edit.name === "style" && value === "display:none" && node.getClientRects().length)
            throw new Error("The hidden element still occupies space.");
          return [edit.selector, edit.name, value];
        }),
      ),
    );
  apply(false);
  await layout();
  const before = read();
  if (undo.length) {
    apply(true);
    await layout();
  }
  return { before, after: undo.length ? read() : before };
}

interface AttributeOptions extends Omit<
  BrowserScenario,
  "plan" | "prepare" | "pairing" | "labels"
> {
  checks: CalibrationPlan["checks"];
  controls: readonly AttributeControl[];
}

/** A reversible attribute fixture for ordinary DOM stories. Keep selectors,
 * labels and the behavior probe in the application. */
export function attributeScenario({
  checks,
  controls,
  ...probe
}: AttributeOptions): BrowserScenario {
  const original = controls.filter((c) => !c.edits.length);
  const baseline = original[0];
  if (original.length !== 1 || !baseline || baseline.failures.length)
    throw new Error("Specify one unchanged valid control.");
  const changes: Pairing["changes"] = Object.fromEntries(
    controls
      .filter((c) => c !== baseline)
      .map(({ id, edits }) => [
        id,
        edits.some((edit) => "duplicate" in edit)
          ? null
          : {
              targets: edits.map((edit) =>
                JSON.stringify([edit.selector, "name" in edit && edit.name.toLowerCase()]),
              ),
              restored: witness(edits, true),
            },
      ]),
  );
  const byId = new Map(controls.map((c) => [c.id, c.edits]));
  function edits(id: string) {
    const group = byId.get(id);
    if (!group) throw new Error("Missing control " + id);
    return group;
  }
  return {
    ...probe,
    labels: Object.fromEntries(controls.map((c) => [c.id, c.label ?? c.id])),
    plan: {
      checks,
      controls: controls.map(({ id, edits, failures }) => ({
        id,
        failures,
        witness: witness(edits, false),
      })),
    },
    async prepare(page: Page, id: string) {
      const result = await page.evaluate(editPage, { groups: [edits(id)], undo: [] });
      const value = result.after[0];
      if (value === undefined) throw new Error("Missing edit witness.");
      return value;
    },
    pairing: {
      plan: { baseline: baseline.id, changes },
      async prepare(page, applied, restored) {
        const groups = applied.map(edits);
        const undo = restored.map((id) => applied.indexOf(id));
        const { before, after } = await page.evaluate(editPage, { groups, undo });
        const [a, b] = before,
          [c, d] = after;
        if (!a || !b || !c || !d) throw new Error("Missing pair witness.");
        return { before: [a, b], after: [c, d] };
      },
    },
  };
}
