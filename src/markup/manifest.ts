import { isRecord, records } from "../json.ts";

/** The public subset used by the source and browser checks. */
export interface ElementContract {
  tag: string;
  attributes: string[];
  slots: string[];
  cssProperties: string[];
  events: string[];
  formOwner: boolean;
  inputs: ElementInput[];
  requiredChildren: string[];
  exclusiveAttributes: [AttributeCondition, AttributeCondition][];
}
export interface ElementInput {
  property: string;
  /** Absent for values which must be supplied as properties. */
  attribute?: string;
  type?: string;
  initial?: string;
  choices?: string[];
  boolean?: boolean;
}

export interface AttributeCondition {
  attribute: string;
  value?: string;
}

interface Field {
  name: string;
  kind?: string;
  privacy?: string;
  static?: boolean;
  readonly?: boolean;
  fieldName?: string;
  attribute?: string;
  default?: string;
  description?: string;
  type?: { text?: string };
  parsedType?: { text?: string };
}

// Only closed string unions are exhaustive. Do not turn string | "auto"
// or an unresolved type alias into a list of permitted values.
function stringChoices(type: string | undefined): string[] | undefined {
  if (!type) return;
  const choices = new Set<string>();
  for (const part of type.split("|").map((piece) => piece.trim())) {
    if (part === "undefined" || part === "null") continue;
    const literal = /^(["'])([^"'`\\]*)\1$/.exec(part);
    if (literal?.[2] === undefined) return;
    choices.add(literal[2]);
  }
  if (choices.size) return [...choices];
}

function inputsFor(chain: Declaration[]): ElementInput[] {
  const inputs = new Map<string, ElementInput>();
  for (const declaration of chain) {
    const publicFields = (declaration.members ?? []).filter(
      (field) =>
        field.kind === "field" &&
        !field.static &&
        !field.readonly &&
        (!field.privacy || field.privacy === "public") &&
        !field.name.startsWith("#"),
    );
    const insert = (field: Field, attr?: Field) => {
      const property = attr?.fieldName ?? field.name;
      if (inputs.has(property)) return;
      const type = attr?.type?.text ?? field.type?.text;
      const parsed = attr?.parsedType?.text ?? field.parsedType?.text;
      const choices = stringChoices(type) ?? stringChoices(parsed);
      const boolean =
        type?.split("|").every((s) => ["boolean", "undefined", "null"].includes(s.trim())) &&
        type.includes("boolean");
      const initial = attr?.default ?? field.default;
      inputs.set(property, {
        property,
        attribute: attr?.name ?? field.attribute,
        type,
        initial,
        choices,
        ...(boolean && { boolean: true }),
      });
    };
    for (const attr of declaration.attributes ?? []) {
      const member = publicFields.find((f) =>
        attr.fieldName ? attr.fieldName === f.name : f.attribute === attr.name,
      );
      insert(member ?? attr, attr);
    }
    for (const member of publicFields) insert(member);
  }
  return [...inputs.values()].sort((a, b) => a.property.localeCompare(b.property));
}

function conflictsFor(
  chain: Declaration[],
  attributes: string[],
): [AttributeCondition, AttributeCondition][] {
  const condition = (text: string) => {
    const match = /^([a-z][\w-]*)(?:=([\w-]+))?$/i.exec(text);
    if (!match?.[1] || !attributes.includes(match[1]))
      throw Error("Unknown attribute in an exclusive pair.");
    return { attribute: match[1], value: match[2] };
  };
  return chain
    .flatMap((d) => d.exclusiveAttributes ?? [])
    .map((pair) => [condition(pair.name), condition(pair.description ?? "")]);
}

interface Declaration {
  name?: string;
  tagName?: string;
  attributes?: Field[];
  slots?: Field[];
  cssProperties?: Field[];
  events?: Field[];
  members?: Field[];
  requiredChildren?: Field[];
  exclusiveAttributes?: Field[];
  superclass?: { name: string; package?: string; module?: string };
}
interface Manifest {
  package?: { name?: string };
  modules: { path?: string; declarations?: Declaration[] }[];
}
function optionalText(value: unknown) {
  return value === undefined || typeof value === "string";
}

function field(value: Record<string, unknown>) {
  return (
    typeof value.name === "string" &&
    [
      value.kind,
      value.fieldName,
      value.default,
      value.description,
      value.attribute,
      value.privacy,
    ].every(optionalText) &&
    [value.static, value.readonly].every(
      (flag) => flag === undefined || typeof flag === "boolean",
    ) &&
    [value.type, value.parsedType].every(
      (type) => type === undefined || (isRecord(type) && optionalText(type.text)),
    )
  );
}

function declaration(value: Record<string, unknown>) {
  const base = value.superclass;
  return (
    optionalText(value.name) &&
    optionalText(value.tagName) &&
    (base === undefined ||
      (isRecord(base) &&
        typeof base.name === "string" &&
        optionalText(base.module) &&
        optionalText(base.package))) &&
    [
      value.attributes,
      value.slots,
      value.cssProperties,
      value.events,
      value.members,
      value.requiredChildren,
      value.exclusiveAttributes,
    ].every((list) => list === undefined || (records(list) && list.every(field)))
  );
}

function isManifest(value: unknown): value is Manifest {
  return (
    isRecord(value) &&
    (value.package === undefined ||
      (isRecord(value.package) && optionalText(value.package.name))) &&
    records(value.modules) &&
    value.modules.every(
      (module) =>
        optionalText(module.path) &&
        (module.declarations === undefined ||
          (records(module.declarations) && module.declarations.every(declaration))),
    )
  );
}

interface Entry {
  file: number;
  pkg?: string;
  path?: string;
  declaration: Declaration;
}

/** Resolve named base classes in the supplied modules only. Never load the referenced packages. */
export function readManifests(documents: string[]): ElementContract[] {
  const entries: Entry[] = [];
  for (const [file, text] of documents.entries()) {
    const manifest: unknown = JSON.parse(text);
    if (!isManifest(manifest)) throw new Error("Invalid Custom Elements Manifest.");
    for (const mod of manifest.modules) {
      for (const declaration of mod.declarations ?? [])
        entries.push({ file, pkg: manifest.package?.name, path: mod.path, declaration });
    }
  }
  function ancestors(entry: Entry, seen = new Set<Entry>()): Declaration[] {
    if (seen.has(entry)) throw new Error("Cycle in custom element inheritance.");
    seen.add(entry);
    const { declaration } = entry;
    const base = declaration.superclass;
    if (!base?.name) return [declaration];
    const candidates = entries.filter((e) => {
      if (e.declaration.name !== base.name) return false;
      if (base.package)
        return e.pkg && (base.package === e.pkg || base.package.startsWith(e.pkg + "/"));
      return e.file === entry.file && (!base.module || e.path === base.module);
    });
    if (candidates.length > 1)
      throw new Error("Ambiguous custom element base class " + base.name + ".");
    const [parent] = candidates;
    return parent ? [declaration, ...ancestors(parent, seen)] : [declaration];
  }
  const contracts = new Map<string, ElementContract>();
  for (const entry of entries) {
    const tag = entry.declaration.tagName;
    if (!tag) continue;
    if (contracts.has(tag)) throw new Error("Duplicate declaration for " + tag + ".");
    const chain = ancestors(entry);
    const names = (key: "attributes" | "events" | "slots" | "cssProperties") =>
      [
        ...new Set(
          chain
            .flatMap((d) => d[key] ?? [])
            .map((field) => field.name)
            .filter(Boolean),
        ),
      ].sort();
    const form = chain.flatMap((d) => d.members ?? []).find((field) => field.name === "form");
    const attributes = names("attributes");
    contracts.set(tag, {
      tag,
      attributes,
      inputs: inputsFor(chain),
      requiredChildren: [
        ...new Set(chain.flatMap((d) => d.requiredChildren ?? []).map((entry) => entry.name)),
      ],
      exclusiveAttributes: conflictsFor(chain, attributes),
      slots: names("slots"),
      cssProperties: names("cssProperties"),
      events: names("events"),
      formOwner: form?.attribute === "form" && form.type?.text === "string",
    });
  }
  if (documents.length && !contracts.size)
    throw new Error("No custom elements in the supplied manifests.");
  return [...contracts.values()].sort((a, b) => a.tag.localeCompare(b.tag));
}
