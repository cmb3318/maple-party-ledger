import assert from "node:assert/strict";
import test from "node:test";
import { bosses, newParty, period, recordClear, plannedRaids } from "../public/model.js";
import { attachDropBadges } from "../public/drop-badges.js";
import { readFileSync } from "node:fs";
import { dropItems } from "../public/drop-items.js";
import { captureHistory, historyAnalysis, historyPeriods } from "../public/history-data.js";
import { chartValues } from "../public/history-chart.js";
import { historyWorkbook, dropWorkbook } from "../public/history-xlsx.js";
import { saveDrop, dropRecords } from "../public/history-data.js";

const at = (date) => Date.parse(date + "+09:00");
test("all boss difficulties have loot choices backed by local PNGs", () => {
  for (const boss of bosses) {
    const items = dropItems[boss.id];
    assert.equal(new Set(items.map(([name]) => name)).size, items.length);
    for (const level of boss.levels)
      assert.ok(items.some(([, , levels]) => levels.split(" ").includes(level)), boss.name + level);
    for (const [, icon, levels] of items) {
      assert.ok(levels.split(" ").every((level) => boss.levels.includes(level)));
      const file = new URL("../public/drop-icons/" + icon + ".png", import.meta.url);
      assert.equal(readFileSync(file).readUInt32BE(0), 0x89504e47);
    }
  }
});
const start = at("2026-11-19T00:00:00");
const end = at("2026-11-26T00:00:00");
const monthEnd = at("2026-12-01T00:00:00");
test("loot badges aggregate by character and boss and expire on the boss cycle", () => {
  const state = fixture();
  state.experimentalDrops = true;
  const other = newParty("다른캐릭터");
  other.targets = ["lotus"];
  state.parties.push(other);
  const add = (boss, note) => assert.ok(saveDrop(state, start, period("weekly", start).key, {
    character: "기록검증", boss, item: "루즈 컨트롤 머신 마크", quantity: 2, note,
  }));
  add("스우", "첫 기록");
  add("스우", "두 번째");
  add("검은 마법사", "월간");
  const badges = (now) => {
    const raids = plannedRaids(state, now);
    attachDropBadges(raids, state, now);
    return raids.filter(raid => raid.drops).flatMap(raid => raid.drops);
  };
  const items = badges(start);
  assert.equal(items.length, 2);
  const lotus = items.find(item => item.quantity === 4);
  assert.ok(lotus.icon);
  assert.deepEqual([...lotus.notes], ["첫 기록", "두 번째"]);
  assert.deepEqual(badges(end).map(item => [...item.notes]), [["월간"]]);
  assert.deepEqual(badges(monthEnd), []);
  state.experimentalDrops = false;
  assert.deepEqual(badges(start), []);
});
const clear = (state, bossId, cycle, now) => recordClear(state, {
  name: "기록검증", bossId, periodKey: period(cycle, now).key, done: true,
}, now);
function fixture() {
  const character = newParty("기록검증");
  character.targets = ["lotus", "blackmage"];
  return { version: 1, active: character.name, parties: [character], squads: [] };
}

test("loot survives later boss checks, weekly reset and disabled experiments, with a separate workbook", async () => {
  const state = fixture();
  const key = period("weekly", start).key;
  const entry = { character: "기록검증", item: "몽환의 벨트", quantity: 2, boss: "루시드", note: "=A1&<" };
  assert.equal(saveDrop(state, start, key, entry), false);
  state.experimentalDrops = true;
  assert.equal(saveDrop(state, end - 2000, key, entry), true);
  const [saved] = dropRecords(state);
  assert.ok(saveDrop(state, end - 1500, key, { ...entry, id: saved.id, quantity: 3 }));
  clear(state, "lotus", "weekly", end - 1000);
  captureHistory(state, end - 1000);
  captureHistory(state, end);
  assert.equal(saveDrop(state, end, key, saved, true), false);
  state.experimentalDrops = false;
  assert.equal(dropRecords(state, period("weekly", end).key).length, 0);
  const records = dropRecords(state, key);
  assert.equal(records[0].at, end - 2000);
  assert.equal(records[0].quantity, 3);
  const xml = await dropWorkbook(records).text();
  assert.match(xml, /sheet name="물욕템"/);
  assert.match(xml, /몽환의 벨트/);
  assert.match(xml, /=A1&amp;&lt;/);
  assert.doesNotMatch(xml, /sheet2.xml|<f>/);
});

test("last pre-midnight snapshot remains intact after a closed-browser gap", () => {
  const state = fixture();
  assert.equal(captureHistory(state, start), true);
  assert.equal(captureHistory(state, start + 1), false);
  clear(state, "lotus", "weekly", end - 1);
  clear(state, "blackmage", "monthly", end - 1);
  captureHistory(state, end - 1);
  const reloaded = JSON.parse(JSON.stringify(state));
  const later = at("2026-12-10T00:00:00");
  captureHistory(reloaded, later);
  const weeks = historyPeriods(reloaded, "weekly", 0, later);
  assert.deepEqual(weeks.map((week) => [week.key, week.status]), [
    ["2026-11-19", "saved"], ["2026-11-26", "missing"],
    ["2026-12-03", "missing"], ["2026-12-10", "current"],
  ]);
  assert.equal(weeks[0].at, end - 1);
  assert.equal(weeks[0].rows[0].done, true);
  assert.equal(weeks.at(-1).rows[0].done, false);
  assert.equal(weeks.at(-1).comparable, false);
  assert.deepEqual(historyPeriods(reloaded, "monthly", 0, later).map((month) => month.rows[0].done), [true, false]);
});

test("daily snapshots preserve each day's last clears with timing and source across Korean midnight", async () => {
  const state = fixture();
  const midnight = at("2026-11-21T00:00:00");
  state.history = { version: 1, weekly: {}, monthly: {} };
  captureHistory(state, midnight - 1000);
  const receipt = clear(state, "lotus", "weekly", midnight - 1);
  captureHistory(state, midnight - 1);
  captureHistory(state, midnight);
  assert.equal(period("daily", midnight - 1).end, midnight);
  assert.equal(period("daily", midnight).start, midnight);
  const [yesterday, today] = historyPeriods(state, "daily", 2, midnight);
  assert.equal(yesterday.key, "2026-11-20");
  assert.equal(yesterday.status, "saved");
  assert.equal(yesterday.rows[0].recordedAt, midnight - 1);
  assert.equal(yesterday.rows[0].source, "manual");
  assert.deepEqual(today.rows, []);

  recordClear(state, {
    name: receipt.name, bossId: "blackmage", periodKey: period("monthly", midnight).key,
    done: true, source: "nexon",
  }, midnight + 1000);
  captureHistory(state, midnight + 1000);
  const next = midnight + 2 * 86400000;
  captureHistory(state, next);
  const saved = historyPeriods(state, "daily", 4, next);
  assert.deepEqual(saved.map(day => day.status), ["saved", "saved", "missing", "current"]);
  assert.deepEqual(saved.map(day => day.rows.map(row => row.bossId)), [["lotus"], ["blackmage"], [], []]);
  assert.equal(saved[1].rows[0].source, "nexon");
  const analysis = historyAnalysis(saved, { grouping: "character", terms: [], groupId: "", missed: false });
  const book = historyWorkbook(analysis.byPeriod, { cycle: "daily", scope: "전체", missed: false });
  assert.match(await book.text(), /2026-11-21 00:00:01/);
});

test("an earlier daily check removed before midnight is omitted from the last snapshot", () => {
  const state = fixture();
  const time = end - 60000;
  clear(state, "lotus", "weekly", time);
  captureHistory(state, time);
  recordClear(state, {
    name: "기록검증", bossId: "lotus", periodKey: period("weekly", time).key, done: false,
  }, end - 1);
  captureHistory(state, end - 1);
  captureHistory(state, end);
  const [yesterday] = historyPeriods(state, "daily", 2, end);
  assert.equal(yesterday.status, "saved");
  assert.deepEqual(yesterday.rows, []);
});

test("monthly stays cleared across Thursdays and weekly stays cleared across month-end", () => {
  const state = fixture();
  clear(state, "blackmage", "monthly", end - 1);
  captureHistory(state, end - 1);
  captureHistory(state, end);
  assert.equal(historyPeriods(state, "monthly", 1, end)[0].rows[0].done, true);
  clear(state, "lotus", "weekly", monthEnd - 1);
  captureHistory(state, monthEnd - 1);
  captureHistory(state, monthEnd);
  assert.equal(historyPeriods(state, "weekly", 1, monthEnd)[0].rows[0].done, true);
  assert.equal(historyPeriods(state, "monthly", 1, monthEnd)[0].rows[0].done, false);
});

test("legacy data contributes confirmed clears without inventing its historical plan", () => {
  const state = fixture();
  state.parties[0].clears = { lotus: "2026-11-12", blackmage: "2026-10-01", lucid: "2026-11-13" };
  captureHistory(state, start);
  const [partial, current] = historyPeriods(state, "weekly", 2, start);
  assert.equal(partial.status, "partial");
  assert.deepEqual(partial.rows.map((row) => [row.bossId, row.level, row.party, row.value, row.done]), [
    ["lotus", "", "", null, true],
  ]);
  assert.equal(current.comparable, false);
  assert.equal(chartValues({ ...partial, totals: { count: 1, done: 1 } }, "clears", false), null);
  assert.equal(historyPeriods(state, "monthly", 2, start)[0].status, "partial");
});

test("history detects changed, added and removed bosses and gives both parties the move", () => {
  const state = fixture();
  const character = state.parties[0];
  state.squads = [
    { id: "a", name: "기존", color: "#aabbcc", size: 2 },
    { id: "b", name: "이동", color: "#ccaabb", size: 2 },
  ];
  character.targets.push("damien");
  character.settings.lotus = { level: "노멀", squadId: "a", size: 2 };
  captureHistory(state, start);
  character.targets = ["lotus", "lucid"];
  character.settings.lotus = { level: "하드", squadId: "b", size: 1 };
  captureHistory(state, end);
  const periods = historyPeriods(state, "weekly", 2, end);
  assert.deepEqual(periods[1].changes.map((entry) => entry.kind), [
    "난이도·파티·인원 변경", "추가", "제외",
  ]);
  assert.equal(periods[0].rows.find((row) => row.bossId === "lotus").party, "기존");
  const analysis = historyAnalysis(periods, { grouping: "party", terms: [], groupId: "party/a", missed: false });
  assert.equal(analysis.byPeriod[1].all.length, 0);
  assert.equal(analysis.byPeriod[1].changes.length, 1);
  state.parties = [];
  captureHistory(state, end + 1);
  assert.equal(historyPeriods(state, "weekly", 1, end + 1)[0].status, "current");
  assert.deepEqual(historyPeriods(state, "weekly", 1, end + 1)[0].rows, []);
});

test("missed-only details and chart totals keep the planned denominator", () => {
  const state = fixture();
  state.parties[0].targets.push("damien");
  clear(state, "lotus", "weekly", start);
  captureHistory(state, start);
  const { byPeriod: [week] } = historyAnalysis(historyPeriods(state, "weekly", 1, start), {
    grouping: "character", terms: ["기록검증"], groupId: "", missed: true,
  });
  assert.deepEqual(week.displayed.map((row) => row.bossId), ["damien"]);
  assert.deepEqual(chartValues(week, "clears", true), [2, 1]);
  assert.deepEqual(chartValues(week, "rate", true), [100, 50]);
  assert.deepEqual(chartValues(week, "meso", true), [95_300_000, 46_400_000]);
});

test("Excel has the workbook parts and stores untrusted labels as text", async () => {
  const state = fixture();
  captureHistory(state, start);
  const { byPeriod } = historyAnalysis(historyPeriods(state, "weekly", 1, start), {
    grouping: "boss", terms: [], groupId: "", missed: false,
  });
  const workbook = historyWorkbook(byPeriod, { cycle: "weekly", scope: "=2+2 & <검증>", missed: false });
  const bytes = new Uint8Array(await workbook.arrayBuffer());
  const contents = new TextDecoder().decode(bytes);
  assert.equal(new DataView(bytes.buffer).getUint32(0, true), 0x04034b50);
  assert.match(contents, /기간 요약/);
  assert.match(contents, /보스 상세/);
  assert.match(contents, /보스 변동/);
  assert.match(contents, /t="inlineStr"><is><t xml:space="preserve">=2\+2 &amp; &lt;검증&gt;/);
  assert.match(contents, /<c r="J2" s="2"><v>48900000<\/v>/);
  assert.ok(!contents.includes("<f>"));
});
