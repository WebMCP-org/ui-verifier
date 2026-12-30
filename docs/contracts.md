# Action and composition contracts

[UI Verifier](../README.md)

## Check which record an action affects

The `action` adapter reads the selected ID before clicking. Give `committed` an independent log with one direct element per callback. Each element contains the synthetic record ID. A last-value label can hide two identical calls. Clear the log when resetting the fixture.

For other interactions, import `checkActionTrace` from `@mcp-b/ui-verifier/behavior/actions`. Choose the expected identity independently of the component. Observe the visible identity before activation and read the cumulative callback or navigation log after each step settles.

```ts
import { checkActionTrace } from "@mcp-b/ui-verifier/behavior/actions";

const result = checkActionTrace(
  "Lookup",
  {
    records: ["A", "B"],
    steps: [
      { action: "Enter while searching", target: null },
      { action: "Select the latest result", target: "B" },
    ],
  },
  [{ effects: [] }, { displayed: "B", effects: ["B", "B"] }],
);
```

This example fails on step two. The second commit violates the count even though its ID is correct. One step can group an accidental repeat. Give an intentional second decision its own step. The first failing prefix includes only declared IDs. Unmapped IDs are redacted. A missing log is unknown. Use `"browser"` as the fourth argument only for actual browser observations. Each result covers the supplied trace.

## Check how parts fit together

To discover an existing return tree, run `pnpm exec verify-ui composition src/Account.tsx --propose Account`. The output lists locations, named slots and conditional arms, or a reason the projection is unknown. Review the evidence and author an independent contract before enforcing it. A proposal has no verdict. The `./composition` entry exports `proposeJsxComposition` and `inspectJsxImports` for local analysis. The latter counts lexical uses of named imports, including references inside callbacks. Invocation and reachability require separate evidence.

Suppose a signed-out account needs one login in the shell. For a signed-in account the profile belongs in the shell's panel and the login must disappear. Save the contract as `account.json`.

```json
{
  "id": "account",
  "version": "1",
  "component": "Account",
  "parts": [
    { "part": "Shell" },
    { "part": "Login", "owner": "Shell", "when": { "signedIn": false } },
    { "part": "Profile", "owner": "Shell", "slot": "panel", "when": { "signedIn": true } }
  ]
}
```

```sh
pnpm exec verify-ui composition src/Account.tsx --contract account.json --json
```

The [source adapter](https://github.com/WebMCP-org/ui-verifier/blob/main/src/composition/jsx.ts) reads TSX without importing the app. Each named part must occur exactly once at its declared owner and slot whenever all its conditions hold. Otherwise it must be absent. Leave out `owner` for a root and `slot` for ordinary children. Include every owner as a part. Extra occurrences elsewhere fail. A component with two independently owned copies needs a smaller contract at the repeated component boundary.

Source contracts can specify `"closedChildren": ["Shell"]` when every direct child of that owner must be declared. This also checks conditional children and fragments. It leaves other owners and named props open. Unresolvable children and spreads return unknown. A rendered selector contract only counts named matches.

The [checker](https://github.com/WebMCP-org/ui-verifier/blob/main/src/composition/placement.ts) enumerates every assignment to the independent predicates in the contract and projected return tree. A misplaced profile produces a witness such as `signedIn=true`, expected `Shell.panel`, observed `Shell.children`. Among failing assignments it reports one with the fewest true conditions. Predicate combinations can include states the app cannot reach. A pass proves the stated placement property of this finite model.

- Use a named top-level function or arrow, a final return, and optional guarded early returns. The projection follows fragments, constant JSX values, arrays, explicit JSX props and object fields such as `bar.actions`. Tags use their local JSX names.
- Name conditions as they appear in TypeScript, for example `viewer`, `items.length` or `view.kind === "home"`. Negation flips the value of the same predicate. The checker assumes a predicate stays stable during one evaluation.
- Runtime values, component internals and the contents of an imported helper are outside the source claim. A declared tag under unsupported control flow, an ambiguous slot override or a budget overrun returns `unknown`. The default is 256 assignments. Set `maxCases` up to 4,096 on a source contract.
- A malformed contract, missing owner or ownership cycle is a configuration error. The [tests](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/composition.test.mjs) include negative examples.

For a second, independent observation, give the Storybook target a rendered contract. Here the panel becomes a real section in the DOM. Transparent layout wrappers can sit between named parts. This example observes only the signed-in story.

```ts
import account from "./account.json";

const targets = {
  "account--signed-in": {
    composition: [{ file: "src/Account.tsx", contract: account }],
    renderedComposition: [
      {
        id: "account-panel",
        version: "1",
        selectors: {
          shell: '[data-slot="account"]',
          panel: '[data-slot="panel"]',
          profile: '[data-slot="profile"]',
          login: '[data-slot="login"]',
        },
        parts: [
          { part: "shell" },
          { part: "panel", owner: "shell" },
          { part: "profile", owner: "panel", when: { signedIn: true } },
          { part: "login", owner: "shell", when: { signedIn: false } },
        ],
        facts: { signedIn: true },
      },
    ],
  },
};
```

The [browser adapter](https://github.com/WebMCP-org/ui-verifier/blob/main/src/composition/dom.ts) checks the mounted canvas, including hidden elements. It follows open shadow roots and assigned slots, counting a distributed child once. Use `openRoots` for the names of hosts whose shadow trees are required, and `scope: "document"` to include portals. A portal outside its trigger has its own physical owner. A missing selector, required shadow tree or condition leaves the observation unknown. Overlapping selectors are ambiguous and produce an error.

For a pending request or an open dialog, [record a named composition step](screens.md#check-composition-during-an-interaction) before leaving that state. The panel, CLI and Health can then distinguish the intermediate check from the final scan.

Play functions can also call `checkRenderedComposition(canvasElement, id, contract)` from `@mcp-b/ui-verifier/composition/dom` before and after an action. Verify focus, reachability, visible text and outcomes separately. See the [packed multi-renderer example](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/config.ts) for a native slot and a React form.
