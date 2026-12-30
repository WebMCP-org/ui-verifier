# Check a UI contract with Lean

Use this Node-only check when a wrong verdict would matter. The package includes [the model definitions and proofs](../proofs/Verifier.lean). Lean runs only when you call a proof function. Ordinary checks and Storybook need no proof toolchain.

## Try a source contract

Put [Lean 4.37.1](https://github.com/leanprover/lean4/releases/tag/v4.37.1) on your path. The verifier reads [the pinned version](../proofs/lean-toolchain). Save this example as `check.mjs` and run `node check.mjs` in your project.

```js
import { writeFileSync } from "node:fs";
import { proveJsxComposition } from "@mcp-b/ui-verifier/lean/composition";

const source = "const Form = () => <Shell bar={{actions: ready && <Save/>}}/>";
const { proof, evidence } = proveJsxComposition(source, "Form.tsx", {
  id: "order-form",
  version: "1",
  component: "Form",
  parts: [
    { part: "Shell" },
    { part: "Save", owner: "Shell", slot: "bar.actions", when: { ready: true } },
  ],
});
writeFileSync("Form.lean", proof);
writeFileSync("Form.json", JSON.stringify(evidence, null, 2));
if (evidence.input.finding.outcome !== "pass") process.exitCode = 1;
```

Run `lean -DwarningAsError=true Form.lean` to [check the proof independently](https://lean-lang.org/doc/reference/latest/ValidatingProofs/). Change the source key to `footer` and rerun the script. The command now exits 1. Lean verifies a counterexample with `ready = true` and the finding identifies the misplaced part.

## Can one screen satisfy two states?

A story can match its own requirements while the wrong screen would match too.
Declare the meanings independently of the rules. Two viewport variants can
share a meaning. Use the same named parts, selectors and scope throughout.

```js
import { verifyCompositionStates } from "@mcp-b/ui-verifier/composition";
import { proveCompositionStates } from "@mcp-b/ui-verifier/lean/composition";

const contract = {
  id: "order-form",
  version: "1",
  parts: [{ part: "Form" }, { part: "Save", owner: "Form", when: { ready: true } }],
};
const states = [
  { id: "loading", meaning: "wait", facts: { ready: false } },
  { id: "ready", meaning: "edit", facts: { ready: true } },
  { id: "wide", meaning: "edit", facts: { ready: true } },
];

const check = verifyCompositionStates("orders", contract, states);
console.log(check.coverage); // 3 states, 2 meanings, 2 unordered pairs, no collisions
const { evidence } = proveCompositionStates("orders", contract, states);
if (evidence.input.finding.outcome !== "pass") process.exitCode = 1;
```

Remove the Save rule and both pairs collide. The finding identifies two
stories and a shared arrangement. The TypeScript check needs no browser or
Lean installation. The proof covers the listed fact assignments. Continue
checking the actual rendered states and actions separately. A different
destination behind the same link requires an interaction check.

In the [Orders example](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/prove.mjs), `pnpm run prove` writes `proofs/summary.lean` and its JSON evidence. The rules require a loading invoice while pending and a total once ready. Lean checks that those two sets of named placements cannot both describe one tree. [Return Visit](screens.md#check-composition-during-an-interaction) checks the browser at each boundary. Its separate reply check determines whether the amount came from the right request.

## What Lean checks

| Import under `@mcp-b/ui-verifier`                                         | Claim                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/lean/composition` · `proveJsxComposition(source, subject, contract)`    | For every assignment of the named predicates, each required part has a unique occurrence, its immediate owner and ordered slot segments match and its ownership chain reaches a root. Every projected occurrence is required. The contract selects the names and can close specific child lists.                                                        |
| `/lean/composition` · `proveCompositionStates(subject, contract, states)` | Each listed state admits a match. No one projection of named parts can satisfy two different declared meanings.                                                                                                                                                                                                                                         |
| `/lean/memo` · `proveMemo(source, subject, scope)`                        | Every strict-equality pattern permitting reuse leaves the selected bindings unchanged. Choose `direct-bindings` (default) or `destructured-inputs`. This models a fragment of [React's comparator contract](https://react.dev/reference/react/memo#specifying-a-custom-comparison-function). A comparator that always returns false is safe by vacuity. |
| `/lean/quantity` · `proveQuantityModel(step, subject)`                    | For a pure deterministic step function on the [0–2 quantity model](contracts.md), sample each of 30 edges once. From the enabled zero state, every finite trace follows the declared effects and preserves displayed and stored equality. A failure replays the actual trace, including reset while disabled.                                           |

The TypeScript checks and Lean use the same parsed inputs. Lean independently checks the claim or its negation. A proof of failure is useful evidence. Always inspect `evidence.input.finding.outcome` before accepting a change. Unsupported syntax, incomplete coverage, invalid data, a missing or mismatched compiler, a 60-second timeout or a rejected proof throw. Larger formulas can exhaust Lean's resources even within a TypeScript case budget.

## When an action happens too early

Suppose the user waits for a result, then chooses B. The final callback log is `[B]` whether the app opened B on arrival or waited for the user. Rule ST08 checks the log after each step. It expects `[]` after the reply and `[B]` after the choice. It also checks which record was visible at the time of the choice.

The [action-history model](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/ActionHistory.lean) proves that its checker accepts exactly when every prefix satisfies those conditions. The [packed consumer check](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/check-action-history.mjs) compares the installed TypeScript implementation with Lean for all 42,875 three-step histories in a small model. Each step can be idle or select one of two records, show either record during a selection and emit up to two callbacks. This comparison assumes complete observations. The browser adapter still has to capture the right events and choose when to sample them.

## What stays trusted

The parser, projection, encoders, supplied model, reviewed contract and toolchain remain trusted. Predicates and prop changes are independent. Some patterns may never occur in the parent. A model can diverge from the running app. Keep the [browser checks](browser.md) for actual focus, layout and form behavior. Coverage counts and shortest-witness selection come from TypeScript.

Each standalone file contains the generic lemmas, a numeric or constructor encoding of this instance and the theorem `verdict`. Only trusted templates and finite values enter Lean. The runner checks the compiler exit status, treats warnings as errors and accepts only the [standard axioms](https://lean-lang.org/doc/reference/latest/Axioms/) `propext`, `Classical.choice` and `Quot.sound`. The JSON contains the verifier and Lean versions, actual axioms, input and SHA-256 digests of `JSON.stringify(input)` and the proof text. Recreate the evidence from the reviewed source to check freshness. Treat the JSON as project data and replay only trusted Lean code.

For GitHub Actions on Linux x86-64, run `bash node_modules/@mcp-b/ui-verifier/proofs/setup-linux.sh` in a separate step before your script. It checks the upstream archive digest and adds Lean to the job path. The [Orders example](https://github.com/WebMCP-org/ui-verifier/tree/main/tests/consumer/orders) includes a runnable proof command.

## Check independent assignments

A link can look right while pointing at a different record. To check the verifier, hold every other slot fixed, substitute every allowed choice at each slot and record that slot's verdict. Read the actual choice back from the browser. Keep the required slots and allowed choices separate from the measurements.

```ts
import { proveAssignments } from "@mcp-b/ui-verifier/lean/assignments";

const result = proveAssignments(
  "toolbar",
  {
    choices: ["current", "previous"],
    slots: [
      { id: "save", expected: "current" },
      { id: "undo", expected: "previous" },
    ],
  },
  [
    { slot: "save", choice: "current", outcome: "pass" },
    { slot: "save", choice: "previous", outcome: "fail" },
    { slot: "undo", choice: "current", outcome: "fail" },
    { slot: "undo", choice: "previous", outcome: "pass" },
  ],
);
```

Lean checks the complete Boolean table. A positive certificate proves that the intended assignment passes, all other assignments fail and omitting any one slot admits a wrong assignment. A negative certificate identifies a specific slot and choice that refute the claim. Missing, duplicate, unrelated or inconclusive trials cannot certify the table. Check `result.evidence.input.finding.outcome` since a successfully checked proof can establish a failure.

The theorem assumes the screen accepts exactly when all independent slot checks accept. It does not establish the independence of browser code. Swap several destinations together as a separate challenge. If the behavior depends on another slot, capture the joint state or use a different model. Keep the raw trials, the ordered plan and `result.proof` together.

## Which reply can update the screen?

An order number can repeat on a return visit. To check whether a late invoice could replace the current one, import the same pure decision function used when the screen receives a reply. Pass distinct synthetic request keys for the visits you care about.

```js
import { proveDetailGate } from "@mcp-b/ui-verifier/lean/details";
import { isCurrent } from "./invoice.ts";
import { visits } from "./revisit.ts";

const { proof, evidence } = proveDetailGate("invoice.ts#isCurrent", visits, isCurrent);
console.log(evidence.input.finding);
```

In the [Orders example](screens.md#catch-a-late-reply), `pnpm run prove` checks this decision and one that compares only order numbers. Inspect `proofs/invoice.json` and `proofs/recordOnly.json`. Check the latter independently with `lean -DwarningAsError=true proofs/recordOnly.lean`. Its counterexample opens the same record twice and delivers the earlier reply.

For _n_ visits, the adapter calls the function _n²_ times with frozen copies of `{ record, request }`. Only the resulting Boolean table and numeric indices enter the [Lean model](../proofs/Details.lean). Selection clears the old detail, delivery updates it if accepted and cancellation leaves it alone. Lean checks whether, after every finite sequence of these events over those keys, the display has the current reply exactly when that reply arrived since selection.

This guarantee depends on fresh request keys and a deterministic decision based only on the two inputs. Browser evidence still matters. Check that the real screen creates those keys, applies the decision, clears earlier content and renders each response correctly.

## Check a captured study

See [diagnosis and repeatable differences](studies.md#what-lean-establishes) for the two optional Storybook studies.
