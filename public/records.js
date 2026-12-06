import { period, plannedRaids, recordClear, undoClear } from "./model.js";
import { paintParty } from "./party-colors.js";

const $ = (id) => document.getElementById(id);
const raidKey = (raid) => raid.character.name + "-" + raid.boss.id;
const time = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function setupRecords({
  getState,
  canRecord,
  undoHistory,
  update,
  button,
  el,
  bossIcon,
  difficultyTag,
  partyName,
  signalRaid,
}) {
  let mode = "open";
  let characterName = "";
  const recentlyChecked = new Set();
  let writing = false;

  async function commit(entries, message, {
    remember = "", automatic = false, shouldApply = () => true,
  } = {}) {
    if (!automatic && (writing || !canRecord())) return;
    if (!automatic) writing = true;
    const changed = [];
    try {
      await update(
        (state, now) => {
          if (!shouldApply()) return;
          const pending = typeof entries === "function" ? entries(state, now) : entries;
          for (const entry of pending) {
            const receipt = recordClear(state, entry, now);
            if (receipt) changed.push(receipt);
          }
          if (remember && changed.length) state.active = remember;
          if (changed.length)
            undoHistory.remember(
              () => undoReceipts(changed),
              () => canRecord() && !writing,
            );
        },
        { checks: true },
      );
    } finally {
      if (!automatic) writing = false;
    }
    if (!changed.length) {
      if (!automatic && canRecord())
        announce(
          "이미 반영됐거나 기록 주기가 바뀌었어요.",
          undoHistory.available,
        );
      return;
    }
    if (automatic || canRecord())
      announce(message(changed.length), undoHistory.available, !automatic);
    return changed;
  }
  function announce(message, undo, focus = true) {
    const inQuick = $("quickDialog").open;
    $("quickNotice").textContent = inQuick ? message : "";
    $("quickUndo").hidden = !inQuick || !undo;
    $("recordToast").hidden = inQuick;
    $("recordMessage").textContent = message;
    $("undoRecord").hidden = !undo;
    if (focus && !inQuick && undo && document.activeElement === document.body)
      $("undoRecord").focus({ preventScroll: true });
  }
  async function undoReceipts(receipts) {
    writing = true;
    let count = 0;
    try {
      await update(
        (state, now) => {
          for (const receipt of receipts) {
            if (undoClear(state, receipt, now)) {
              recentlyChecked.delete(receipt.name + "-" + receipt.bossId);
              count += 1;
            }
          }
        },
        { checks: true },
      );
    } finally {
      writing = false;
    }
    announce(
      count ? "격파 기록을 되돌렸어요." : "이미 변경되어 되돌릴 기록이 없어요.",
      undoHistory.available,
    );
  }
  function toggle(raid, done, periodKey = period(raid.boss.cycle).key) {
    if (writing || !canRecord()) return;
    const key = raidKey(raid);
    if (done && $("quickDialog").open && mode === "open")
      recentlyChecked.add(key);
    if (!done) recentlyChecked.delete(key);
    return commit(
      [
        {
          name: raid.character.name,
          bossId: raid.boss.id,
          periodKey,
          done,
        },
      ],
      () =>
        raid.character.name +
        " · " +
        raid.boss.name +
        (done ? " 격파 기록" : " 체크 해제"),
      { remember: raid.character.name },
    ).then((changed) => {
      if (changed) signalRaid(key);
    });
  }
  function complete(raids, now) {
    if (writing || !canRecord()) return;
    const pending = raids.filter((raid) => !raid.done);
    if (!pending.length) return;
    if ($("quickDialog").open && mode === "open") {
      for (const raid of pending) recentlyChecked.add(raidKey(raid));
    }
    return commit(
      pending.map((raid) => ({
        name: raid.character.name,
        bossId: raid.boss.id,
        periodKey: period(raid.boss.cycle, now).key,
        done: true,
      })),
      (count) => "보스 " + count + "개 격파 완료",
    );
  }

  function applySelection(raids, action, viewedAt) {
    const keys = new Set(raids.map(raidKey));
    const messages = {
      complete: "격파 완료",
      reopen: "미격파로 변경",
      invert: "격파 상태 반전",
    };
    return commit(
      (state, now) => plannedRaids(state, now)
        .filter((raid) => keys.has(raidKey(raid)))
        .map((raid) => ({
          name: raid.character.name,
          bossId: raid.boss.id,
          periodKey: period(raid.boss.cycle, viewedAt).key,
          done: action === "invert" ? !raid.done : action === "complete",
        })),
      (count) => "보스 " + count + "개 " + messages[action],
    );
  }

  function makeQuickRow(raid, now) {
    const label = raid.character.name + " " + raid.boss.name;
    const row = button(
      "",
      () => toggle(raid, !raid.done, displayPeriod),
      "record-row",
    );
    const displayPeriod = period(raid.boss.cycle, now).key;
    row.dataset.quickKey = raidKey(raid);
    row.setAttribute(
      "aria-label",
      label + (raid.done ? " 격파 완료 · 누르면 해제" : " 격파 기록"),
    );
    row.setAttribute("aria-pressed", raid.done);
    paintParty(row, raid.squad);
    const details = el("span", "", "record-copy");
    const title = el("span", "", "record-title");
    title.append(el("strong", raid.boss.name), " ", difficultyTag(raid.level));
    const showName = !characterName ? raid.character.name + " · " : "";
    const monthly = raid.boss.cycle === "monthly" ? " · 월간" : "";
    details.append(
      title,
      el("small", showName + raid.size + "인 · " + partyName(raid) + monthly),
    );
    const recorded = raid.recorded;
    if (mode === "done" && Number.isFinite(recorded?.at)) {
      details.append(
        el(
          "small",
          (recorded.source === "nexon" ? "넥슨 확인 " : "체크 ") +
            time.format(recorded.at),
        ),
      );
    }
    row.append(
      bossIcon(raid.boss),
      details,
      el("span", raid.done ? "✓ 완료" : "○ 격파", "record-mark"),
    );
    return row;
  }
  function render(raids, now = Date.now()) {
    const remaining = raids.filter((raid) => !raid.done).length;
    $("mobileRemaining").textContent = raids.length
      ? "남은 보스 " + remaining + "개"
      : "격파 기록 수첩";
    if (!$("quickDialog").open) return;
    const active = document.activeElement;
    const focus = active?.dataset.quickKey;
    const selector = $("quickCharacter");
    const roster = getState().parties;
    if (!roster.some((item) => item.name === characterName)) characterName = "";
    const entries = roster.map((character) => {
      const todo = raids.filter(
        (raid) => raid.character.name === character.name && !raid.done,
      ).length;
      return new Option(character.name + " · 남은 " + todo, character.name);
    });
    selector.replaceChildren(new Option("전체 캐릭터", ""), ...entries);
    selector.value = characterName;
    const scoped = characterName
      ? raids.filter((raid) => raid.character.name === characterName)
      : raids;
    const done = scoped.filter((raid) => raid.done).length;
    $("quickProgress").textContent = done + "/" + scoped.length;
    $("quickOpen").setAttribute("aria-pressed", mode === "open");
    $("quickDone").setAttribute("aria-pressed", mode === "done");
    const list = $("quickList");
    const rows =
      mode === "done"
        ? scoped
            .filter((raid) => raid.done)
            .sort((a, b) => (b.recorded?.at ?? 0) - (a.recorded?.at ?? 0))
        : scoped.filter(
            (raid) => !raid.done || recentlyChecked.has(raidKey(raid)),
          );
    list.replaceChildren();
    if (!rows.length) {
      const detail = !scoped.length
        ? "캐릭터 카드의 보스 편집에서 갈 보스를 추가하세요."
        : mode === "open"
          ? "남은 보스가 없어요."
          : "아직 격파한 보스가 없어요.";
      list.append(el("p", detail, "quick-empty"));
    }
    const completeShown = $("quickComplete");
    completeShown.hidden = mode === "done";
    completeShown.disabled = done === scoped.length;
    completeShown.onclick = () => complete(rows, now);
    for (const raid of rows) list.append(makeQuickRow(raid, now));
    if (focus) {
      const focused = list.querySelector(
        '[data-quick-key="' + CSS.escape(focus) + '"]',
      );
      (focused || (mode === "done" ? $("quickDone") : $("quickOpen"))).focus({
        preventScroll: true,
      });
    }
  }

  function snapshot() {
    return plannedRaids(getState());
  }
  function open() {
    if (!canRecord() || $("quickDialog").open) return;
    mode = "open";
    const raids = snapshot();
    const active = getState().active;
    characterName = raids.some((raid) => raid.character.name === active)
      ? active
      : raids.find((raid) => !raid.done)?.character.name || "";
    recentlyChecked.clear();
    $("recordToast").hidden = true;
    $("quickNotice").textContent = "";
    $("quickUndo").hidden = !undoHistory.available;
    $("quickDialog").showModal();
    render(raids);
    $("quickList").scrollTop = 0;
  }
  function changeView(next) {
    mode = next;
    recentlyChecked.clear();
    render(snapshot());
    $("quickList").scrollTop = 0;
  }
  $("mobileQuick").onclick = open;
  $("quickDialog").addEventListener("close", () => {
    if (location.hash === "#record")
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search,
      );
  });
  $("quickCharacter").onchange = () => {
    characterName = $("quickCharacter").value;
    changeView(mode);
  };
  $("quickOpen").onclick = () => changeView("open");
  $("quickDone").onclick = () => changeView("done");
  $("quickUndo").onclick = $("undoRecord").onclick = () => undoHistory.undo();
  $("dismissRecord").onclick = () => {
    $("recordToast").hidden = true;
  };

  function applyScheduler(entries, options) {
    if (!options?.automatic && mode === "open")
      entries.forEach((entry) => recentlyChecked.add(entry.name + "-" + entry.bossId));
    return commit(
      entries,
      (count) => "넥슨 스케줄러 격파 " + count + "건을 반영했어요.",
      options,
    );
  }
  return { announce, applyScheduler, applySelection, complete, open, render, toggle };
}
