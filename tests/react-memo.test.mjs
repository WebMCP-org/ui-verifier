import assert from "node:assert/strict";
import { test } from "node:test";
import { checkMemo } from "../src/react-memo.ts";

const sample = `import {memo as stable} from "react"
type Props = { a: string, b: string, c: boolean, d: (value: string) => void }
export const Example = stable(
  ({a: first,b,c,d}: Props) => <button title={b} disabled={!c} onClick={() => d(first)}>{first}</button>,
  (l,r) => l.a === r.a && l.b === r.b && l.c === r.c && l.d === r.d
)`;
const verify = (source) => checkMemo(source, "example.tsx");

void test("a minimal witness explains the callback argument, even through a renamed binding", () => {
  const result = verify(sample.replace("l.a === r.a && ", ""));
  assert.equal(result.outcome, "fail");
  assert.deepEqual(result.witness.changed, ["a"]);
  assert.deepEqual(
    result.witness.conflicts.map((b) => b.use),
    ["onClick argument 1", "text"],
  );
  assert.equal(result.witness.conflicts[0].line, 4);
  assert.equal(result.witness.conflicts[0].column, sample.split("\n")[3].indexOf("d(first)") + 3);
});

void test("ties follow prop order, not mask order", () => {
  const result = verify(
    sample.replace(/l.a === .*/, "(l.b !== r.b && l.c !== r.c) || (l.a !== r.a && l.d !== r.d)"),
  );
  assert.equal(result.outcome, "fail");
  assert.deepEqual(result.witness.changed, ["a", "d"]);
  assert.deepEqual(result.coverage, { patterns: 16, reusePatterns: 7, unsafePatterns: 7 });
});

void test("the analyzer never runs a module, even with a React import alias", () => {
  for (const binding of ["React", "* as React"]) {
    const source = sample.replace("{memo as stable}", binding).replace("stable(", "React.memo(");
    assert.equal(verify('throw new Error("Do not run me");\n' + source).outcome, "pass");
  }
});

void test("unknown syntax, missing bindings or ambiguous imports cannot produce a green report", () => {
  for (const [from, to] of [
    ['"react"', '"./not-react"'],
    ["import {memo", "import type {memo"],
    ["type Props", 'import {stable} from "./fake"; type Props'],
    ["type Props", "const stable = () => {}; type Props"],
    ["{a: first,b,c,d}", "{a: first,b:first,c,d}"],
    ["l.a === r.a", "l.a === l.a"],
    ["l.a === r.a", "l.a === r.b"],
    ["l.a === r.a", "l?.a === r.a"],
    ["l.a === r.a", "l.a == r.a"],
    ["a: string", "a?: string"],
    ["a: string", "get a(): string"],
    ["a: string", "a: {nested:string}"],
    ["(l,r)", "(l,l)"],
    ["(l,r)", "async (l,r)"],
    ["a: first", "a: first = 'x'"],
    ["d(first)", "d?.(first)"],
    ["d(first)", "d(...first)"],
    ["d(first)", "d(hook(first))"],
    ["{first}</button>", "{other}</button>"],
    ["<button title=", "<button {...attrs} title="],
    ["title={b}", "title={b} title={first}"],
    ["(l,r) =>", "(l,r) => external && "],
  ]) {
    const result = verify(sample.replace(from, to));
    assert.equal(result.outcome, "unknown", to);
    assert.ok(result.reason);
    assert.equal(result.coverage, undefined);
  }
  assert.equal(verify(sample.replaceAll("button", "Button")).outcome, "unknown");
});

void test("limit the declared space even when most props are unused", () => {
  const source = (size) =>
    sample.replace(
      "a: string,",
      "a: string," + Array.from({ length: size - 4 }, (_, n) => "extra" + n + ": string,").join(""),
    );
  assert.deepEqual(verify(source(16)).coverage, {
    patterns: 65536,
    reusePatterns: 4096,
    unsafePatterns: 0,
  });
  const over = verify(source(17));
  assert.equal(over.outcome, "unknown");
  assert.match(over.reason, /16/);
});

void test("a never-reusing comparator is explicitly vacuous", () => {
  const result = verify(sample.replace(/l.a === .*/, "l.a === r.a && l.a !== r.a"));
  assert.equal(result.outcome, "pass");
  assert.equal(result.coverage.reusePatterns, 0);
  assert.match(result.summary, /vacuous/i);
});

void test("the opt-in input check can split a sole destructuring read, never an escaped object", () => {
  const source = `import * as Ui from "react"
  function Row({action, description: data}) {
    const {detail} = data;
    return <Title {...{action, detail}}/>
  }
  const Stable = Ui.memo(Row,(old,next)=>old.description.detail === next.description.detail)`;
  assert.equal(verify(source).outcome, "unknown");
  const check = (source) => checkMemo(source, "row.tsx", "destructured-inputs");
  assert.deepEqual(check(source).witness.changed, ["action"]);
  assert.equal(check(source.replace("action, detail", "action, detail, data")).outcome, "unknown");
  assert.equal(
    check(source.replace("action, detail", "action, detail, ref:arguments")).outcome,
    "unknown",
  );
});
