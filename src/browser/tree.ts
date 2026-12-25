export type Tree = Document | ShadowRoot;

/** The flattened parent chain follows slotted content into the component,
 * then back out through its host. ID resolution still uses the original tree. */
export function* composedAncestors(element: Element): Generator<Element> {
  for (let current: Element | null = element; current;) {
    yield current;
    const parent: Element | null = current.assignedSlot ?? current.parentElement;
    current = parent ?? containingShadow(current)?.host ?? null;
  }
}

function containingShadow(element: Element) {
  const view = element.ownerDocument.defaultView;
  const root = element.getRootNode();
  return view && root instanceof view.ShadowRoot ? root : undefined;
}

export const hiddenSelector = '[aria-hidden="true" i], [inert], [hidden]';

export function hiddenAncestor(element: Element) {
  for (const ancestor of composedAncestors(element))
    if (ancestor.matches(hiddenSelector)) return ancestor;
}

/** Structural selectors only. A report must not copy page text, values, or arbitrary IDs. */
export function locationOf(element: Element): string {
  const body = element.ownerDocument.body;
  if (element === body) return "body";
  const path: string[] = [];
  for (let item: Element | null = element; item && item !== body;) {
    const parent: Element | null = item.parentElement;
    const root: ShadowRoot | undefined = parent ? undefined : containingShadow(item);
    const siblings = parent?.children ?? root?.children;
    let selector = item.localName;
    if (siblings && siblings.length > 1)
      selector += `:nth-child(${Array.prototype.indexOf.call(siblings, item) + 1})`;
    path.unshift(selector);
    if (root) {
      path.unshift("::shadow");
      item = root.host;
    } else item = parent;
  }
  return path.join(" > ");
}

export function* trees(root: Tree): Generator<Tree> {
  yield root;
  for (const element of root.querySelectorAll("*")) {
    if (element.shadowRoot) yield* trees(element.shadowRoot);
  }
}
