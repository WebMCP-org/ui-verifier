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

## What Lean checks

| Import under `@mcp-b/ui-verifier`                                      | Claim                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/lean/composition` · `proveJsxComposition(source, subject, contract)` | For every assignment of the named predicates, each required part has a unique occurrence, its immediate owner and ordered slot segments match and its ownership chain reaches a root. Every projected occurrence is required. The contract selects the names and can close specific child lists.                                                        |
| `/lean/memo` · `proveMemo(source, subject, scope)`                     | Every strict-equality pattern permitting reuse leaves the selected bindings unchanged. Choose `direct-bindings` (default) or `destructured-inputs`. This models a fragment of [React's comparator contract](https://react.dev/reference/react/memo#specifying-a-custom-comparison-function). A comparator that always returns false is safe by vacuity. |
| `/lean/quantity` · `proveQuantityModel(step, subject)`                 | For a pure deterministic step function on the [0–2 quantity model](contracts.md), sample each of 30 edges once. From the enabled zero state, every finite trace follows the declared effects and preserves displayed and stored equality. A failure replays the actual trace, including reset while disabled.                                           |

The TypeScript checks and Lean use the same parsed inputs. Lean independently checks the claim or its negation. A proof of failure is useful evidence. Always inspect `evidence.input.finding.outcome` before accepting a change. Unsupported syntax, incomplete coverage, invalid data, a missing or mismatched compiler, a 60-second timeout or a rejected proof throw. Larger formulas can exhaust Lean's resources even within a TypeScript case budget.

## What stays trusted

The parser, projection, encoders, supplied model, reviewed contract and toolchain remain trusted. Predicates and prop changes are independent. Some patterns may never occur in the parent. A model can diverge from the running app. Keep the [browser checks](browser.md) for actual focus, layout and form behavior. Coverage counts and shortest-witness selection come from TypeScript.

Each standalone file contains the generic lemmas, a numeric or constructor encoding of this instance and the theorem `verdict`. Only trusted templates and finite values enter Lean. The runner checks the compiler exit status, treats warnings as errors and accepts only the [standard axioms](https://lean-lang.org/doc/reference/latest/Axioms/) `propext`, `Classical.choice` and `Quot.sound`. The JSON contains the verifier and Lean versions, actual axioms, input and SHA-256 digests of `JSON.stringify(input)` and the proof text. Recreate the evidence from the reviewed source to check freshness. Treat the JSON as project data and replay only trusted Lean code.

For GitHub Actions on Linux x86-64, run `bash node_modules/@mcp-b/ui-verifier/proofs/setup-linux.sh` in a separate step before your script. It checks the upstream archive digest and adds Lean to the job path. The [Orders example](https://github.com/WebMCP-org/ui-verifier/tree/main/tests/consumer/orders) includes a runnable proof command.
