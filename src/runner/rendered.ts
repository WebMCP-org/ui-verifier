/** Review candidates from one painted story, including open shadow roots.
 * The function is self-contained so Playwright can serialize it into a preview.
 * Results describe geometry and class names. They do not establish a defect. */
export interface RenderedOptions {
  /** BEM blocks that accept other components' children. */
  slots?: readonly string[];
  ignoreClasses?: readonly string[];
  ignoreIds?: readonly string[];
  /** Pairs of outer and inner data-slot values, written as "outer>inner". */
  parts?: readonly string[];
  /** Minimum parent width and maximum row height in CSS pixels. */
  row?: { minWidth: number; maxHeight: number };
  inspect?: "anatomy" | "surfaces";
}

export interface Part {
  host: string;
  part: string;
  tag: string;
}
export interface Row {
  label: string;
  height: number;
  padInline: string;
}
export interface Boundary {
  classification: "component-anatomy" | "review";
  kind: "dead-space" | "double-boundary";
  outer: string;
  inner: string;
  outerEffects: string[];
  innerEffects: string[];
  emptySpacing: number;
}
export interface RenderedReview {
  foreign: Part[];
  rows: Row[];
  boundaries: Boundary[];
  roots: number;
  unreadableStylesheets: number;
}

export function scanRendered({
  slots = [],
  ignoreClasses = [],
  ignoreIds = [],
  parts = [],
  row = { minWidth: 120, maxHeight: 64 },
  inspect,
}: RenderedOptions = {}): RenderedReview {
  const foreign: Part[] = [];
  const rows: Row[] = [];
  const boundaries: Boundary[] = [];
  const allowed = new Set(slots);
  const known = new Set(parts);
  let unreadableStylesheets = 0;
  const roots: (Document | ShadowRoot)[] = [document];
  for (const tree of roots) {
    const root = tree instanceof Document ? tree.body : tree;
    const elements = root.querySelectorAll("*");
    for (const element of elements) {
      if (element.shadowRoot) roots.push(element.shadowRoot);
    }
    if (inspect !== "surfaces") anatomy(tree, root, elements);
    if (inspect !== "anatomy") surfaces(root, elements);
  }
  return { foreign, rows, boundaries, roots: roots.length, unreadableStylesheets };

  function anatomy(
    tree: Document | ShadowRoot,
    root: HTMLElement | ShadowRoot,
    elements: NodeListOf<Element>,
  ) {
    const blockOf = (className: string) => className.replace(/(?:__|--).*$/, "");
    const own = (element: Element) =>
      [...element.classList].filter(
        (name) => /^[a-z]/.test(name) && !ignoreClasses.some((prefix) => name.startsWith(prefix)),
      );

    const blocks = new Set<string>();
    function collect(list: CSSRuleList) {
      for (const rule of list) {
        if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) collect(rule.cssRules);
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const match of rule.selectorText.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
          blocks.add(blockOf(match[0].slice(1)));
        }
      }
    }
    for (const sheet of [...tree.styleSheets, ...tree.adoptedStyleSheets]) {
      try {
        collect(sheet.cssRules);
      } catch {
        unreadableStylesheets++;
      }
    }
    const isRoot = (name: string) => !name.includes("__") && blocks.has(name);
    /* An element often carries a base class and the component built on it —
     `toolbar app-top-bar`. Name the specific one: "toolbar hosts 7 parts" says
     nothing about which component to go fix. */
    const rootOf = (element: Element) =>
      own(element)
        .filter(isRoot)
        .sort((a, b) => b.length - a.length)[0];

    for (const element of elements) {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (style.display === "none" || rect.width < 1 || rect.height < 1) continue;

      const classes = own(element);
      const parts = classes.filter((name) => name.includes("__"));

      /* Every component root above this element, nearest first. */
      const chain: string[] = [];
      for (let node = element.parentElement; node && node !== root; node = node.parentElement) {
        const bare = rootOf(node);
        if (bare) chain.push(blockOf(bare));
      }
      const host = chain[0];
      if (host && !allowed.has(host)) {
        for (const part of parts) {
          /* The part's own component sits further up the tree than the component
           it landed in: something reached down through a child to plant it. */
          if (blockOf(part) !== host && chain.indexOf(blockOf(part)) > 0) {
            foreign.push({ host, part, tag: element.tagName.toLowerCase() });
          }
        }
      }

      /* Chrome rows: short, full-width, horizontally packed strips — bars,
       headers, footers, docks. These are what has to share a rhythm. */
      const label = classes[0];
      if (!label) continue;
      const parent = element.parentElement?.getBoundingClientRect();
      const fullWidth = parent && rect.width >= parent.width - 2 && parent.width > row.minWidth;
      if (
        fullWidth &&
        rect.height > 0 &&
        rect.height <= row.maxHeight &&
        element.children.length > 0
      ) {
        rows.push({
          label,
          height: Math.round(rect.height),
          padInline: `${Math.round(Number.parseFloat(style.paddingInlineStart))}/${Math.round(
            Number.parseFloat(style.paddingInlineEnd),
          )}`,
        });
      }
    }
  }
  function surfaces(root: HTMLElement | ShadowRoot, elements: NodeListOf<Element>) {
    function visible(element: Element) {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) > 0 &&
        rect.width > 1 &&
        rect.height > 1
      );
    }

    function opaque(value: string) {
      return (
        value !== "transparent" &&
        !/^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(value) &&
        !/^rgba?\([^)]*\/\s*0(?:\.0+)?\)$/.test(value)
      );
    }

    function effects(element: Element) {
      const style = getComputedStyle(element);
      const result: string[] = [];
      const sides = ["Top", "Right", "Bottom", "Left"] as const;
      const borderedSides = sides.filter(
        (side) =>
          Number.parseFloat(style[`border${side}Width`]) > 0 &&
          !["none", "hidden"].includes(style[`border${side}Style`]) &&
          opaque(style[`border${side}Color`]),
      );
      if (borderedSides.length >= 3) {
        result.push("border");
      }
      if (
        Number.parseFloat(style.outlineWidth) > 0 &&
        !["none", "hidden"].includes(style.outlineStyle) &&
        opaque(style.outlineColor)
      ) {
        result.push("outline");
      }
      if (style.boxShadow !== "none") result.push("shadow");
      if (style.filter.includes("drop-shadow")) result.push("drop-shadow");
      if (style.backdropFilter && style.backdropFilter !== "none") result.push("backdrop-filter");

      const rounded = [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ].some((value) => Number.parseFloat(value) > 0);
      if (
        rounded &&
        (opaque(style.backgroundColor) || style.backgroundImage !== "none") &&
        !result.includes("border") &&
        !result.includes("shadow")
      ) {
        result.push("rounded-fill");
      }
      return result;
    }

    function spacing(element: Element, includeMargin = false) {
      const style = getComputedStyle(element);
      const maximum = (values: string[]) =>
        Math.max(0, ...values.map((value) => Number.parseFloat(value) || 0));
      const padding = maximum([
        style.paddingTop,
        style.paddingRight,
        style.paddingBottom,
        style.paddingLeft,
      ]);
      if (!includeMargin) return padding;
      return (
        padding +
        maximum([style.marginTop, style.marginRight, style.marginBottom, style.marginLeft])
      );
    }

    function onlyVisibleElementChild(element: Element) {
      const hasText = [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      if (hasText) return null;
      const children = [...element.children].filter(visible);
      return children.length === 1 ? children[0] : null;
    }

    function name(element: Element): string {
      const tag = element.tagName.toLowerCase();
      const slot = element.getAttribute("data-slot");
      if (slot) return `${tag}[data-slot="${slot}"]`;
      if (element.id && !ignoreIds.some((prefix) => element.id.startsWith(prefix)))
        return `${tag}#${element.id}`;
      const classes = [...element.classList].slice(0, 3);
      if (classes.length) return `${tag}.${classes.join(".")}`;
      const role = element.getAttribute("role");
      if (role) return `${tag}[role="${role}"]`;
      const parent = element.parentElement;
      if (parent && parent !== root) return `${name(parent)} > ${tag}`;
      return tag;
    }

    function classification(outer: Element, inner: Element) {
      const outerSlot = outer.getAttribute("data-slot");
      const innerPart = inner.getAttribute("data-slot") ?? inner.tagName.toLowerCase();
      return known.has(`${outerSlot}>${innerPart}`) ? "component-anatomy" : "review";
    }

    for (const outer of elements) {
      if (!visible(outer)) continue;
      const outerEffects = effects(outer);
      if (outerEffects.length === 0) continue;

      let branch = outer;
      let emptySpacing = spacing(outer);
      for (let depth = 0; depth < 5; depth += 1) {
        const child = onlyVisibleElementChild(branch);
        if (!child) break;
        const childEffects = effects(child);
        if (childEffects.length > 0) {
          const outerRect = outer.getBoundingClientRect();
          const innerRect = child.getBoundingClientRect();
          const contained =
            innerRect.top >= outerRect.top - 1 &&
            innerRect.left >= outerRect.left - 1 &&
            innerRect.bottom <= outerRect.bottom + 1 &&
            innerRect.right <= outerRect.right + 1;
          if (contained) {
            emptySpacing += spacing(child, true) - spacing(child);
            const structuralEffect = [...outerEffects, ...childEffects].some(
              (effect) => effect !== "rounded-fill",
            );
            if (emptySpacing >= 1 || structuralEffect) {
              boundaries.push({
                classification: classification(outer, child),
                kind: emptySpacing >= 1 ? "dead-space" : "double-boundary",
                outer: name(outer),
                inner: name(child),
                outerEffects,
                innerEffects: childEffects,
                emptySpacing: Math.round(emptySpacing),
              });
            }
          }
          break;
        }
        emptySpacing += spacing(child, true);
        branch = child;
      }
    }
  }
}
