import { painted } from "../behavior/action-dom.ts";
import type { ElementContract } from "../markup/manifest.ts";
import type { Finding } from "../policy/report.ts";
import { locationOf } from "./checks.ts";

export interface ShadowTarget {
  host: string;
  /** Named slots promised for this specific story variant. */
  slots?: string[];
  /** An isolated synchronous click expected to dispatch a public event from inside the root. */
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
    let inner: Event | undefined;
    const outer = new Set<Event>();
    const onInner = (event: Event) => {
      inner = event;
    };
    const onOuter = (event: Event) => {
      if (event.composedPath().includes(host)) outer.add(event);
    };
    root.addEventListener(name, onInner, true);
    canvas.addEventListener(name, onOuter);
    try {
      signal.throwIfAborted();
      button.click();
      await painted(signal);
    } finally {
      root.removeEventListener(name, onInner, true);
      canvas.removeEventListener(name, onOuter);
    }
    if (!inner) {
      missing(
        "EV01",
        "The trigger produced no observable inner event. Check reachability and the event name.",
      );
      return findings;
    }
    const flags = {
      bubbles: inner.bubbles,
      composed: inner.composed,
      reachedAncestor: outer.has(inner),
    };
    const ok = flags.bubbles && flags.composed && flags.reachedAncestor;
    findings.push({
      ...base,
      ruleId: "EV01",
      outcome: ok ? "pass" : "fail",
      scope: "one synchronous public event from an open shadow root",
      steps: ["Activate " + trigger, "Observe " + name + " inside the root and at the canvas"],
      summary: ok
        ? "The public event reached its ancestor."
        : "The inner event failed its public propagation contract.",
      expected: "Bubbling, composed and received outside the host",
      observed: JSON.stringify(flags),
      assumptions: [
        "One declared event per action. Payload shape and asynchronous dispatch are outside this check.",
      ],
      ...(!ok && { witness: { name, ...flags } }),
    });
  }
  return findings;
}
