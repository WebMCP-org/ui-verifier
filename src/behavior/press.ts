import type { Finding } from "../policy/report.ts";

export type Destination = "trigger" | "other" | "body" | "hidden" | "frame" | "outside";
export type Popup = "dialog" | "menu" | "listbox" | "popover" | "multiple";

export interface PressTrace {
  key: "Enter" | "Space";
  afterPress: Destination;
  popup?: Popup;
  emptyMenu?: boolean;
  /** Escape dismissed an associated tooltip before a second Escape reached the popup. */
  tooltipDismissed?: true;
  escape?: {
    closed: boolean;
    destination: Destination;
    returned?: boolean;
  };
}

export function pressFinding(
  outcome: Finding["outcome"],
  summary: string,
  trace?: PressTrace,
): Finding {
  return {
    ruleId: "AX07",
    subject: "activation control",
    scope: "focus after keyboard activation",
    method: "browser",
    outcome,
    summary,
    ...(trace && {
      steps: [
        "Focus the control",
        "Press " + trace.key,
        ...(trace.tooltipDismissed ? ["Press Escape to dismiss the tooltip"] : []),
        ...(trace.escape ? ["Press Escape"] : []),
      ],
      witness: { ...trace },
    }),
  };
}

/** A click during focus can already have invoked the action. Keep the
 * evidence separate from a key that was never sent. */
export function assessEarlyClick(destination: Destination): Finding {
  const lost = destination === "body" || destination === "hidden";
  return {
    ...pressFinding(
      lost ? "fail" : "unknown",
      lost
        ? "The control received a click before the key press and lost focus."
        : "The control received a click during focus. Check whether focus alone should activate it.",
    ),
    steps: ["Focus the control"],
    witness: { clickBeforeKey: true, destination },
  };
}

function destinationProblem(destination: Destination, key: string, trace: PressTrace) {
  if (destination === "body")
    return pressFinding("fail", key + " left the document without a focused control.", trace);
  if (destination === "hidden")
    return pressFinding("fail", key + " left focus on a hidden or disabled element.", trace);
  if (destination === "frame" || destination === "outside")
    return pressFinding(
      "unknown",
      "Check where focus went after " + key + " outside this document.",
      trace,
    );
}

/** An intentional move to the next step is valid. Only a dismissible popup
 * carries an expectation about where Escape returns focus. */
export function assessPress(trace: PressTrace): Finding {
  const { key, afterPress, popup, escape } = trace;
  const press = destinationProblem(afterPress, key, trace);
  if (press) return press;
  if (popup === "multiple")
    return pressFinding("unknown", "Isolate one popup for the Escape check.", trace);
  if (escape) {
    const close = destinationProblem(escape.destination, "Escape", trace);
    if (close) return close;
    if (!escape.closed) return pressFinding("fail", "Escape left the " + popup + " open.", trace);
    if (escape.returned === false)
      return pressFinding(
        "fail",
        "Escape moved focus away from the expected return control.",
        trace,
      );
    if (escape.returned === undefined)
      return pressFinding(
        "unknown",
        "The opener disappeared. Specify the intended return control.",
        trace,
      );
  }
  if (trace.emptyMenu)
    return pressFinding(
      "unknown",
      "The menu received focus without a visible menu item. Check its empty state.",
      trace,
    );
  return pressFinding(
    "pass",
    escape
      ? "Escape closed the " + popup + " and returned focus."
      : "Focus stayed on a usable element after " + key + ".",
    trace,
  );
}
