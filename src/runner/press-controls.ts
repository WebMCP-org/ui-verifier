import type { Page } from "playwright";

const controls = [
  "button",
  "summary",
  'input:is([type="button"],[type="submit"],[type="reset"],[type="image"])',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="treeitem"]',
  '[role="combobox"]',
  '[aria-haspopup]:not([aria-haspopup="false"])',
].join(",");

/** A private replay key distinguishes e.g. Previous and Next in the same
 * component. No names, attributes or selectors go into findings. */
export function pressControls(page: Page, selector = controls) {
  return page
    .locator("body")
    .locator(selector)
    .evaluateAll((nodes) => {
      function eligible(node: Element) {
        if (
          !(node instanceof HTMLElement) ||
          node.matches(":disabled") ||
          !node.getClientRects().length ||
          !node.checkVisibility({ visibilityProperty: true, opacityProperty: true })
        )
          return false;
        let current: Element | null = node;
        while (current) {
          if (current.matches('[inert],[hidden],[aria-hidden="true" i],[aria-disabled="true" i]'))
            return false;
          const root: Node = current.getRootNode();
          current =
            current.assignedSlot ??
            current.parentElement ??
            (root instanceof ShadowRoot ? root.host : null);
        }
        return node.tabIndex >= 0;
      }
      return nodes.flatMap((node, index) => {
        if (!eligible(node)) return [];
        const label =
          node.getAttribute("aria-label") ||
          node.getAttribute("title") ||
          node.getAttribute("alt") ||
          node.textContent?.trim() ||
          String(index);
        const signature = [
          node.localName,
          ...["type", "role", "aria-haspopup", "aria-expanded"].map((name) =>
            node.getAttribute(name),
          ),
          label,
        ];
        return [{ index, signature: JSON.stringify(signature) }];
      });
    });
}

export interface PressTarget {
  position: number;
  signature: string;
}

// Vary the position across stories without using random state, worker order
// or a control's private label. Bound the rolling hash to one small integer.
function variantIndex(id: string, count: number) {
  let hash = 0;
  for (const char of id) hash = (hash * 33 + char.codePointAt(0)!) % 65521;
  return hash % count;
}

export function selectPresses(
  storyId: string,
  nodes: readonly { signature: string }[],
  options: { control?: number; seen?: Set<string>; variants?: boolean } = {},
): PressTarget[] {
  const { control, seen, variants } = options;
  const selected: PressTarget[] = [];
  const repeated: PressTarget[] = [];
  for (const [index, { signature }] of nodes.entries()) {
    const position = index + 1;
    if (control !== undefined && control !== position) continue;
    if (seen?.has(signature)) {
      if (variants) repeated.push({ position, signature });
      continue;
    }
    seen?.add(signature);
    selected.push({ position, signature });
  }
  if (repeated.length) selected.push(repeated[variantIndex(storyId, repeated.length)]!);
  return selected;
}

export function pressControl(page: Page, index: number, selector = controls) {
  return page.locator("body").locator(selector).nth(index);
}
