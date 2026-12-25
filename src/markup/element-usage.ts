import type { DefaultTreeAdapterTypes } from "parse5";
import { dynamic, nearest, type Diagnostics } from "./diagnostics.ts";
import type { ElementContract } from "./manifest.ts";

const globals = new Set(
  "id class style slot role title lang dir hidden inert part exportparts tabindex contenteditable draggable accesskey autocapitalize autofocus translate spellcheck popover inputmode enterkeyhint nonce itemid itemprop itemref itemscope itemtype is".split(
    " ",
  ),
);
type Element = DefaultTreeAdapterTypes.Element;

export function checkComposition(
  element: Element,
  contract: ElementContract,
  { unknown, misuse }: Diagnostics,
) {
  const { attrs, sourceCodeLocation: location, childNodes } = element;
  const tag = contract.tag;
  const offset = location?.startOffset ?? 0;
  for (const child of contract.requiredChildren) {
    if (childNodes.some((n) => "tagName" in n && n.tagName === child)) continue;
    if (
      childNodes.some(
        (n) =>
          ("value" in n && dynamic.test(n.value)) ||
          ("tagName" in n && ["script", "template", "slot"].includes(n.tagName)),
      )
    ) {
      unknown("HTML01", "Verify the required children after the template renders.", offset);
      continue;
    }
    const correction = "<" + child + "></" + child + ">";
    misuse(
      "child",
      tag,
      child,
      offset,
      tag + " requires a direct " + child + " child. Add " + correction + " with its content.",
      correction,
    );
  }
  for (const pair of contract.exclusiveAttributes) {
    if (
      !pair.every(({ attribute, value }) =>
        attrs.some(
          (a) =>
            a.name === attribute &&
            !dynamic.test(a.value) &&
            (value === undefined || a.value === value),
        ),
      )
    )
      continue;
    const [first, second] = pair.map(
      (c) => c.attribute + (c.value === undefined ? "" : "=" + c.value),
    );
    const name = pair[1].attribute;
    const correction = "Remove " + name;
    misuse(
      "conflict",
      tag,
      name,
      location?.attrs?.[name]?.startOffset ?? offset,
      tag +
        " cannot use " +
        first +
        " together with " +
        second +
        ". " +
        correction +
        " or remove " +
        pair[0].attribute +
        ".",
      correction,
    );
  }
}

export function checkInput(
  contract: ElementContract,
  name: string,
  value: string,
  start: number,
  { misuse, problem }: Diagnostics,
) {
  const tag = contract.tag;
  const input = contract.inputs.find((i) => i.attribute === name);
  if (!input) {
    if (globals.has(name) || contract.attributes.includes(name)) return;
    const prop = contract.inputs.find((i) => !i.attribute && i.property.toLowerCase() === name);
    if (prop) {
      const correction = "element." + prop.property + " = value";
      misuse(
        "property",
        tag,
        name,
        start,
        tag +
          " requires the host to bind the " +
          prop.property +
          " property. Remove the string attribute and use " +
          correction +
          ".",
        correction,
      );
    } else problem("attribute", name, contract.attributes, start, tag);
    return;
  }
  if (input.boolean && /^(false|off|0|no)$/i.test(value.trim())) {
    const correction =
      input.initial === "true" ? "Set element." + input.property + " = false" : "Remove " + name;
    misuse(
      "boolean",
      tag,
      name,
      start,
      "The presence of " +
        name +
        " sets " +
        tag +
        "." +
        input.property +
        " to true, even with a false-like string. " +
        correction +
        " to turn it off.",
      correction,
    );
  }
  const choices = input.choices;
  if (choices && !choices.includes(value)) {
    const initial = choices.find(
      (s) => input.initial === '"' + s + '"' || input.initial === "'" + s + "'",
    );
    const correction = name + '="' + (nearest(value, choices) ?? initial ?? choices[0]) + '"';
    misuse(
      "choice",
      tag,
      name,
      start,
      tag +
        " accepts " +
        choices.map((s) => JSON.stringify(s)).join(", ") +
        " for " +
        name +
        ". Try " +
        correction +
        ".",
      correction,
      choices,
    );
  }
}
