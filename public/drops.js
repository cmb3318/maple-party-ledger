import { bosses, period } from "./model.js";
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
    item.value = note.value = boss.value = "";
    quantity.value = 1;
    save.textContent = "이번 주에 추가";
    $("dropCancel").hidden = true;
    status.textContent = "";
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
      await update((state, now) => { saved = saveDrop(state, now, key, entry, remove); });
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

  function showList() {
    const state = getState();
    const records = dropRecords(state, week.value);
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
    const records = dropRecords(getState(), key);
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
    $("openDrops").hidden = !toggle.checked;
    if (!toggle.checked && dialog.open) dialog.close();
    if (!dialog.open) return;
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
    showList();
  }
  function open(name, key = period("weekly").key) {
    if (!getState().experimentalDrops) return;
    resetEntry();
    currentWeek = undefined;
    character.replaceChildren();
    dialog.showModal();
    render(Date.now());
    if (name) character.value = name;
    week.value = key;
    if (week.selectedIndex < 0) week.add(new Option(key + " 시작", key, false, true));
    showList();
    dialog.scrollTop = 0;
    if (name) item.focus();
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
  return { render, shortcut };
}
