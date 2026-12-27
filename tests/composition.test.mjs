import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkComposition,
  verifyComposition,
  verifyCompositionStates,
} from "../src/composition/placement.ts";
import { checkJsxComposition, proposeJsxComposition } from "../src/composition/jsx.ts";
import { inspectJsxImports } from "../src/composition/imports.ts";
import { collect } from "../src/storybook/inputs.ts";
import { report } from "../src/policy/report.ts";

const account = {
  id: "account",
  version: "1",
  component: "Account",
  parts: [
    { part: "Shell" },
    { part: "Login", owner: "Shell", when: { signedIn: false } },
    { part: "Profile", owner: "Shell", slot: "panel", when: { signedIn: true } },
  ],
};
void test("state separation respects aliases, guarded slots and default children", () => {
  const states = [
    { id: "edit", meaning: "full", facts: { compact: false } },
    { id: "view", meaning: "compact", facts: { compact: true } },
    { id: "wide", meaning: "full", facts: { compact: false } },
  ];
  const check = (slot, cases = states) =>
    verifyCompositionStates(
      "form",
      {
        id: "form",
        version: "1",
        parts: [
          { part: "Shell" },
          { part: "Save", owner: "Shell", when: { compact: false } },
          { part: "Save", owner: "Shell", slot, when: { compact: true } },
        ],
      },
      cases,
    );
  assert.equal(check("footer").outcome, "pass");
  const failure = check("children");
  assert.equal(failure.outcome, "fail");
  assert.deepEqual(failure.coverage, { states: 3, meanings: 2, pairs: 2, collisions: 2 });
  assert.equal(failure.witness.first, "edit");
  assert.equal(failure.witness.second, "view");
  assert.equal(check("footer", [{ ...states[0], facts: {} }, states[1]]).outcome, "unknown");
  assert.equal(check("footer", [states[0], states[2]]).outcome, "error");
  assert.equal(check("footer", [...states, states[0]]).outcome, "error");
  const orphan = { ...account, parts: [{ part: "Profile", owner: "Shell" }] };
  assert.equal(verifyCompositionStates("form", orphan, states).outcome, "error");
});

const source = `function Account({signedIn}) {
  const panel = <Profile />;
  return <Shell panel={signedIn ? panel : null}>
    {!signedIn && <Login />}
  </Shell>;
}`;
const verify = (text, contract = account) => checkJsxComposition(text, "account.tsx", contract);
const shell = {
  id: "shell",
  version: "1",
  component: "View",
  parts: [{ part: "Shell" }, { part: "Item", owner: "Shell" }],
};
const view = (content) => verify("const View = () => (<Shell>" + content + "</Shell>);", shell);

void test("exhausts independent guard assignments, including a part reused in different slots", () => {
  const contract = {
    ...shell,
    parts: [
      { part: "Shell" },
      { part: "Item", owner: "Shell", when: { nested: false } },
      { part: "Card", owner: "Shell", when: { nested: true } },
      { part: "Item", owner: "Card", slot: "content", when: { nested: true } },
    ],
  };
  const src = `export const View = ({nested}) => {
    const item=<Item/>;
    return <Shell>{nested ? <Card content={item}/> : <>{item}</>}</Shell>;
  }`;
  const result = verify(src, contract);
  assert.equal(result.outcome, "pass");
  assert.deepEqual(result.coverage, { predicates: 1, checked: 2, failed: 0, parts: 3 });
  const broken = verify(src.replace("content=", "footer="), contract);
  assert.equal(broken.outcome, "fail");
  assert.deepEqual(broken.witness, {
    facts: { nested: true },
    part: "Item",
    expected: ["Card.content"],
    observed: ["Card.footer"],
  });
  assert.equal(broken.coverage.failed, 1);
});

void test("missing, duplicate and displaced parts are distinct counterexamples", () => {
  const missing = verify(source.replace("<Login />", "null"));
  assert.deepEqual(missing.witness, {
    facts: { signedIn: false },
    part: "Login",
    expected: ["Shell.children"],
    observed: [],
  });
  const extra = view("<Item/>{active && <Item/>}{shown && <Item/>}");
  assert.equal(extra.coverage.checked, 4);
  assert.equal(extra.coverage.failed, 3);
  assert.deepEqual(extra.witness.facts, { active: true, shown: false });
  assert.deepEqual(extra.witness.observed, ["Shell.children", "Shell.children"]);
  assert.equal(extra.source.line, 1);
  assert.deepEqual(view("<Group><Item/></Group>").witness.observed, ["Group.children"]);
  const leak = verify(source.replace("!signedIn && ", ""));
  assert.equal(leak.coverage.failed, 1);
  assert.deepEqual(leak.witness.expected, []);
  assert.deepEqual(leak.witness.facts, { signedIn: true });
});

void test("projects early returns, nested object slots, dotted tags and literal branches", () => {
  const contract = {
    ...shell,
    parts: [
      { part: "Guest", when: { employee: false } },
      { part: "Panel.Root", when: { employee: true } },
      {
        part: "Item",
        owner: "Panel.Root",
        slot: "bar.actions",
        when: { employee: true, "employee.ready": true },
      },
    ],
  };
  const result = verify(
    `function View({employee}) {
    if (!employee) { return <Guest/>; }
    return <Panel.Root bar={{actions: employee.ready && <><Item/>{false && <Item/>}</>}}/>;
  }`,
    contract,
  );
  assert.equal(result.outcome, "pass");
  assert.equal(result.coverage.checked, 4);
});

void test("only guards that can place a declared part contribute cases", () => {
  const layout = `function View({ busy, record, live }) {
    const item = <Item />;
    const labels = () => {
      const names = [];
      for (const entry of record) names.push(entry.name);
      return names;
    };
    return <>
      <Shell labels={labels} label={busy && record ? "Working" : "Ready"}>{item}</Shell>
      {record && busy ? live : null}
    </>;
  }`;
  const result = verify(layout, shell);
  assert.equal(result.outcome, "pass");
  assert.equal(result.coverage.checked, 1);
  assert.equal(verify(layout.replace("? live", "? item"), shell).outcome, "unknown");
});

void test("unsupported multiplicity or a slot override cannot silently earn a pass", () => {
  for (const text of [
    "<Item/>{rows.map(x=><Item key={x}/>)}",
    "{isReady() && <Item/>}",
    "{show?.current ? <Item/> : null}",
  ])
    assert.equal(view(text).outcome, "unknown");
  assert.equal(verify(source.replace(" : null}>", " : null} {...overrides}>")).outcome, "unknown");
  assert.equal(verify("function Account(){return helper()}").outcome, "unknown");
  assert.equal(verify("function Other(){return null}").outcome, "unknown");
  assert.equal(verify("function Account( {").outcome, "error");
  const tight = verify(source, { ...account, maxCases: 1 });
  assert.equal(tight.outcome, "unknown");
  assert.equal(tight.coverage.checked, 0);
});

void test("invalid ownership, malformed facts and circular contracts cannot validate themselves", () => {
  for (const parts of [
    [],
    [{ part: "Screen", when: { show: 1 } }],
    [{ part: "Screen", ower: "Shell" }],
    [{ part: "Header", owner: "Missing" }],
    [{ part: "Screen" }, { part: "Screen", when: { hidden: true } }],
    [
      { part: "A", owner: "B" },
      { part: "B", owner: "A" },
    ],
  ])
    assert.equal(verifyComposition("test", { ...shell, parts }, parts).outcome, "error");
});

void test("browser observations require the declared state and count all occurrences within the scope", () => {
  const tree = [{ part: "Shell" }, { part: "Login", owner: "Shell" }];
  assert.equal(checkComposition("phone", account, tree).outcome, "unknown");
  const seen = (items) => checkComposition("phone", account, items, { signedIn: false });
  assert.equal(seen(tree).method, "browser");
  assert.equal(seen(tree).outcome, "pass");
  assert.equal(seen([...tree, { part: "Login" }]).outcome, "fail");
  assert.equal(seen([...tree, { part: "Other" }]).outcome, "pass");
  assert.equal(seen([...tree, { part: "Shell" }]).outcome, "fail");
});

void test("the Storybook input watches the contract source and reports missing evidence with its own CI decision", (t) => {
  const root = mkdtempSync(join(tmpdir(), "layout-contract-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "account.tsx");
  const run = (contract = account) => {
    const watched = [];
    const { defaults, targets } = collect(
      { targets: { login: { composition: [{ file: "account.tsx", contract }] } } },
      root,
      (f) => watched.push(f),
    );
    assert.deepEqual(watched, [path]);
    const { revision: inputRevision, evidence } = targets.login;
    return report(
      { storyId: "login", runId: "test", inputRevision },
      defaults.policy,
      defaults.revision,
      evidence,
      {},
    );
  };
  assert.equal(run().exitCode, 2);
  writeFileSync(path, source);
  const pass = run();
  assert.equal(pass.exitCode, 0);
  assert.equal(pass.findings[0].ruleId, "composition");
  assert.notEqual(pass.inputRevision, run({ ...account, version: "2" }).inputRevision);
  writeFileSync(path, "// new input\n" + source);
  assert.notEqual(pass.inputRevision, run().inputRevision);
  writeFileSync(path, source.replace("<Login />", "null"));
  assert.equal(run().exitCode, 1);
  writeFileSync(path, "function Account(");
  assert.equal(run().exitCode, 3);
});

void test("aliases inside dynamic output and overwritten object or children slots stay inconclusive", () => {
  for (const text of [
    "const View = () => {const item = <Item/>; return <Shell><Item/>{rows.map(() => item)}</Shell>;}",
    "const View = () => {const item = <Item/>; const slots={children:item}; return <Shell {...slots} />;}",
    "const View = () => <Shell children={<Item/>}>Replaced</Shell>;",
    "function View(){ let content; if(ready)content=<Item/>;return <Shell>{content}</Shell>; }",
    "function View(){ let extra; if(ready)extra=<Item/>;return <Shell><Item/>{other ? extra : null}</Shell>; }",
  ])
    assert.equal(verify(text, shell).outcome, "unknown", text);
  const bar = {
    ...shell,
    parts: [{ part: "Shell" }, { part: "Item", owner: "Shell", slot: "bar.start" }],
  };
  assert.equal(
    verify("const View = () => <Shell bar={{ start:<Item/>, ...other }} />;", bar).outcome,
    "unknown",
  );
  assert.equal(
    verify("const View = () => <Shell bar={{ 'start':<Item/> }} />;", bar).outcome,
    "pass",
  );
  assert.equal(
    verify("const View = () => <Shell bar={{ start:<Item/>, start:null }} />;", bar).outcome,
    "unknown",
  );
});

void test("a literal key cannot certify a nested JSX slot", () => {
  const contract = {
    ...shell,
    parts: [{ part: "Shell" }, { part: "Item", owner: "Shell", slot: "bar.actions.primary" }],
  };
  const render = (bar) => "const View = () => <Shell bar={{ " + bar + " }} />;";
  const nested = render("actions: { primary: <Item/> }");
  const literal = render("'actions.primary': <Item/>");
  assert.equal(verify(nested, contract).outcome, "pass");
  assert.equal(verify(literal, contract).outcome, "unknown");
  assert.equal(proposeJsxComposition(literal, "View").kind, "unknown");
  assert.equal(
    verify(render("'other.key': 0, actions: {primary: <Item/>}"), contract).outcome,
    "pass",
  );
});

void test("closed child slots reject extra elements on any path without closing nested content", () => {
  const contract = { ...shell, closedChildren: ["Shell"] };
  const render = (body) =>
    verify("function View({visible, other}) { return <Shell>" + body + "</Shell> }", contract);
  assert.equal(render("<Item><aside /></Item>").outcome, "pass");
  assert.equal(render("{visible ? <Item/> : <Item/>}").outcome, "pass");
  assert.equal(view("<Item/><aside/>").outcome, "pass");
  const broken = render("<Item/>{visible && <><aside/></>}");
  assert.equal(broken.outcome, "fail");
  assert.deepEqual(broken.witness, {
    facts: { visible: true },
    part: "aside",
    expected: [],
    observed: ["Shell.children"],
  });
  assert.equal(broken.source.line, 1);
  assert.equal(render("{visible && <Item/>}").outcome, "fail");
  assert.equal(render("<Item/>{other}").outcome, "unknown");
  assert.equal(render("<Item/>{other()}").outcome, "unknown");
  assert.equal(
    verify("const View=()=> <Shell {...props}><Item/></Shell>", contract).outcome,
    "unknown",
  );
  assert.equal(
    verify("const View=()=> <Shell children={<Item/>} slot={<aside/>}/>", contract).outcome,
    "pass",
  );
  assert.equal(
    verify("const View=()=> <Shell><Item/></Shell>", { ...shell, closedChildren: ["Stray"] })
      .outcome,
    "error",
  );
});

void test("proposals preserve conditional named slots without becoming verdicts", () => {
  const proposal = proposeJsxComposition(source, "Account");
  assert.equal(proposal.kind, "proposal");
  assert(!("outcome" in proposal));
  const panel = proposal.occurrences.find((p) => p.part === "Profile");
  assert.equal(panel.owner, "Shell");
  assert.equal(panel.slot, "panel");
  assert.deepEqual(panel.when, { signedIn: true });
  assert.equal(panel.source.line, 2);
  assert.equal(
    proposeJsxComposition("const View=()=> rows.map(r => <Item/>)", "View").kind,
    "unknown",
  );
  assert.equal(proposeJsxComposition("const View = (<", "View").kind, "unknown");
});

void test("inventory keeps import aliases, render paths and conditional arms separate from runtime ownership", () => {
  const text = `import {App as Root, Account as Card, type Unused} from "ui";
import type {Screen} from "data";
function Outer({enabled}) {
  return <Root.Shell renderPane={() => <Slot>{items => enabled ? <Card.Body /> : null}</Slot>} />;
}
function Local({Card}) { return <Card.Body/> }`;
  const result = inspectJsxImports(text);
  assert.deepEqual(result.imports, ["ui"]);
  assert.deepEqual(
    result.uses.map((u) => u.tag),
    ["App.Shell", "Account.Body"],
  );
  const [, card] = result.uses;
  assert.deepEqual(card.path, ["Root.Shell.renderPane", "Slot.children"]);
  assert.equal(card.component, "Outer");
  assert.equal(card.callbacks, 2);
  assert.deepEqual(card.branches, [{ line: 4, arm: "then" }]);
});
