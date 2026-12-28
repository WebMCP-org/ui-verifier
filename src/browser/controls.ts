export type ControlCheck = { outcome: "pass" } | { outcome: "fail" | "unknown"; reason: string };

export type FormOwnerCheck =
  | { outcome: "pass" }
  | { outcome: "unknown"; reason: string }
  | {
      outcome: "fail";
      code: "unmounted" | "invalid-owner" | "detached" | "wrong-owner" | "unlisted";
      reason: string;
    };

/** Require a particular native form owner. Self-contained for locator.evaluate.
 * Native association can differ from visual containment and submit events. */
export function checkFormOwner(control: Element | null, expected: Element | null): FormOwnerCheck {
  if (!control?.isConnected || !expected?.isConnected)
    return { outcome: "fail", code: "unmounted", reason: "Expected a mounted control and form." };
  const view = control.ownerDocument.defaultView;
  if (!view) return { outcome: "unknown", reason: "The control has no browsing context." };
  if (!(expected instanceof view.HTMLFormElement))
    return {
      outcome: "fail",
      code: "invalid-owner",
      reason: "Expected a form in the control's document.",
    };
  if (
    !(control instanceof view.HTMLInputElement) &&
    !(control instanceof view.HTMLButtonElement) &&
    !(control instanceof view.HTMLTextAreaElement) &&
    !(control instanceof view.HTMLSelectElement)
  )
    return { outcome: "unknown", reason: "Expected a native input, button, textarea or select." };
  if (!control.form)
    return { outcome: "fail", code: "detached", reason: "The control has no form owner." };
  if (control.form !== expected)
    return { outcome: "fail", code: "wrong-owner", reason: "A different form owns the control." };
  // Image inputs have an owner, but are deliberately omitted from form.elements.
  if (control instanceof view.HTMLInputElement && control.type === "image")
    return { outcome: "pass" };
  // A control called "elements" can hide the normal form.elements property.
  const elements = Object.getOwnPropertyDescriptor(
    view.HTMLFormElement.prototype,
    "elements",
  )?.get?.call(expected);
  if (!(elements instanceof view.HTMLFormControlsCollection))
    return { outcome: "unknown", reason: "Cannot read the form's control collection." };
  return Array.from(elements).includes(control)
    ? { outcome: "pass" }
    : { outcome: "fail", code: "unlisted", reason: "The form does not list the control." };
}

/** Check a specific required action in its current position. Never scroll,
 * click or focus it. Keep this function self-contained for Playwright's
 * locator.evaluate and use the element's document, including in an iframe.
 * DOM text, ids and class names stay out of reports. */
export async function checkReachability(
  control: Element | null,
  boundary?: Element,
): Promise<ControlCheck> {
  if (!control) return { outcome: "fail", reason: "Expected that the required control exists." };
  const view = control.ownerDocument.defaultView;
  if (
    !view ||
    !control.isConnected ||
    !control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  ) {
    return { outcome: "fail", reason: "Expected that the control is painted." };
  }
  if (boundary && (!boundary.isConnected || boundary.ownerDocument !== control.ownerDocument)) {
    return { outcome: "fail", reason: "Expected a connected boundary in the control's document." };
  }

  // Sample the control and its clipping ancestors in the same layout pass.
  // An unobscured center alone misses controls cut off by a scroll container.
  const entry = await new Promise<IntersectionObserverEntry>((resolve) => {
    const observer = new view.IntersectionObserver(([sample]) => {
      if (!sample) return;
      observer.disconnect();
      resolve(sample);
    });
    observer.observe(control);
  });
  const rect = entry.boundingClientRect;
  if (rect.width <= 0 || rect.height <= 0)
    return { outcome: "fail", reason: "Expected a control with width and height." };
  const bounds = boundary?.getBoundingClientRect();
  const edges = {
    left: Math.max(0, bounds?.left ?? 0) - rect.left,
    right: rect.right - Math.min(view.innerWidth, bounds?.right ?? view.innerWidth),
    top: Math.max(0, bounds?.top ?? 0) - rect.top,
    bottom: rect.bottom - Math.min(view.innerHeight, bounds?.bottom ?? view.innerHeight),
  };
  for (const edge of ["left", "right", "top", "bottom"] as const) {
    if (edges[edge] > 1)
      return {
        outcome: "fail",
        reason: "Expected the control " + edge + " edge inside its boundary.",
      };
    if (Math.abs(entry.intersectionRect[edge] - rect[edge]) > 1)
      return {
        outcome: "fail",
        reason: "Expected that the control " + edge + " edge is not clipped by an ancestor.",
      };
  }

  // Chromium can retarget a slotted text hit to the host even when the first
  // painted element is the button. Firefox can still report the inner button
  // through an outside overlay. Check the first hit in every containing tree.
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  for (let target: Element | undefined = control; target;) {
    const tree: Node = target.getRootNode();
    if (!(tree instanceof view.Document || tree instanceof view.ShadowRoot))
      return { outcome: "unknown", reason: "The control detached during hit testing." };
    const stack = tree.elementsFromPoint(x, y);
    let hit: Element | undefined = stack[0];
    while (hit && hit !== target) {
      const root: Node = hit.getRootNode();
      hit =
        hit.assignedSlot ??
        hit.parentElement ??
        (root instanceof view.ShadowRoot ? root.host : undefined);
    }
    if (!hit)
      return {
        outcome: "fail",
        reason: "Expected that the control center is not covered or clipped.",
      };
    target = "host" in tree ? tree.host : undefined;
    // Some engines omit the host from the inner hit stack. Its generated
    // content can intercept even when the internal button appears first.
    if (target && !stack.includes(target)) {
      for (const pseudo of ["::before", "::after"]) {
        const style = view.getComputedStyle(target, pseudo);
        if (
          style.content !== "none" &&
          style.content !== "normal" &&
          style.display !== "none" &&
          style.visibility === "visible" &&
          style.pointerEvents !== "none"
        ) {
          return {
            outcome: "unknown",
            reason:
              "The shadow host has generated content outside the hit stack. Verify the receiver with a real press.",
          };
        }
      }
    }
  }
  return { outcome: "pass" };
}

/** Record the resting outline before keyboard input, including forced colors. */
export function captureOutline(owner: Element) {
  const style = getComputedStyle(owner);
  return {
    owner,
    paint: [style.outlineStyle, style.outlineWidth, style.outlineColor].join(" "),
  };
}

/** A contract for designs that use one CSS outline on the control or a
 * specific ancestor. This checks computed styles, not pixel contrast. */
export function checkKeyboardOutline(
  control: Element,
  before: ReturnType<typeof captureOutline> | undefined,
  owner: Element = control,
): ControlCheck {
  const view = control.ownerDocument.defaultView;
  const tree = control.getRootNode();
  if (!view || !(tree instanceof view.Document || tree instanceof view.ShadowRoot))
    return { outcome: "unknown", reason: "Cannot inspect focus outside the control's document." };
  if (tree.activeElement !== control || !control.matches(":focus-visible"))
    return { outcome: "fail", reason: "Expected visible keyboard focus on the control." };
  const canvas = control.ownerDocument.createElement("canvas").getContext("2d");
  if (!canvas)
    return {
      outcome: "unknown",
      reason: "Cannot resolve the outline color without a canvas context.",
    };
  const painted = (element: Element) => {
    const style = getComputedStyle(element);
    if (style.outlineStyle === "none" || parseFloat(style.outlineWidth) < 1) return false;
    if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = "transparent";
    canvas.fillStyle = style.outlineColor;
    canvas.fillRect(0, 0, 1, 1);
    return (canvas.getImageData(0, 0, 1, 1).data[3] ?? 0) > 0;
  };
  if (!painted(owner))
    return { outcome: "fail", reason: "Expected that keyboard focus has a painted indicator." };
  for (let node: Element | undefined = control; node !== owner;) {
    if (!node)
      return { outcome: "fail", reason: "Expected the ring owner to contain the control." };
    if (painted(node))
      return { outcome: "fail", reason: "Expected that keyboard focus paints one ring." };
    const root: Node = node.getRootNode();
    node =
      node.assignedSlot ??
      node.parentElement ??
      (root instanceof view.ShadowRoot ? root.host : undefined);
  }
  if (before?.owner !== owner)
    return { outcome: "unknown", reason: "Measure the same unfocused owner before sending input." };
  if (before.paint === captureOutline(owner).paint)
    return { outcome: "fail", reason: "Expected that focus changes its indicator." };
  return { outcome: "pass" };
}
