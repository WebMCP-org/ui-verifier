import { test } from "node:test";
import assert from "node:assert/strict";
import { compareStories, selectSignals, unresolvedPairs } from "../src/health/signals.ts";

const input = {
  signals: ["image", "tree", "wide image"],
  observations: [
    {
      id: "first",
      samples: [
        ["a", "x", "a"],
        ["a", "x", "a"],
      ],
    },
    {
      id: "second",
      samples: [
        ["b", "x", "b"],
        ["b", "x", "b"],
      ],
    },
    {
      id: "third",
      samples: [
        ["c", "z", "d"],
        ["d", "z", "e"],
      ],
    },
  ],
};

void test("only differences repeated for both stories distinguish a pair", () => {
  const result = compareStories(input);
  assert.deepEqual(result.variable, [["third"], [], ["third"]]);
  assert.deepEqual(result.minimal, [
    [0, 1],
    [1, 2],
  ]);
  assert.equal(result.pairs, 3);
  assert.equal(selectSignals(result, [2]).unresolved, 2);
  const onlyTree = selectSignals(result, [1]);
  assert.equal(onlyTree.unresolved, 1);
  assert.deepEqual(onlyTree.groups[0].example, ["first", "second"]);
  assert.equal(selectSignals(result, []).unresolved, 3);
  for (const invalid of [[1, 1], [0.5], [-1], [3]])
    assert.throws(() => selectSignals(result, invalid));
  const repeated = structuredClone(input);
  repeated.observations.push({ ...input.observations[0], id: "other" });
  const unresolved = compareStories(repeated);
  assert.equal(unresolved.unresolved, 1);
  const pending = [...unresolvedPairs(unresolved, [0, 1, 2])];
  assert.deepEqual(pending, [{ ids: ["first", "other"], indices: [] }]);
  assert.equal([...unresolvedPairs(unresolved, [], new Set(["third"]))].length, 3);
  assert.deepEqual(unresolved.minimal, []);
  assert.equal(
    unresolved.groups.reduce((sum, g) => sum + g.count, 0),
    6,
  );
});

void test("validate aligned repetitions, including missing values and sparse arrays", () => {
  for (const change of [
    (x) => x.signals.fill("x"),
    (x) => x.signals.splice(0),
    (x) => x.signals.push(...Array.from({ length: 14 }, (_, i) => String(i))),
    (x) => x.observations.splice(1),
    (x) => (x.observations[1].id = "first"),
    (x) => x.observations[0].samples.pop(),
    (x) => x.observations.forEach((s) => s.samples.pop()),
    (x) => (x.observations[1].samples[1][0] = "unavailable"),
    (x) => (x.observations[1].samples[0][2] = " "),
    (x) => x.observations[1].samples[0].push("extra"),
    (x) => delete x.observations[1].samples[0][1],
    (x) => delete x.observations[1].samples[1],
  ]) {
    const copy = structuredClone(input);
    change(copy);
    assert.throws(() => compareStories(copy));
  }
});

void test("inclusion-minimal sets can have different sizes and match exhaustive selection", () => {
  const signals = ["full", "prefix", "suffix"];
  const observations = ["00", "01", "10", "11"].map((id) => ({
    id,
    samples: [0, 1].map(() => [id, id[0], id[1]]),
  }));
  const result = compareStories({ signals, observations });
  assert.deepEqual(result.minimal, [[0], [1, 2]]);
  for (let mask = 0; mask < 8; mask++) {
    const selected = [0, 1, 2].filter((i) => mask & (1 << i));
    const keys = observations.map((o) => selected.map((i) => o.samples[0][i]).join("/"));
    const collisions = keys.flatMap((key, i) => keys.slice(i + 1).filter((other) => key === other));
    assert.equal(selectSignals(result, selected).unresolved, collisions.length);
  }
});
