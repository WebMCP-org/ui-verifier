import type { Destination, Popup } from "../behavior/press.ts";

// Playwright serializes this function. Keep live nodes, names and listeners
// in the page. The runner receives only the destinations and popup kind.
export function watchPress(control: Element, key: "Enter" | "Space") {
  const doc = control.ownerDocument;
  function* ancestors(el: Element | null): Generator<Element> {
    while (el) {
      yield el;
      const root = el.getRootNode();
      el = el.assignedSlot ?? el.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
  }
  function active() {
    let node = doc.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    return node;
  }
  function visible(el: Element) {
    if (!el.isConnected || !el.checkVisibility({ visibilityProperty: true })) return false;
    for (const node of ancestors(el))
      if (node.matches('[hidden],[inert],[aria-hidden="true" i]')) return false;
    return true;
  }
  function contains(parent: Element, node: Element | null) {
    for (const child of ancestors(node)) if (parent === child) return true;
    return false;
  }
  function destination(): Destination {
    if (!doc.hasFocus()) return "outside";
    const el = active();
    if (!el || el === doc.body || el === doc.documentElement) return "body";
    if (el.localName === "iframe") return "frame";
    if (!visible(el) || el.matches(":disabled")) return "hidden";
    return contains(control, el) ? "trigger" : "other";
  }
  function* elements(root: Document | ShadowRoot): Generator<Element> {
    for (const el of root.querySelectorAll("*")) {
      yield el;
      if (el.shadowRoot) yield* elements(el.shadowRoot);
    }
  }
  function kind(node: Element): Exclude<Popup, "multiple"> | undefined {
    if (node.matches('dialog[open],[role="dialog"],[role="alertdialog"]')) return "dialog";
    if (node.matches('[role="menu"]')) return "menu";
    if (node.matches('[role="listbox"]')) return "listbox";
    if (node.matches(":popover-open")) return "popover";
  }
  function surfaces() {
    const shown = new Map<Element, Exclude<Popup, "multiple">>();
    const tips = new Set<Element>();
    for (const node of elements(doc)) {
      const type = kind(node);
      if (type && visible(node)) shown.set(node, type);
      if (node.matches('[role="tooltip"]') && visible(node)) tips.add(node);
    }
    return { shown, tips };
  }
  let before: ReturnType<typeof surfaces>;
  // Compare the same visible surfaces before and after the key. Moving
  // into a pre-existing listbox does not make it a newly opened popup.
  function addedSurfaces(shown: ReturnType<typeof surfaces>["shown"]) {
    const added = [...shown].filter(([node, type]) => {
      if (before.shown.has(node)) return false;
      if (node.matches(":popover-open") || contains(node, active())) return true;
      if (node.id && control.getAttribute("aria-controls")?.split(/\s+/).includes(node.id))
        return true;
      if (type === "listbox")
        return control.matches('[aria-haspopup="listbox"],[role="combobox"][aria-expanded="true"]');
      // A passive live announcement may use a non-modal dialog role.
      if (
        type === "dialog" &&
        node.matches('[aria-modal="false"]') &&
        Array.from(ancestors(node)).some((parent) =>
          parent.matches('[aria-live="polite"],[aria-live="assertive"]'),
        )
      )
        return false;
      return true;
    });
    // A list of options inside a dialog belongs to that dialog.
    return added.filter(
      ([node]) => !added.some(([other]) => other !== node && contains(other, node)),
    );
  }
  // A tooltip can be portalled or inside the shadow root of the element
  // referenced by aria-describedby. Only match the current focus owner's hint.
  function tooltipForFocus(tips: Set<Element>) {
    const owner = active();
    if (!owner) return;
    const label = owner.getAttribute("aria-label")?.trim();
    const refs = ["aria-describedby", "aria-labelledby"].flatMap(
      (name) => owner.getAttribute(name)?.split(/\s+/) ?? [],
    );
    const matches = [...tips].filter((node) => {
      if (before.tips.has(node)) return false;
      if (label && label === node.textContent?.trim()) return true;
      const root = owner.getRootNode();
      for (const el of ancestors(node)) {
        if (el.getRootNode() === root && el.id && refs.includes(el.id)) return true;
      }
      return false;
    });
    const [node] = matches;
    if (node && matches.length === 1) return { owner, node };
  }
  let tip: ReturnType<typeof tooltipForFocus>;
  let opened: Element | undefined;
  let pressed = false;
  const onKey = (event: KeyboardEvent) => {
    if (
      event.isTrusted &&
      event.key === (key === "Space" ? " " : key) &&
      event.composedPath().includes(control)
    )
      pressed = true;
  };
  // Scrolling a newly focused control into view can fire a handler that
  // clicks it. Listen before focusing so a removed control is still observed.
  let clicked = false;
  const onClick = () => {
    clicked = true;
  };
  control.addEventListener("click", onClick, true);
  return {
    destination,
    beforeKey() {
      control.removeEventListener("click", onClick, true);
      if (!clicked) {
        before = surfaces();
        doc.addEventListener("keydown", onKey, true);
      }
      return { clicked, focus: destination() };
    },
    afterPress() {
      const { shown, tips } = surfaces();
      tip = tooltipForFocus(tips);
      const added = addedSurfaces(shown);
      const afterPress = destination();
      const popup: Popup | undefined = added.length > 1 ? "multiple" : added[0]?.[1];
      opened = added.length === 1 ? added[0]?.[0] : undefined;
      const menu = popup === "menu" ? opened : undefined;
      const emptyMenu =
        !!menu &&
        contains(menu, active()) &&
        !menu.hasAttribute("aria-owns") &&
        ![...elements(doc)].some(
          (el) =>
            el.matches('[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]') &&
            contains(menu, el) &&
            visible(el),
        );
      return { pressed, afterPress, popup, emptyMenu };
    },
    afterEscape(expected?: Element | null) {
      // A new focus destination can show its own native popover tooltip.
      const opener = tip && opened === tip.node ? tip.owner : control;
      const target = expected === undefined ? opener : expected;
      const returned =
        target && visible(target) && !target.matches(":disabled")
          ? contains(target, active())
          : undefined;
      const { shown, tips } = surfaces();
      const added = addedSurfaces(shown);
      // Only a distinct, observed dismissal inside the still-open original
      // surface permits another Escape. Ignored keys never get a retry.
      const dismissedTooltip = !!(
        tip &&
        opened &&
        opened !== tip.node &&
        added.length === 1 &&
        added[0]?.[0] === opened &&
        contains(opened, tip.owner) &&
        active() === tip.owner &&
        visible(tip.owner) &&
        !tips.has(tip.node)
      );
      return {
        dismissedTooltip,
        closed: !!opened && !shown.has(opened) && !added.length,
        destination: destination(),
        returned,
      };
    },
    stop() {
      control.removeEventListener("click", onClick, true);
      doc.removeEventListener("keydown", onKey, true);
    },
  };
}
