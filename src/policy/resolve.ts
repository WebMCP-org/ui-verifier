import manifest from "../../package.json" with { type: "json" };

export const engineVersion = manifest.version;
const categories = [
  "Behavior",
  "Design system",
  "Accessibility",
  "Rendering",
  "Speed",
  "Data contracts",
] as const;
export type Category = (typeof categories)[number];
export type Severity = "off" | "warn" | "error";
export type Rule = {
  id: string;
  version: string;
  category: Category;
  claim: string;
  adapter: string;
  owner: "consumer" | "component" | "fixture";
  remedy: string;
  requires?: string[];
  budget?: "max" | "min";
};

type Settings = {
  severity?: Severity;
  limit?: number;
  /** Additional required story IDs. '*' means every story in this run. */
  targets?: string[];
  locked?: boolean;
};

export type Exception = {
  ruleId: string;
  scope: string;
  owner: string;
  reason: string;
  /** First day on which the exception is invalid, in UTC. */
  expires: string;
};

export type Preset = {
  name: string;
  version: string;
  extends?: Preset[];
  definitions?: Rule[];
  rules?: Record<string, Severity | Settings>;
  disabledAdapters?: string[];
  exceptions?: Exception[];
};

export interface EffectiveRule extends Settings {
  definition: Rule;
  severity: Severity;
  origins: Partial<Record<keyof Settings | "definition", string>>;
}

export interface Policy {
  engineVersion: string;
  layers: string[];
  rules: Record<string, EffectiveRule>;
  exceptions: Exception[];
}

const priority = { off: 0, warn: 1, error: 2 };

function requireSetting(test: unknown, message: string): asserts test {
  if (!test) throw new Error(message);
}

function checkStrength(id: string, next: EffectiveRule, floor: EffectiveRule) {
  const reason = `Cannot weaken locked ${id} from ${floor.origins.locked}.`;
  requireSetting(priority[next.severity] >= priority[floor.severity] && next.locked, reason);
  if (floor.limit !== undefined) {
    requireSetting(
      next.limit !== undefined &&
        (floor.definition.budget === "max" ? next.limit <= floor.limit : next.limit >= floor.limit),
      reason,
    );
  }
  for (const target of floor.targets ?? []) {
    requireSetting(next.targets?.includes("*") || next.targets?.includes(target), reason);
  }
}

function definitionKey(rule: Rule) {
  return JSON.stringify(Object.entries(rule).sort(([a], [b]) => a.localeCompare(b)));
}

function defineRule(rules: Policy["rules"], rule: Rule, origin: string) {
  requireSetting(
    rule.id?.trim() &&
      !Object.hasOwn(Object.prototype, rule.id) &&
      rule.version?.trim() &&
      rule.adapter?.trim() &&
      rule.claim?.trim() &&
      ["consumer", "component", "fixture"].includes(rule.owner) &&
      rule.remedy?.trim() &&
      categories.includes(rule.category) &&
      (rule.requires === undefined ||
        (Array.isArray(rule.requires) &&
          rule.requires.every((id) => typeof id === "string" && id.trim()))) &&
      (rule.budget === undefined || ["min", "max"].includes(rule.budget)),
    "Incomplete rule definition.",
  );
  const previous = rules[rule.id];
  if (previous) {
    requireSetting(
      definitionKey(previous.definition) === definitionKey(rule),
      `Incompatible definitions of ${rule.id}.`,
    );
    return;
  }
  rules[rule.id] = {
    definition: rule,
    severity: "warn",
    origins: { definition: origin, severity: origin },
  };
}

function configure(current: EffectiveRule, value: Severity | Settings, origin: string) {
  const { id } = current.definition;
  const settings = typeof value === "string" ? { severity: value } : value;
  requireSetting(
    settings && typeof settings === "object" && !Array.isArray(settings),
    `Invalid settings for ${id}.`,
  );
  const next = { ...current, ...settings, origins: { ...current.origins } };
  for (const key of Object.keys(settings)) {
    requireSetting(
      key === "severity" || key === "limit" || key === "targets" || key === "locked",
      `Unknown setting ${id}.${key}.`,
    );
    next.origins[key] = origin;
  }
  requireSetting(
    typeof next.severity === "string" && Object.hasOwn(priority, next.severity),
    `Invalid severity for ${id}.`,
  );
  if ("locked" in settings)
    requireSetting(typeof settings.locked === "boolean", `Invalid lock for ${id}.`);
  if ("limit" in settings)
    requireSetting(
      next.definition.budget &&
        typeof next.limit === "number" &&
        Number.isFinite(next.limit) &&
        next.limit >= 0,
      `Invalid budget for ${id}.`,
    );
  if ("targets" in settings)
    requireSetting(
      Array.isArray(next.targets) &&
        next.targets.length &&
        next.targets.every((t) => typeof t === "string" && t.length && t === t.trim()),
      `Empty or invalid targets for ${id}.`,
    );

  return next;
}

function addException({ rules, exceptions }: Policy, waiver: Exception, today: string) {
  requireSetting(
    rules[waiver.ruleId] &&
      waiver.owner?.trim() &&
      waiver.reason?.trim() &&
      waiver.scope?.trim() &&
      waiver.scope !== "*",
    "Exceptions need a known rule, owner, reason and exact scope.",
  );
  requireSetting(
    /^\d{4}-\d{2}-\d{2}$/.test(waiver.expires) &&
      Number.isFinite(Date.parse(waiver.expires)) &&
      new Date(waiver.expires).toISOString().startsWith(waiver.expires) &&
      today < waiver.expires,
    `Expired or invalid exception for ${waiver.ruleId}.`,
  );
  requireSetting(
    !exceptions.some((e) => e.ruleId === waiver.ruleId && e.scope === waiver.scope),
    `Duplicate exception for ${waiver.ruleId}.`,
  );
  exceptions.push({ ...waiver });
}

function checkDependencies(rules: Policy["rules"]) {
  const checking = new Set<string>();
  const validated = new Set<string>();
  function dependencies({ definition, severity }: EffectiveRule) {
    if (severity === "off" || validated.has(definition.id)) return;
    requireSetting(!checking.has(definition.id), `Cycle in rule dependencies at ${definition.id}.`);
    checking.add(definition.id);
    for (const id of definition.requires ?? []) {
      requireSetting(
        rules[id] && rules[id].severity !== "off",
        `Missing requirement ${id} for ${definition.id}.`,
      );
      dependencies(rules[id]);
    }
    checking.delete(definition.id);
    validated.add(definition.id);
  }
  for (const rule of Object.values(rules)) dependencies(rule);
}

function inheritance(preset: Preset) {
  const stack = new Set<Preset>();
  const seen = new Set<Preset>();
  function visit(layer: Preset) {
    requireSetting(!stack.has(layer), "Cycle in preset inheritance.");
    if (seen.has(layer)) return;
    stack.add(layer);
    for (const parent of layer.extends ?? []) visit(parent);
    stack.delete(layer);
    seen.add(layer);
  }
  visit(preset);
  return seen;
}

/** Apply parents before children. A shared ancestor contributes its rules
 * once, even if two independent presets inherit from it. */
export function resolvePolicy(
  preset: Preset,
  today = new Date().toISOString().slice(0, 10),
): Policy {
  const policy: Policy = { engineVersion, layers: [], rules: Object.create(null), exceptions: [] };
  const { rules } = policy;
  const floors = new Map<string, EffectiveRule>();
  const disabled = new Map<string, string>();

  for (const layer of inheritance(preset)) {
    requireSetting(layer.name?.trim() && layer.version?.trim(), "Presets need a name and version.");
    const origin = `${layer.name}@${layer.version}`;
    policy.layers.push(origin);
    for (const rule of layer.definitions ?? []) defineRule(rules, rule, origin);
    for (const adapter of layer.disabledAdapters ?? []) disabled.set(adapter, origin);
    for (const [id, value] of Object.entries(layer.rules ?? {})) {
      const current = rules[id];
      requireSetting(current, `Unknown rule ${id} in ${origin}.`);
      const next = configure(current, value, origin);
      const floor = floors.get(id);
      if (floor) checkStrength(id, next, floor);
      if (typeof value !== "string" && value.locked) {
        requireSetting(next.severity !== "off", `Cannot lock disabled rule ${id}.`);
        floors.set(id, next);
      }
      rules[id] = next;
    }
    for (const waiver of layer.exceptions ?? []) addException(policy, waiver, today);
  }

  for (const [id, rule] of Object.entries(rules)) {
    const origin = disabled.get(rule.definition.adapter);
    if (origin) {
      requireSetting(!floors.has(id), `Cannot disable adapter for locked ${id}.`);
      rule.severity = "off";
      rule.origins.severity = origin;
    }
  }
  checkDependencies(rules);
  return policy;
}
