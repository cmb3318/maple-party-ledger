import { bosses, period, raidFor } from "./model.js";
import { dropItems } from "./drop-items.js";
import { dropRecords, saveDrop } from "./history-data.js";
import { downloadFile } from "./download.js";

const $ = (id) => document.getElementById(id);
const stamp = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

export function setupDrops({ getState, update, button, el }) {
  const toggle = $("experimentalDrops");
  const dialog = $("dropDialog");
  const form = $("dropForm");
  const character = $("dropCharacter");
  const boss = $("dropBoss");
  const item = $("dropItem");
  const quantity = $("dropQuantity");
  const note = $("dropNote");
  const week = $("dropWeek");
  const status = $("dropStatus");
  const save = $("dropSave");
  const level = $("dropLevel");
  const choices = $("dropChoices");
  let scopedRaid;
  let editing;
  let currentWeek;
  let saving = false;

  for (const entry of bosses) boss.add(new Option(entry.name, entry.name));
  toggle.onchange = () => {
    const enabled = toggle.checked;
    update((state) => { state.experimentalDrops = enabled; });
  };

  function resetEntry() {
    editing = undefined;
    item.value = note.value = "";
    quantity.value = 1;
    save.textContent = "이번 주에 추가";
    $("dropCancel").hidden = true;
    status.textContent = "";
    drawChoices();
  }

  function selectBoss() {
    const selected = bosses.find((entry) => entry.name === boss.value);
    const state = getState();
    const owner = state.parties.find((p) => p.name === character.value);
    level.replaceChildren(new Option("전체 난이도", ""));
    if (selected) {
      for (const difficulty of selected.levels) level.add(new Option(difficulty, difficulty));
      if (owner?.targets.includes(selected.id)) level.value = raidFor(owner, selected, state.squads).level;
    }
    drawChoices();
  }
  boss.onchange = character.onchange = selectBoss;
  level.onchange = drawChoices;

  function drawChoices() {
    const selected = bosses.find((entry) => entry.name === boss.value);
    $("dropPicker").hidden = !selected;
    choices.replaceChildren();
    if (!selected) return;
    $("dropHint").textContent = editing ? "아이템을 고른 뒤 수정 저장" : "클릭해 획득 · 다시 눌러 해제";
    const entries = (getState().history?.weekly?.[currentWeek]?.drops ?? []).filter((entry) =>
      entry.character === character.value && entry.boss === boss.value);
    for (const [name, icon, levels] of dropItems[selected.id]) {
      if (level.value && !levels.split(" ").includes(level.value)) continue;
      const matches = entries.filter((entry) => entry.item === name);
      const count = matches.reduce((sum, entry) => sum + entry.quantity, 0);
      const choice = button("", () => {
        if (editing) {
          item.value = name;
          drawChoices();
          return;
        }
        if (matches.length) {
          const last = matches.at(-1);
          if (last.quantity > 1 || last.note || matches.length > 1) return edit(last);
          return persist(last, true);
        }
        if (!quantity.reportValidity() || !character.reportValidity()) return;
        persist({ character: character.value, boss: boss.value, item: name,
          quantity: quantity.valueAsNumber, note: note.value.trim() });
      }, "drop-choice");
      choice.setAttribute("aria-pressed", String(editing ? item.value === name : count > 0));
      const image = el("img");
      image.src = "/drop-icons/" + icon + ".png";
      image.alt = "";
      choice.append(image, el("span", name));
      if (count) choice.append(el("b", "✓ " + count));
      choices.append(choice);
    }
  }

  function edit(entry) {
    editing = entry.id;
    character.value = entry.character;
    boss.value = entry.boss;
    item.value = entry.item;
    quantity.value = entry.quantity;
    note.value = entry.note;
    save.textContent = "수정 저장";
    $("dropCancel").hidden = false;
    selectBoss();
    status.textContent = "";
    item.focus();
    dialog.scrollTop = 0;
  }

  async function persist(entry, remove = false) {
    if (saving) return;
    saving = true;
    save.disabled = true;
    const key = currentWeek;
    let saved = false;
    try {
      await update((state, now) => {
        if (scopedRaid && !remove && !entry.id) {
          const owner = state.parties.find((p) => p.name === entry.character);
          if (!owner?.targets.includes(scopedRaid.boss.id) ||
              !raidFor(owner, scopedRaid.boss, state.squads, now).done) return;
        }
        saved = saveDrop(state, now, key, entry, remove);
      });
      if (!saved) {
        status.textContent = "주차나 등록 정보가 바뀌었어요. 다시 확인해 주세요.";
        return;
      }
      if (!remove || editing === entry.id) resetEntry();
      if (!remove) week.value = key;
      showList();
      status.textContent = remove ? "기록을 삭제했어요." : entry.character + " · " + entry.item + " 기록 완료";
    } finally {
      saving = false;
      save.disabled = false;
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    if (!item.value.trim()) return item.focus();
    persist({
      id: editing, character: character.value, boss: boss.value,
      item: item.value.trim(), quantity: quantity.valueAsNumber, note: note.value.trim(),
    });
  };
  $("dropCancel").onclick = resetEntry;

  function visibleRecords() {
    const records = dropRecords(getState(), week.value);
    return scopedRaid ? records.filter((entry) =>
      entry.character === scopedRaid.character.name && entry.boss === scopedRaid.boss.name) : records;
  }
  function showList() {
    const state = getState();
    const records = visibleRecords();
    const list = $("dropList");
    list.replaceChildren();
    $("dropExport").disabled = !records.length;
    if (!records.length) list.append(el("li", "이 기간에 기록한 물욕템이 없어요.", "muted"));
    for (const entry of records) {
      const row = el("li");
      const detail = el("div");
      detail.append(
        el("b", entry.character + " · " + entry.item + " × " + entry.quantity),
        el("small", [stamp.format(entry.at), entry.boss, entry.note].filter(Boolean).join(" · "), "muted"),
      );
      row.append(detail);
      if (entry.week === currentWeek) {
        if (state.parties.some((p) => p.name === entry.character))
          row.append(button("수정", () => edit(entry)));
        row.append(button("삭제", () => {
          if (confirm(entry.character + " · " + entry.item + " 기록을 삭제할까요?")) persist(entry, true);
        }));
      }
      list.append(row);
    }
  }
  week.onchange = showList;
  $("dropExport").onclick = async () => {
    const key = week.value;
    const records = visibleRecords();
    try {
      const { dropWorkbook } = await import("./history-xlsx.js");
      downloadFile(dropWorkbook(records), "메이플가계부-물욕템-" + (key || "전체") + ".xlsx");
    } catch {
      status.textContent = "엑셀 파일을 만들지 못했어요. 다시 시도해 주세요.";
    }
  };

  function render(now) {
    const state = getState();
    toggle.checked = Boolean(state.experimentalDrops);
    $("dropMode").hidden = !toggle.checked;
    $("openDrops").hidden = !toggle.checked;
    if (!toggle.checked && dialog.open) dialog.close();
    if (!dialog.open) return;
    if (scopedRaid) {
      const owner = state.parties.find((p) => p.name === scopedRaid.character.name);
      if (!owner?.targets.includes(scopedRaid.boss.id) ||
          !raidFor(owner, scopedRaid.boss, state.squads, now).done) return dialog.close();
    }
    const selected = character.value;
    character.replaceChildren(...state.parties.map((p) => new Option(p.name, p.name)));
    if (selected) character.value = selected;
    form.hidden = !state.parties.length;
    if (form.hidden) status.textContent = "캐릭터를 등록하면 물욕템을 추가할 수 있어요.";
    const before = week.value;
    const key = period("weekly", now).key;
    if (currentWeek && currentWeek !== key) {
      resetEntry();
      status.textContent = "새 주차가 시작됐어요. 지난 기록은 주차 목록에서 볼 수 있어요.";
    }
    const weeks = new Set([key, ...Object.keys(state.history?.weekly ?? {})]);
    week.replaceChildren(new Option("전체 주차", ""), ...[...weeks].sort().reverse().map((date) =>
      new Option((date === key ? "이번 주 · " : "") + date + " 시작", date)));
    if (before && !weeks.has(before)) week.add(new Option(before + " 시작", before));
    week.value = before === currentWeek ? key : before;
    currentWeek = key;
    drawChoices();
    showList();
  }
  function open(name, key = period("weekly").key, raid) {
    if (!getState().experimentalDrops) return;
    scopedRaid = raid;
    character.disabled = boss.disabled = Boolean(raid);
    boss.value = raid?.boss.name ?? "";
    $("dropTitle").textContent = raid ? "물욕템 기재" : "물욕템 기록";
    resetEntry();
    currentWeek = undefined;
    character.replaceChildren();
    dialog.showModal();
    render(Date.now());
    if (name) character.value = name;
    selectBoss();
    week.value = key;
    if (week.selectedIndex < 0) week.add(new Option(key + " 시작", key, false, true));
    showList();
    dialog.scrollTop = 0;
    if (raid) choices.querySelector("button")?.focus({ preventScroll: true });
    else if (name) item.focus();
  }
  $("openDrops").onclick = () => open();
  $("historyDrops").onclick = () => open(null, $("historyPeriod").value);
  function shortcut(name) {
    const records = getState().history?.weekly?.[period("weekly").key]?.drops ?? [];
    const count = records.filter((entry) => entry.character === name).length;
    const control = button("물욕템 " + (count || "+"), () => open(name), "drop-shortcut");
    control.setAttribute("aria-label", name + " 물욕템 기록");
    return control;
  }
  function decorate(control, raid) {
    control.disabled = !raid.done;
    if (!raid.done) {
      control.removeAttribute("aria-haspopup");
      return;
    }
    control.setAttribute("aria-haspopup", "dialog");
    const records = getState().history?.weekly?.[period("weekly").key]?.drops ?? [];
    const count = records.filter((entry) =>
      entry.character === raid.character.name && entry.boss === raid.boss.name).length;
    control.dataset.loot = count ? String(count) : "";
  }
  function openRaid(raid) {
    if (raid.done) open(raid.character.name, period("weekly").key, raid);
  }
  return { render, shortcut, decorate, openRaid };
}
