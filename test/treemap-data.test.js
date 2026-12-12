import assert from "node:assert/strict";
import test from "node:test";
import { raidTreemap } from "../public/treemap-data.js";

const character = (name) => ({ name, profile: { world: "엘리시움", job: "제로", level: 294 } });
const boss = (id, name, cycle = "weekly") => ({ id, name, cycle });
const raid = (character, boss, value, extra) => ({
  character, boss, value, done: false, level: "하드", size: 1, ...extra,
});
const sam = character("샴비");
const kim = character("다른캐릭터");
const lotus = boss("lotus", "스우");
const bm = boss("blackmage", "검은 마법사", "monthly");
const group = { id: "party", name: "솔로", color: "#86dead" };
const options = {
  raidKey: (row) => row.character.name + "-" + row.boss.id,
  partyName: (row) => row.squad?.name ?? (row.size === 1 ? "솔로" : "파티 미지정"),
  partyColor: (squad) => squad.color,
};
const fixture = [
  raid(sam, lotus, 545_000_000, { squad: group, size: 3, done: true, note: "메모" }),
  raid(sam, bm, 100_000_001),
  raid(kim, lotus, 28_000_000, { size: 2 }),
];
const leaves = (nodes) => nodes.flatMap((n) => n.children ? leaves(n.children) : [n]);
test("character treemap nests real party membership, preserves exact payouts, and avoids party name collisions", () => {
  const [first, second] = raidTreemap(fixture, "characters", options);
  assert.equal(first.amount, 645_000_001);
  assert.equal(first.kind, "character");
  assert.equal(first.children.length, 2);
  assert.notEqual(first.children[0].id, first.children[1].id);
  assert.equal(first.children[0].name, first.children[1].name);
  assert.equal(first.children[0].color, "#86dead");
  assert.equal(first.children[0].children[0].cleared, true);
  assert.match(first.children[0].children[0].detail, /3인.*메모/);
  assert.match(first.children[1].children[0].detail, /월간/);
  assert.equal(second.children[0].name, "파티 미지정");
});
test("every tab preserves one visible leaf per filtered assignment and supports settings", () => {
  for (const [mode, kind] of [["characters","character"],["squads","party"],["bosses","boss"]]) {
    const result = raidTreemap(fixture.slice(0, 2), mode, { ...options, actionMode: "edit" });
    assert.ok(result.every((node) => node.kind === kind));
    assert.equal(result.reduce((n, item) => n + item.amount, 0), 645_000_001);
    const flat = leaves(result);
    assert.equal(flat.length, 2);
    assert.ok(flat.every((item) => item.actionLabel === "보스 설정"));
    assert.deepEqual(flat.map((item) => item.raidKey).sort(), fixture.slice(0, 2).map(options.raidKey).sort());
  }
});
test("monthly separation orders independent periods and retains unique node IDs across modes", () => {
  for (const mode of ["characters", "squads", "bosses"]) {
    const combined = raidTreemap(fixture, mode, options);
    const all = raidTreemap([...fixture].reverse(), mode, { ...options, separateMonthly: true });
    assert.deepEqual(all.map((item) => item.cycle), ["weekly", "monthly"]);
    assert.deepEqual(all.map((item) => item.amount), [573_000_000, 100_000_001]);
    assert.ok(all.every((item) => item.kind === "cycle"));
    for (const node of all) {
      const entries = leaves(node.children);
      assert.ok(entries.every((item) => item.raid.boss.cycle === node.cycle));
      assert.ok(entries.every((item) => item.id.startsWith(node.id.slice(0, -1))));
    }
    const ids = leaves(all).map((item) => item.id);
    assert.equal(ids.length, new Set(ids).size);
    assert.deepEqual(
      leaves(all).map((item) => item.periodMotionKey).sort(),
      leaves(combined).map((item) => item.periodMotionKey).sort(),
    );
    const headings = all.flatMap((period) => period.children.map((item) => item.periodMotionKey));
    assert.equal(headings.length, new Set(headings).size);
    const combinedHeadings = new Map(combined.map((item) => [item.id, item.periodMotionKey]));
    for (const item of all[0].children) {
      const id = JSON.stringify(JSON.parse(item.id).slice(1));
      assert.equal(item.periodMotionKey, combinedHeadings.get(id));
    }
  }
  const [monthly] = raidTreemap([fixture[1]], "characters", { ...options, separateMonthly: true });
  assert.equal(monthly.name, "월간");
});
