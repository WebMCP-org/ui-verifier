import { isStringList } from "../json.ts";
import type { ElementContract } from "../markup/manifest.ts";
import type { Finding } from "../policy/report.ts";
import { locationOf, trees } from "./tree.ts";

export interface BrowserElementContract extends ElementContract {
  /** Project-owned callback requirements, independent of the element's implementation. */
  requiredObservedAttributes?: readonly string[];
}

interface Control extends HTMLElement {
  form?: string;
  updateComplete?: Promise<boolean>;
}

/** Exercise a fresh, disposable instance. The inspected story and its user's data remain untouched. */
async function checkOwner(tag: string, signal: AbortSignal): Promise<Finding> {
  const base = {
    ruleId: "FC04",
    method: "browser",
    scope: "form owner by ID",
    subject: tag,
    steps: [
      "Mount inside form A",
      "Set the form property to B's ID",
      "Read both forms' elements",
      "Remove the form attribute",
    ],
    assumptions: ["The manifest declares a string form property mapped to the form attribute."],
  } as const;
  const missing = (reason: string): Finding => ({
    ...base,
    outcome: "unknown",
    summary: "Cannot observe form ownership.",
    reason,
  });
  if (!window.ElementInternals) return missing("Form internals are unavailable.");
  const fixture = document.createElement("div");
  fixture.hidden = true;
  const a = document.createElement("form");
  const b = document.createElement("form");
  b.id = "verifier-" + crypto.randomUUID();
  const control: Control = document.createElement(tag);
  if (!("form" in control)) return missing("No public form property on the registered element.");
  const owner = () => [a, b].map((form) => [...form.elements].includes(control));
  a.append(control);
  fixture.append(a, b);
  try {
    document.body.append(fixture);
    await control.updateComplete;
    signal.throwIfAborted();
    if (!owner()[0]) return missing("The ancestor form did not initially own the control.");
    control.form = b.id;
    await control.updateComplete;
    const assigned = owner();
    control.removeAttribute("form");
    await control.updateComplete;
    const removed = owner();
    const ok = !assigned[0] && assigned[1] && removed[0] && !removed[1];
    const describe = ([a, b]: boolean[]) => (a ? (b ? "both" : "A") : b ? "B" : "neither");
    return {
      ...base,
      outcome: ok ? "pass" : "fail",
      expected: "A → B → A",
      observed: `A → ${describe(assigned)} → ${describe(removed)}`,
      summary: ok
        ? "The assigned owner and ancestor were observed in sequence."
        : "The registered form owner disagrees with the public form property.",
      ...(!ok && { witness: { assigned, removed } }),
    };
  } finally {
    fixture.remove();
  }
}

function renderedElements() {
  const rendered = new Map<string, Element[]>();
  for (const tree of trees(document))
    for (const el of tree.querySelectorAll("*")) {
      const tag = el.localName;
      if (!tag.includes("-")) continue;
      const group = rendered.get(tag) ?? [];
      group.push(el);
      rendered.set(tag, group);
    }

  return rendered;
}

function registration(tag: string, instances: Element[]): Finding {
  // Check the actual hosts, including those in open shadow roots. A global
  // constructor alone would miss failed upgrades and scoped registries.
  const missing = instances.filter((el) => !el.matches(":defined"));
  return {
    ruleId: "registration",
    subject: tag,
    scope: "rendered manifest hosts",
    method: "browser",
    outcome: missing.length ? "fail" : "pass",
    coverage: { hosts: instances.length, defined: instances.length - missing.length },
    summary: missing.length
      ? "A declared custom element is still undefined in this story."
      : "Every observed host for this tag matches :defined.",
    assumptions: ["This mounted variant should be defined when the story completes."],
    ...(missing[0] && {
      expected: "All rendered hosts match :defined.",
      observed: locationOf(missing[0]),
      witness: { unregistered: missing.length },
    }),
  };
}

function observedAttributes(
  { tag, attributes, requiredObservedAttributes: required }: BrowserElementContract,
  instances: Element[],
): Finding {
  const ctor = customElements.get(tag);
  const base = {
    ruleId: "CE01",
    subject: tag,
    scope: "attributeChangedCallback registration",
    method: "browser",
  } as const;
  if (required?.length === 0)
    return {
      ...base,
      outcome: "not_applicable",
      summary: "The project requires no attribute callbacks for this element.",
    };
  if (!ctor || instances.some((el) => el.constructor !== ctor))
    return {
      ...base,
      outcome: "unknown",
      summary: "Cannot identify one registered constructor for these hosts.",
      reason: "Check the registration and any scoped registries.",
    };

  // The platform reads the list only for a definition with a callback.
  // A manifest also describes attributes handled entirely by CSS or observers.
  const observed =
    typeof ctor.prototype.attributeChangedCallback === "function" && "observedAttributes" in ctor
      ? ctor.observedAttributes
      : [];
  if (!isStringList(observed)) throw new Error("Invalid observedAttributes for " + tag + ".");
  const seen = new Set(observed);
  const names = required ?? attributes;
  const missing = names.filter(
    (name) => !seen.has(name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())),
  );
  const coverage = {
    declared: attributes.length,
    checked: names.length,
    observed: names.length - missing.length,
  };
  if (!missing.length)
    return {
      ...base,
      coverage,
      outcome: "pass",
      summary: "The constructor declares observation of every checked attribute.",
    };
  return {
    ...base,
    coverage,
    outcome: required ? "fail" : "unknown",
    summary: required
      ? "Required attribute callbacks are missing."
      : "Some attributes have no confirmed callback.",
    reason: required
      ? "Check attributeChangedCallback and the observedAttributes list."
      : "CSS or a MutationObserver can handle attributes directly. Declare requiredObservedAttributes or check the visible effect in play.",
    witness: { missing },
  };
}

function namedSlots({ tag, slots }: ElementContract, instances: Element[]): Finding {
  const roots = instances.flatMap((el) => (el.shadowRoot ? [el.shadowRoot] : []));
  const names = new Set(
    roots.flatMap((root) => [...root.querySelectorAll("slot")].map((slot) => slot.name)),
  );
  const missing = slots.filter((name) => !names.has(name));
  const unknown = missing.length > 0;
  return {
    ruleId: "SH01",
    subject: tag,
    scope: "named slots in this story",
    method: "browser",
    outcome: unknown ? "unknown" : "pass",
    summary: unknown
      ? "Some declared slots were not observed."
      : "All named slots were seen in at least one instance.",
    coverage: {
      declared: slots.length,
      observed: slots.length - missing.length,
      openRoots: roots.length,
    },
    witness: { seen: slots.filter((name) => names.has(name)), missing },
    ...(unknown && {
      reason: "The slot may be conditional or private. Supply a fixture that requires it.",
    }),
  };
}

export async function checkElements(
  contracts: BrowserElementContract[],
  signal: AbortSignal,
  enabled: (id: string) => boolean,
) {
  const findings: Finding[] = [];

  const rendered = renderedElements();
  for (const contract of contracts) {
    const { tag, attributes, slots, formOwner } = contract;
    const instances = rendered.get(tag);
    if (!instances) continue;
    if (enabled("registration")) findings.push(registration(tag, instances));
    if (enabled("CE01") && attributes.length)
      findings.push(observedAttributes(contract, instances));
    if (enabled("SH01") && slots.length) findings.push(namedSlots(contract, instances));
    if (formOwner && enabled("FC04")) findings.push(await checkOwner(tag, signal));
  }
  return findings;
}
