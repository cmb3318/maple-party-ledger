import assert from "node:assert/strict";
import test from "node:test";
import { summarizeRaidSelection } from "../public/raid-selection.js";
import { newParty, period, plannedRaids } from "../public/model.js";

test("selection previews separate weekly and monthly gains and losses at each raid's share", () => {
  const now = Date.parse("2026-12-07T09:00:00Z");
  const first = newParty("단풍이");
  const second = newParty("버섯이");
  first.targets = ["lotus", "blackmage"];
  second.targets = ["lotus", "blackmage"];
  first.settings.lotus = { level: "익스트림", size: 2 };
  first.settings.blackmage = { level: "익스트림", size: 3 };
  first.clears.lotus = period("weekly", now).key;
  second.clears.blackmage = period("monthly", now).key;

  const raids = plannedRaids({ parties: [first, second], squads: [] }, now);
  const [lotus, mage, otherLotus, otherMage] = raids;
  assert.deepEqual(summarizeRaidSelection(raids), {
    pending: 2,
    cleared: 2,
    weekly: { gain: otherLotus.value, loss: lotus.value },
    monthly: { gain: mage.value, loss: otherMage.value },
  });
  assert.equal(lotus.value, 272_500_000);
  assert.equal(mage.value, 1_893_333_333);
});

test("an empty selection offers no record changes or earnings preview", () => {
  assert.deepEqual(summarizeRaidSelection([]), {
    pending: 0,
    cleared: 0,
    weekly: { gain: 0, loss: 0 },
    monthly: { gain: 0, loss: 0 },
  });
});
