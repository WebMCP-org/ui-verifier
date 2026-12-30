# Evidence and limits

[UI Verifier](../README.md)

## What a result means

| Observation                             | How to opt in                                         | Limit of the evidence                                                                                                                                                         |
| --------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RC01 reuse                              | `memo.file` or `check`                                | Exhaustive changed/unchanged patterns for supported strict equality comparators. Parent reachability and general behavior are outside this fragment.                          |
| ST08 wrong target                       | `action` or `screen` · `action`                       | A selected pair and its ordered effects. The trace API also supports blocked actions and repeated intent.                                                                     |
| AS02 independent progress               | [`screen` · `progress`](screens.md)                   | Compare operation starts with usability while one required reply is held and after release. The story supplies both checkpoints.                                              |
| AS03 selected detail                    | [`screen` · `details`](screens.md#catch-a-late-reply) | Match each fresh selection and its rendered value to the current request. A [Lean check](proofs.md#which-reply-can-update-the-screen) covers the captured decision table.     |
| ST09 active edit                        | [`screen` · `editor`](screens.md)                     | Compare node identity, focus, plain text and selection before and after a confirmed change. Intermediate focus changes may escape observation.                                |
| AS01 stale replies                      | `search`                                              | Overlap two controlled requests. Deliver B then A. B must stay visible. ArrowDown and Enter must commit B once.                                                               |
| FC01–03 and WR02                        | `quantity` and optionally `model`                     | The named single-entry quantity fixture. The finite graph and browser are separate observations.                                                                              |
| EV02, EV04, FC01                        | `commits`                                             | One named edit per field during play. Counts, channel order and synchronous form entries are checked separately.                                                              |
| registration, CE01, FC04, SH01 and EV01 | `manifests` and optionally `shadow`                   | Defined hosts, observed attributes, actual form association, named slots and a configured event. An unobserved conditional slot needs a variant-specific promise.             |
| Layout and accessibility                | Automatic in Storybook                                | One viewport, document overflow, visible space for configured kinds of content, reference targets, focused element and selected axe rules. Open shadow roots are inspectable. |
| Requests, API02 and API03               | `service` or `contract`                               | Declared schemas, mock data and variant mappings. The deployed service is outside this evidence.                                                                              |
| HTML01, CS01 and Oxlint                 | `html`                                                | Literal markup, declared elements, token references and imported diagnostics.                                                                                                 |
| Public TypeScript examples              | `checkExamples` from `/examples`                      | Type checking extracted examples with inferred public imports. No execution.                                                                                                  |
| Rendering and speed                     | [`screen` · `render`](rendering.md) and `performance` | Count region commits during an observed update. Compare production response times in a separate paired run.                                                                   |

### Formula and model

`check` reads TSX through TypeScript and resolves lexical bindings to an actual React import. It never executes the component. Use one top-level memo with inline synchronous functions, required flat props, direct native JSX bindings and strict comparisons between corresponding props. Comparators can combine `===` and `!==` with `&&` and `||`. The first supported fragment has a 16-prop ceiling. The witness minimizes changed props and uses declaration order to break ties. A comparator that never reuses has a vacuous implication. See [React's comparator caveat](https://react.dev/reference/react/memo#specifying-a-custom-comparison-function).

`--inputs` requires all destructured inputs to be preserved and makes no claim about specific JSX uses. It is an explicit second scope. Unsupported syntax produces an unknown with a reason. Invalid TSX is an error. The single-rule output is deterministic. Full browser reports add run identity, rule versions, effective policy, input revision and environment.

`quantity/single-0-2@1.0.0` starts enabled with quantity and stored value zero. A bounded increment or decrement, reset, disable and enable determine the graph. The model uses a supplied transition function, visits reachable states breadth first and records the shortest breaking action sequence. Completeness is scoped to the supplied state and transitions. The fixed example visits six states and 30 edges. The DOM driver uses a real fieldset, the visible input, disabled state and `FormData.getAll`. It tests the effect of re-enabling, entry multiplicity and resets independently. A passing graph cannot clear a browser failure. See [form-associated custom elements](https://html.spec.whatwg.org/multipage/custom-elements.html#form-associated-custom-elements).

A `commits` target supplies a form selector, separate streams such as `[["input","change"],["shop-input","shop-change"]]` and `fields` keyed by control name. Each field has expected `entries` and may declare its own streams. Use unique named controls and one edit per field. The listener compares entries synchronously and again after play. It records the event name, count and match result. Actual submitted data and file names are discarded. The test does not simulate a backend.

### Reading a report

Call `isReport(value)` from `@mcp-b/ui-verifier/report` before using a downloaded story report. For the separate inventory result, call `isReport(value, "index")`. The reader checks the verdicts against the included rule versions, severities, exceptions, targets and exit code. It rejects missing evidence and inconsistent fields. The runner and panel also check the story, input revision and run ID.

Use a trusted build. These checks detect inconsistent data. They cannot establish who produced a report or whether a dishonest recorder faithfully observed the browser.

### Policy and CI

Import `recommended` from `@mcp-b/ui-verifier` and `resolvePolicy` from `@mcp-b/ui-verifier/policy`. A preset can extend other presets, supply versioned definitions and set severity, budgets and targets. Each project supplies its own preset. A target can add another `policy`. Compose intermediate organization or component layers through `extends`. Registering a definition describes the requirement. Its adapter still has to supply evidence.

Locks survive extension order. A smaller maximum or a larger minimum is stricter. The resolver rejects cycles, conflicting definitions, missing dependencies and attempts to drop required targets or disable a locked adapter. An exception needs `ruleId`, `owner`, `reason`, one exact `scope` and `expires` in YYYY-MM-DD format. The exception stops applying at midnight UTC on that date. An expired exception triggers a build warning and the original rule applies again. Invalid dates still stop the build. Inspect `policy.layers`, `policy.rules[id].origins`, `exceptions` and `policyRevision`. Only trusted code may supply a preset module or a transition function.

| Exit | Decision                                                       |
| ---- | -------------------------------------------------------------- |
| 3    | A run or input errored.                                        |
| 1    | At least one required, unexcepted check failed.                |
| 2    | Required evidence remains unknown.                             |
| 0    | No blocking result. Advisory failures and unknowns may remain. |

Use a scoped exception to accept one axe check for a single story. Copy the check ID from the panel or the finding's `witness.rule`. For example, this comparison still fails on a new `color-contrast` violation if axe is required.

```ts
import { recommended } from "@mcp-b/ui-verifier";
import type { Preset } from "@mcp-b/ui-verifier/policy";

const preset = {
  name: "comparisons",
  version: "1.0.0",
  extends: [recommended],
  rules: { axe: "error" },
  exceptions: [
    {
      ruleId: "axe/landmark-unique",
      scope: "example--compare",
      owner: "design-system",
      reason: "Two versions of the same navigation appear side by side.",
      expires: "2027-04-01",
    },
  ],
} satisfies Preset;
```

Pick a future date for review. The build checks every configured scope. A fresh replay checks the date again, so a static Storybook can outlive the exception. The affected story shows a warning in the panel and CLI. JSON lists inactive entries in `policy.expiredExceptions` with the rule ID, scope and date. Only `policy.exceptions` can cover a finding. Previously saved reports keep the decision made at capture time. Rebuild once when upgrading an older preview.

Use the `axe/` prefix in exceptions. Keep severity on `rules.axe`. A single exception covers every affected node for that check in this story. The recorded finding still has `ruleId: "axe"` and its original outcome. The CLI labels covered failures and unknowns with the exception ID and expiry. Errors always stop CI. An exception for plain `axe` covers **all** current and future axe checks in the story. Replace it before adding narrower ones. Overlapping exceptions are rejected.

Errors take precedence, then failures, then unknowns. The detailed report retains every outcome. `not_applicable` and exceptions add no passing evidence. CV01 compares promised story IDs against the full built index, independently of an individual filtered replay. The panel matches story ID, input revision and run ID. It discards stale replies on edits, control changes and cancellation. The public `summarizeStories` function takes a single scenario and rejects duplicate IDs.

### Check a proposed repair

Use `createRepairReview(baseline, plan, stopped)` from `@mcp-b/ui-verifier/repair`. The second argument is a protected [calibration plan](calibration.md). A list of caught control names no longer qualifies. For each baseline and trial, supply `storyId`, `inputRevision`, a fresh `runId`, `protectedRevision`, the target `checks` and `calibration`. The calibration object contains the same story, input and run IDs plus the measured `observations`. Call `review.guard()` before editing and `review.record(trial)` afterward. The [repair tests](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/repair.test.mjs) include stale and unrelated evidence.

The host supplies the protected revision, executes trusted checks and controls which edits are allowed. The reviewer closes on a changed revision, lost evidence, a missing negative control, an inconclusive result, a regression or an operator stop. Two stalled attempts or three unsuccessful attempts end the trial. An accepted result means the specified checks passed. It grants no authority to merge or publish.

### Watch a repair get rejected

[Download the Orders demo](https://github.com/WebMCP-org/ui-verifier/releases/download/v0.21.0/ui-verifier-demo.zip)
and extract it into a fresh directory. Keep `ui-verifier.tgz` beside `orders/`.
From a checkout you can use the `artifacts/` directory from the
[packed consumer check](https://github.com/WebMCP-org/ui-verifier#working-on-the-verifier).

```sh
cd orders
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec playwright install chromium
pnpm run build:react
pnpm run repair
```

The exercise changes two Storybook arguments so the hidden field keeps the
previous quantity on decrease and reset. The visible value still looks right.
The [search](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/repair-search.ts)
receives the damaged settings and observed disagreements. It can choose
zero, the previous entry or the next count for one action per attempt.

| Action sequence              | Displayed | Submitted | What the next trial changes      |
| ---------------------------- | --------: | --------: | -------------------------------- |
| Increase, decrease           |         0 |         1 | Write zero on decrease           |
| Increase, reset              |         0 |         1 | Write zero on reset              |
| Increase, increase, decrease |         1 |         0 | Write the next count on decrease |

The first edit fits one example. The third example rules it out.
Each trial opens the real React story in Chromium, replays every earlier
counterexample, runs the addon and repeats two valid and two deliberately
broken controls. The model and the component use the same reducer. The
browser independently reads the visible quantity and the entries in
`FormData`. A mismatch between the browser and the proposed witness stops the run.

Try `pnpm run repair --fault reset` to introduce just one fault. With
[Lean installed](proofs.md), use `pnpm run repair --prove`. The last
certificate covers all traces through the measured six-state model
with five actions per state. The browser evidence covers the executed
sequences. Neither check searches arbitrary application code.

Try `pnpm run repair --fault increment --fault decrement --fault reset` to
see the reviewer refuse a regression. Correcting the increment exposes a
failing check that had passed when the quantity never changed in the
form data. The command exits with status 1. Open `1.json` for the reason
and the evidence for that trial.

Each run creates a new `results/repair-*` directory. Open `0.json` to inspect
the baseline. Later files record the proposed arguments, controls and
review decisions. Only an accepted run writes `accepted.json`. The example
leaves the working tree's source files alone. To adapt the loop, replace
the allowed edits and the browser observations with ones your product
owns. Keep the policy, input identity and calibration outside the search.

### Static artifacts and service data

```sh
pnpm exec verify-ui html checkout.html --manifest custom-elements.json --tokens tokens.css --json
pnpm exec verify-ui contract approval.contract.json --fixtures approval.fixtures.json --json
```

Repeat `--manifest` for inherited declarations and `--tokens` for additional local CSS. Reuse machine-readable lint output through `--oxlint report.json` or `importOxlint` from `@mcp-b/ui-verifier/oxlint`. Pass `--preset` a trusted module exporting a default preset for local rules. Dynamic template expressions, unavailable interfaces and incomplete static inputs remain outside the validated scope. The [Custom Elements Manifest](https://github.com/webcomponents/custom-elements-manifest) is a declaration. Browser checks independently exercise registered elements.

Use `checkService`, `captureHttp` and the fixture schema in `node_modules/@mcp-b/ui-verifier/examples/` for local callbacks and controlled Request/Response exchanges. A newly legal unmapped variant produces a candidate fixture. Only an explicit mapping or approved fallback closes the gap. Storybook fixtures cannot verify deployed authorization.

Automated accessibility checks leave manual review work. See [WAI guidance on evaluation tools](https://www.w3.org/WAI/test-evaluate/tools/selecting/).
