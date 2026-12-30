import { painted } from "../behavior/action-dom.ts";
import type { ElementContract } from "../markup/manifest.ts";
import type { Finding } from "../policy/report.ts";
import { locationOf } from "./tree.ts";

export interface ShadowTarget {
  host: string;
  /** Named slots promised for this specific story variant. */
  slots?: string[];
  /** An inner click expected to dispatch a public event on the host or in its root. */
  event?: { trigger: string; name: string };
}

export async function checkShadow(
  canvas: Element,
  contracts: ElementContract[],
  target: ShadowTarget,
  enabled: (rule: string) => boolean,
  signal: AbortSignal,
): Promise<Finding[]> {
  const hosts = canvas.querySelectorAll(target.host);
  const host = hosts.length === 1 ? hosts[0] : undefined;
  const contract = contracts.find((c) => c.tag === host?.localName);
  const root = host?.shadowRoot;
  const findings: Finding[] = [];
  const base = {
    method: "browser",
    subject: host ? locationOf(host) : target.host,
    scope: "configured shadow variant",
  } as const;
  const missing = (ruleId: string, reason: string) =>
    findings.push({
      ...base,
      ruleId,
      outcome: "unknown",
      summary: "Incomplete shadow evidence.",
      reason,
    });
  if (target.slots && enabled("SH01")) {
    if (!hosts.length || !target.slots.length)
      missing("SH01", "Select at least one host and one required slot.");
    for (const instance of hosts) {
      const declaration = contracts.find((c) => c.tag === instance.localName);
      const shadow = instance.shadowRoot;
      if (!shadow || !target.slots.every((name) => declaration?.slots.includes(name))) {
        missing(
          "SH01",
          "Declare each required slot in the manifest and expose an open shadow root.",
        );
        continue;
      }
      const available = new Set([...shadow.querySelectorAll("slot")].map((slot) => slot.name));
      const absent = target.slots.filter((slot) => !available.has(slot));
      findings.push({
        ...base,
        subject: locationOf(instance),
        ruleId: "SH01",
        outcome: absent.length ? "fail" : "pass",
        summary: absent.length
          ? "A promised slot is missing from this variant."
          : "All required slots rendered in this variant.",
        coverage: { promised: target.slots.length, observed: target.slots.length - absent.length },
        ...(absent.length && {
          witness: { missing: absent },
          expected: absent.join(", "),
          observed: "No corresponding slot element",
        }),
      });
    }
  }
  if (target.event && enabled("EV01")) {
    const { trigger, name } = target.event;
    const elements = root?.querySelectorAll<HTMLElement>(trigger);
    const button = elements?.length === 1 ? elements[0] : undefined;
    if (
      !host ||
      !root ||
      !contract?.events.includes(name) ||
      !button ||
      button.matches(':disabled,[aria-disabled="true"]') ||
      !button.getClientRects().length
    ) {
      missing("EV01", "Provide one visible enabled trigger in an open root and a declared event.");
      return findings;
    }
    const inner: Event[] = [];
    const direct: Event[] = [];
    const outer = new Set<Event>();
    const onInner = (event: Event) => {
      inner.push(event);
    };
    const onHost = (event: Event) => {
      // A composed inner event is retargeted to the host outside its root.
      if (event.composedPath()[0] === host) direct.push(event);
    };
    const onOuter = (event: Event) => {
      if (event.composedPath().includes(host)) outer.add(event);
    };
    root.addEventListener(name, onInner, true);
    host.addEventListener(name, onHost, true);
    canvas.addEventListener(name, onOuter);
    try {
      signal.throwIfAborted();
      button.click();
      await painted(signal);
    } finally {
      root.removeEventListener(name, onInner, true);
      host.removeEventListener(name, onHost, true);
      canvas.removeEventListener(name, onOuter);
    }
    // A host may translate a private inner event into a public one. Two
    // separate deliveries to the canvas would make the observation ambiguous.
    const events = direct.length ? [...direct, ...inner.filter((e) => outer.has(e))] : inner;
    const [event] = events;
    if (!event || events.length !== 1) {
      missing(
        "EV01",
        event
          ? "Isolate a single public dispatch for this trigger."
          : "No event was observed on the host or inside its root. Check the trigger and event name.",
      );
      return findings;
    }
    // The canvas queried this host in its own tree. A direct dispatch can
    // arrive without composed, even if the handler then removes the host.
    const crossesRoot = !direct.length;
    const flags = {
      origin: direct.length ? "host" : "shadow",
      bubbles: event.bubbles,
      composed: event.composed,
      reachedAncestor: outer.has(event),
    };
    const ok = flags.bubbles && (!crossesRoot || flags.composed) && flags.reachedAncestor;
    findings.push({
      ...base,
      ruleId: "EV01",
      outcome: ok ? "pass" : "fail",
      scope: "one public event from the host or its open shadow root",
      steps: ["Activate " + trigger, "Observe " + name + " at its origin and the canvas"],
      summary: ok
        ? "The public event reached its ancestor."
        : "The public event failed its propagation contract.",
      expected: crossesRoot
        ? "Bubbling, composed and received at the canvas"
        : "Bubbling from the host and received at the canvas",
      observed: JSON.stringify(flags),
      assumptions: [
        "One declared event per action. Payload shape and asynchronous dispatch are outside this check.",
      ],
      witness: { name, ...flags },
    });
  }
  return findings;
}
