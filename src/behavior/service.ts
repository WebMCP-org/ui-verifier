import { Ajv, type AnySchema, type ValidateFunction } from "ajv";
import type { Finding } from "../policy/report.ts";

/** Trusted, independent draft-07 schemas. The response domain is a closed union of literal tags. */
export interface ServiceContract {
  id: string;
  version: string;
  request: AnySchema;
  response: AnySchema;
  discriminator: string;
}

export interface ServiceCase {
  id: string;
  transport: "callback" | "http";
  request: unknown;
  response: unknown;
}

export interface ServiceFixtures {
  mapping: Record<string, string>;
  fallbacks?: { variants: string[]; owner: string; reason: string; state: string }[];
  cases: ServiceCase[];
}

export async function captureCallback(
  id: string,
  response: unknown,
  exercise: (spy: (request: unknown) => void) => void | Promise<void>,
): Promise<ServiceCase> {
  const requests: unknown[] = [];
  await exercise((request) => {
    requests.push(structuredClone(request));
  });
  if (requests.length !== 1) throw new Error("The fixture must call the spy exactly once.");
  return { id, transport: "callback", request: requests[0], response };
}

/** The callback receives a local transport. No fetch is performed. */
export async function captureHttp(
  id: string,
  response: Response,
  exercise: (send: (request: Request) => Promise<Response>) => Promise<void>,
): Promise<ServiceCase> {
  const requests: Request[] = [];
  const mock: unknown = await response.clone().json();
  await exercise(async (request) => {
    requests.push(request.clone());
    return response.clone();
  });
  const [request] = requests;
  if (!request || requests.length !== 1)
    throw new Error("The fixture must call the transport exactly once.");
  return { id, transport: "http", request: await request.json(), response: mock };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function tags(schema: unknown, key: string) {
  if (
    !record(schema) ||
    !Array.isArray(schema.oneOf) ||
    !schema.oneOf.length ||
    !Object.keys(schema).every((k) =>
      ["oneOf", "$schema", "$id", "title", "description", "definitions"].includes(k),
    )
  )
    return;
  const names = new Set<string>();
  for (const variant of schema.oneOf) {
    if (
      !record(variant) ||
      variant.type !== "object" ||
      !Array.isArray(variant.required) ||
      !variant.required.includes(key) ||
      !record(variant.properties)
    )
      return;
    const field = variant.properties[key];
    if (!record(field) || !text(field.const) || names.has(field.const)) return;
    names.add(field.const);
  }
  return names;
}

function branches(
  contract: ServiceContract,
  fixtures: ServiceFixtures,
  validate: ValidateFunction,
): Finding[] {
  const tag = contract.discriminator;
  const names = tags(contract.response, tag);
  const base = {
    ruleId: "API02",
    subject: contract.id,
    method: "source",
    scope: "Declared response variants and UI state mapping",
    assumptions: [
      "Each required discriminator constant names an intended service variant. UI behavior is observed separately.",
    ],
  } as const;
  if (!names)
    return [
      {
        ...base,
        outcome: "unknown",
        summary: "Response coverage cannot be enumerated.",
        reason: "Use a closed oneOf with a distinct required string constant in each branch.",
      },
    ];
  const mapped = new Set<string>();
  const add = (name: string, state: string) => {
    if (!names.has(name) || mapped.has(name) || !text(state))
      throw new Error("Unknown or duplicate response mapping, or missing UI state.");
    mapped.add(name);
  };
  for (const [name, state] of Object.entries(fixtures.mapping)) add(name, state);
  for (const fallback of fixtures.fallbacks ?? []) {
    if (
      !text(fallback.owner) ||
      !text(fallback.reason) ||
      !Array.isArray(fallback.variants) ||
      !fallback.variants.length
    )
      throw new Error("Fallback needs an owner, reason and named variants.");
    for (const name of fallback.variants) add(name, fallback.state);
  }
  const coverage = { variants: names.size, mapped: mapped.size };
  const gaps = [...names].filter((name) => !mapped.has(name));
  if (!gaps.length)
    return [
      {
        ...base,
        outcome: "pass",
        coverage,
        summary: "All declared variants map to a UI state.",
        witness: { mapping: fixtures.mapping, fallbacks: fixtures.fallbacks ?? [] },
      },
    ];
  return gaps.map((name) => {
    // Never reflect observed data into a fixture. Only propose a tagged value the independent schema accepts.
    const response = { [tag]: name };
    const valid = validate(response);
    return {
      ...base,
      outcome: "fail",
      coverage,
      summary: "Missing UI state for " + name + ".",
      expected: "An explicit state or an approved fallback",
      observed: "Unmapped response variant",
      witness: {
        variant: name,
        ...(valid ? { candidate: { args: { response } } } : { needsFields: true }),
      },
      steps: [
        valid
          ? "Create a story with the candidate args."
          : "Supply a schema-valid example of this variant.",
        "Choose an intentional state with the product owner.",
      ],
    };
  });
}

export function checkService(contract: ServiceContract, fixtures: ServiceFixtures): Finding[] {
  if (
    !text(contract.id) ||
    !text(contract.version) ||
    !text(contract.discriminator) ||
    !record(fixtures.mapping) ||
    !Array.isArray(fixtures.cases)
  )
    throw new Error("Missing service identity, discriminator, mapping or cases.");
  const validator = new Ajv({ strict: true, ownProperties: true });
  const checkRequest = validator.compile(contract.request);
  const checkResponse = validator.compile(contract.response);
  const evidence = branches(contract, fixtures, checkResponse);
  const ids = new Set<string>();
  for (const item of fixtures.cases) {
    if (!text(item.id) || ids.has(item.id) || !["callback", "http"].includes(item.transport))
      throw new Error("Each case needs a distinct ID and a supported transport.");
    ids.add(item.id);
  }
  for (const [ruleId, direction, validate] of [
    ["request", "request", checkRequest],
    ["API03", "response", checkResponse],
  ] as const) {
    if (!ids.size)
      evidence.push({
        ruleId,
        subject: contract.id,
        method: "source",
        scope: direction,
        outcome: "unknown",
        summary: "No " + direction + " observations.",
        reason: "Add a callback or local transport fixture.",
      });
    for (const item of fixtures.cases) {
      const valid = validate(item[direction]);
      const wrong = validate.errors?.map((e) => ({ path: e.schemaPath, keyword: e.keyword }));
      evidence.push({
        subject: item.id,
        ruleId,
        method: "source",
        scope: item.transport + " " + direction + " body against draft-07",
        outcome: valid ? "pass" : "fail",
        coverage: { cases: 1 },
        summary: valid
          ? "The " + direction + " conforms to the schema."
          : "Invalid " + direction + " fixture.",
        ...(!valid && {
          expected: "Valid " + direction + " body",
          observed: "Schema validation failed.",
          witness: { errors: wrong },
        }),
      });
    }
  }
  return evidence.map((row) => ({
    ...row,
    contract: { id: contract.id, version: contract.version },
  }));
}
