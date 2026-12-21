import { createTreemap } from "./treemap.js";
import { createTileBoard } from "./tile-board.js";
import { raidTreemap } from "./treemap-data.js";
import { setupBulk } from "./bulk.js";
import { setupBoardMotion } from "./board-motion.js";
import { setupLayoutMotion } from "./layout-motion.js";
import { setupRaidSelection } from "./raid-selection.js";
import { setupUiSound } from "./ui-sound.js";
import { setupCardOrder } from "./card-order.js";
import { bossIcon, portrait } from "./raid-images.js";
import { setupRecords } from "./records.js";
import { captureHistory } from "./history-data.js";
import { setupHistory } from "./history-view.js";
import { setupDrops } from "./drops.js";
import { attachDropBadges, renderDropBadges, setupDropTooltip } from "./drop-badges.js";
import { setupSettingsTransfer } from "./settings-transfer-view.js";
import { setupSchedulerImport } from "./scheduler-import-view.js";
import { setupSchedulerSync } from "./scheduler-sync-view.js";
import { mergeProfiles } from "./scheduler.js";
import { setupNexonOpenId } from "./nexon-open-id.js";
import { setupEarningsMotion } from "./earnings-motion.js";
import { formatMeso } from "./meso-format.js";
import {
  bosses,
  bossViewOrder,
  newParty,
  period,
  plannedRaids,
  raidFor,
  totals,
  storageKey,
  readState,
  reorderCard,
  undoCardOrder,
  validName,
} from "./model.js";
import { maxPlayers, share, priceDate, minimumPrice } from "./crystals.js";
import {
  palette,
  paintParty,
  partyColor,
  nextPartyColor,
} from "./party-colors.js";
const $ = (id) => document.getElementById(id);
function el(tag, text = "", cls = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
let temporary = false;
function warn(text) {
  $("warning").hidden = false;
  $("warning").textContent = text;
}
function load() {
  try {
    return readState(localStorage.getItem(storageKey));
  } catch {
    temporary = true;
    warn(
      "저장 기록을 읽을 수 없어 이번 창에서만 기록해요. 기존 저장 내용은 보존돼요.",
    );
    return readState(null);
  }
}
let state = load();
let activeTab = "characters";
let mode = "characters";
let layout = "list";
let shownVisualRaids = [];
let interaction = "check";
let busy = false;
const soloKey = "solo";
const folded = new Set([soloKey]);
const boardCards = new Map();
const board = $("board");
const tileBoard = $("tileBoard");
const treemapBoard = $("treemapBoard");
const treemap = createTreemap(treemapBoard, {
  formatMeso,
  onToggleBoss: toggleVisualRaid,
  onZoomChange: refreshVisualScope,
});
const tiles = createTileBoard(tileBoard, {
  formatMeso,
  onToggleBoss: toggleVisualRaid,
  beforeZoom: () => boardMotion.capture(!reduceMotion.matches),
  onZoomChange(nodes, before) {
    refreshVisualScope(nodes);
    boardMotion.play(before);
  },
});
function toggleVisualRaid({ raid }) {
  if (!raid) return;
  if (interaction === "drops") return drops.openRaid(raid);
  if (interaction === "settings") openRaid(raid);
  else records.toggle(raid, !raid.done, period(raid.boss.cycle, selectionTime).key);
}
function visibleRaids(nodes) {
  return nodes.flatMap((node) => node.raid ? [node.raid] : visibleRaids(node.children ?? []));
}
function refreshVisualScope(nodes) {
  selection.interrupt();
  shownVisualRaids = visibleRaids(nodes);
  refreshBoardActions(selectionTime);
}
function resetLayoutZoom() {
  if (layout === "tiles") tiles.resetZoom();
  else if (layout === "treemap") treemap.resetZoom();
}
function tileOrder(raids) {
  if (mode === "characters") return raids;
  if (mode === "bosses") {
    const order = new Map(bossViewOrder(state).map((boss, index) => [boss.id, index]));
    return [...raids].sort((a, b) => order.get(a.boss.id) - order.get(b.boss.id));
  }
  const order = new Map(state.squads.map((squad, index) => [squad.id, index]));
  const rank = (raid) => order.get(raid.squad?.id) ?? order.size + Number(raid.size === 1);
  return [...raids].sort((a, b) => rank(a) - rank(b));
}
const undoActions = [];
let undoing = false;
const undoHistory = {
  remember(run, allowed = () => true) {
    undoActions.push({ run, allowed });
    if (undoActions.length > 30) undoActions.shift();
  },
  get available() {
    return undoActions.at(-1)?.allowed() ?? false;
  },
  async undo() {
    if (undoing || !this.available) return;
    undoing = true;
    try {
      await undoActions.pop().run();
    } finally {
      undoing = false;
    }
  },
};
const cardOrder = setupCardOrder(board, (id, targetId) =>
  changeCardOrder(mode, id, targetId),
);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const layoutMotion = setupLayoutMotion(board, treemapBoard, tileBoard, reduceMotion);
const raidViews = $("raidViews");
const hideDropTooltip = setupDropTooltip(raidViews);
const boardMotion = setupBoardMotion(raidViews);
let selectionTime;
const sound = setupUiSound($("toggleUiSound"), $("soundVolume"), $("soundPercent"));
const selection = setupRaidSelection(raidViews, $("raidSelection"), $("startRaidSelection"), {
  apply: (raids, action) => records.applySelection(raids, action, selectionTime),
  sound,
  preview: ({ weekly, monthly }) => {
    earningsMotion.weekly.preview(weekly);
    earningsMotion.monthly.preview(monthly);
  },
});
const selectedParties = new Set();

let lastPeriod = "";
let lastHistoryDay = "";
let resetTimer;
const dateFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
});
function withLatestState(apply) {
  const locked = () => {
    if (!temporary) {
      const fresh = load();
      if (!temporary) state = fresh;
    }
    return apply(Date.now());
  };
  return navigator.locks ? navigator.locks.request(storageKey, locked) : Promise.resolve(locked());
}
function saveState() {
  if (temporary) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    temporary = true;
    warn("브라우저에 저장할 수 없어요. 이번 창의 새 기록은 기록/분석에서 내보낼 수 있어요.");
  }
}
function update(change, { checks = false } = {}) {
  return withLatestState((now) => {
    if (!state.history) captureHistory(state, now);
    const before = checks ? totals(plannedRaids(state, now)) : null;
    change(state, now);
    captureHistory(state, now);
    saveState();
    render({
      previousEarnings: before,
      animateVisibility: activeTab === "loot" || (checks && $("hideDone").checked),
      justCleared: checks,
    });
  });
}
async function changeCardOrder(view, id, targetId) {
  const label = { characters: "캐릭터", squads: "파티", bosses: "보스" }[view];
  let changed = false;
  await update((fresh) => {
    const change = reorderCard(fresh, view, id, targetId);
    if (!change) return;
    changed = true;
    undoHistory.remember(async () => {
      let restored = false;
      await update((current) => {
        restored = undoCardOrder(current, view, change);
      });
      records.announce(
        restored
          ? label + " 순서를 되돌렸어요."
          : label + " 목록이 바뀌어서 되돌릴 수 없어요.",
        undoHistory.available,
      );
    });
  });
  if (changed) records.announce(label + " 순서를 저장했어요.", true);
}
function addProfile(name, profile) {
  return update((s) => {
    let p = s.parties.find(
      (item) => item.name.toLowerCase() === name.toLowerCase(),
    );
    if (!p) {
      p = newParty(name);
      s.parties.push(p);
    }
    if (profile) p.profile = profile;
    s.active = p.name;
    activeTab = "characters";
  });
}
function inputName() {
  const input = $("nickname");
  const name = input.value.trim().normalize("NFC");
  input.setCustomValidity(
    validName(name) ? "" : "한글, 영문, 숫자 2~12자로 입력해 주세요.",
  );
  if (!input.reportValidity()) return "";
  return name;
}
$("nickname").oninput = () => {
  $("nickname").setCustomValidity("");
  $("lookupMsg").textContent = "";
};
$("manual").onclick = async () => {
  const name = inputName();
  if (!name) return;
  await addProfile(name, null);
  $("characterDialog").close();
  $("nickname").value = "";
};
$("add").onsubmit = async (event) => {
  event.preventDefault();
  const name = inputName();
  if (!name || busy) return;
  busy = true;
  for (const id of ["lookup", "manual", "nickname"]) $(id).disabled = true;
  $("lookupMsg").textContent = "넥슨에서 캐릭터를 찾고 있어요…";
  try {
    const response = await fetch(
      "/api/character?" + new URLSearchParams({ name }),
      { signal: AbortSignal.timeout(12000) },
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "조회에 실패했어요.");
    if (!validName(data.name))
      throw new Error("캐릭터 정보를 확인할 수 없어요.");
    await addProfile(data.name, data);
    $("nickname").value = "";
    $("characterDialog").close();
  } catch (err) {
    $("lookupMsg").textContent =
      err instanceof SyntaxError ||
      err instanceof TypeError ||
      err.name === "TimeoutError"
        ? "서버에 연결할 수 없어요. 이름으로 직접 추가할 수 있어요."
        : err.message;
  } finally {
    busy = false;
    for (const id of ["lookup", "manual", "nickname"]) $(id).disabled = false;
  }
};

const number = new Intl.NumberFormat("ko-KR");
const earningsMotion = {
  weekly: setupEarningsMotion($("weeklyProgress").parentElement, { reduceMotion }),
  monthly: setupEarningsMotion($("monthlyProgress").parentElement, { reduceMotion }),
};
const earningsDock = document.querySelector(".earnings");
const earningsHeader = document.querySelector(".top");
const earningsStack = earningsDock.parentElement;
let expandedGaugeHeight = 0;
let compactGaugeHeight = 0;
let gaugeGap = 0;
let gaugeFrame = null;
function measureEarningsHeader() {
  const headerHeight = earningsHeader.getBoundingClientRect().height;
  earningsDock.classList.remove("is-compact");
  earningsDock.style.removeProperty("--gauge-height");
  earningsDock.style.removeProperty("--gauge-gap");
  gaugeGap = parseFloat(getComputedStyle(earningsDock).marginBlockStart);
  expandedGaugeHeight = Math.ceil(earningsDock.getBoundingClientRect().height) + 8;
  compactGaugeHeight = headerHeight - 5.44;
  earningsStack.style.setProperty("--mast-height", headerHeight + "px");
  earningsStack.style.setProperty("--gauge-reserve", expandedGaugeHeight + gaugeGap + "px");
  document.documentElement.style.setProperty("--ledger-scroll-padding", headerHeight + compactGaugeHeight + 6 + "px");
  updateEarningsDock();
}
function updateEarningsDock() {
  const progress = Math.min(1, Math.max(0, window.scrollY / 64));
  earningsDock.classList.toggle("is-compact", progress >= 0.4);
  earningsDock.style.setProperty("--gauge-height",
    (expandedGaugeHeight + (compactGaugeHeight - expandedGaugeHeight) * progress) + "px");
  earningsDock.style.setProperty("--gauge-gap", gaugeGap * (1 - progress) + "px");
}
window.addEventListener("scroll", () => {
  if (gaugeFrame !== null) return;
  gaugeFrame = requestAnimationFrame(() => {
    gaugeFrame = null;
    updateEarningsDock();
  });
}, { passive: true });
window.addEventListener("pageshow", measureEarningsHeader);
measureEarningsHeader();
if (typeof ResizeObserver === "function") new ResizeObserver(measureEarningsHeader).observe(earningsHeader);
document.fonts?.ready.then(measureEarningsHeader);
const meso = (n) => number.format(n) + " 메소";
const raidKey = ({ character, boss }) => character.name + "-" + boss.id;
const cycleName = (cycle) => (cycle === "monthly" ? "월간" : "주간");
const partyName = (raid) =>
  raid.squad?.name || (raid.size === 1 ? "솔로" : "파티 미지정");
function button(text, handler, cls = "") {
  const node = el("button", text, cls);
  node.type = "button";
  node.onclick = handler;
  return node;
}
function openCharacter(name = "") {
  $("nickname").value = name;
  $("nickname").setCustomValidity("");
  $("lookupMsg").textContent = "";
  $("characterDialog").showModal();
}
function difficultyTag(level) {
  const tag = el("span", level, "difficulty");
  tag.dataset.level = level;
  return tag;
}
function raidRow(raid, grouping, now) {
  const { boss, character, level, size, value, done, note, squad } = raid;
  const key = raidKey(raid);
  const motionKey = grouping + "-raid-" + key;
  const title = grouping === "bosses" ? character.name : boss.name;
  const name = el("b", title);
  name.title = title;
  if (interaction !== "settings") {
    const recording = interaction === "drops";
    const displayed = period(boss.cycle, now).key;
    const line = button(
      "",
      () => recording ? drops.openRaid(raid) : records.toggle(raid, !done, displayed),
      "raid-row check-row" + (done && !recording ? " cleared" : ""),
    );
    paintParty(line, squad);
    line.dataset.raid = key;
    line.dataset.motionKey = motionKey;
    line.dataset.focus = "check-" + key;
    if (recording) drops.decorate(line, raid);
    else line.setAttribute("aria-pressed", done);
    line.setAttribute(
      "aria-label",
      [
        character.name,
        level,
        boss.name,
        partyName(raid),
        size + "인",
        note,
        formatMeso(value),
        recording && (done ? "물욕템 기재" : "미격파"),
      ]
        .filter(Boolean)
        .join(" · "),
    );
    const mark = el("span", recording ? (line.dataset.loot || (done ? "+" : "")) : done ? "✓" : "", "check-mark");
    mark.setAttribute("aria-hidden", "true");
    const identity = el("span", "", "check-identity");
    const titleLine = el("span", "", "raid-title");
    const levelTag = difficultyTag(level);
    levelTag.dataset.motionField = "level";
    titleLine.append(name, " ", levelTag);
    identity.append(
      grouping === "bosses" ? portrait(character) : bossIcon(boss),
      titleLine,
    );
    const details = el("span", "", "check-details");
    const partyTag = el("span", partyName(raid), "raid-party");
    partyTag.dataset.motionField = "party";
    const sizeTag = el("span", size + "인");
    sizeTag.dataset.motionField = "size";
    details.append(partyTag, sizeTag);
    line.append(mark, identity, details, el("span", formatMeso(value), "value"));
    if (raid.drops) renderDropBadges(details, raid);
    if (note) line.append(el("span", note, "raid-note"));
    return line;
  }
  const line = el("div", "", "raid-row setup-row");
  paintParty(line, squad);
  line.dataset.raid = key;
  line.dataset.motionKey = motionKey;
  const identity = el("span", "", "raid-identity");
  identity.append(
    grouping === "bosses" ? portrait(character) : bossIcon(boss),
    name,
  );
  const controls = el("div", "", "raid-controls");
  function select(field, label, choices, selected, change) {
    const control = el("select", "", "quick-" + field);
    control.setAttribute(
      "aria-label",
      character.name + " " + boss.name + " " + label,
    );
    control.dataset.focus = field + "-" + key;
    control.dataset.motionField = field;
    addOptions(control, choices);
    control.value = selected;
    if (field === "level") control.dataset.level = selected;
    control.onchange = async () => {
      const value = control.value;
      await update((freshState) => {
        const fresh = freshState.parties.find(
          (item) => item.name === character.name,
        );
        if (!fresh?.targets.includes(boss.id)) return;
        const current = raidFor(fresh, boss, freshState.squads);
        const patch = change(value, current, freshState.squads);
        fresh.settings[boss.id] = { ...fresh.settings[boss.id], ...patch };
      });
      signalRaid(key);
    };
    return control;
  }
  controls.append(
    select(
      "level",
      "난이도",
      boss.levels.map((item) => [item, item]),
      level,
      (level, current) => ({
        level,
        size: Math.min(current.size, maxPlayers(boss, level)),
      }),
    ),
    select(
      "party",
      "파티",
      [
        [size === 1 && !squad ? "솔로" : "파티 미지정", ""],
        ...state.squads.map((item) => [item.name, item.id]),
      ],
      squad?.id || "",
      (id, current, squads) => {
        const picked = squads.find((item) => item.id === id);
        return {
          squadId: picked?.id || "",
          size: Math.min(picked?.size ?? 1, maxPlayers(boss, current.level)),
        };
      },
    ),
    select(
      "size",
      "인원",
      sizeOptions(maxPlayers(boss, level)),
      String(size),
      (size) => ({ size: Number(size) }),
    ),
  );
  const edit = button(
    note ? "메모 ●" : "메모",
    () => openRaid(raid),
    "quick-note",
  );
  edit.setAttribute(
    "aria-label",
    character.name + " " + boss.name + " 메모 및 상세 설정",
  );
  if (note) edit.title = note;
  edit.dataset.focus = "raid-" + key;
  line.append(identity, controls, el("span", formatMeso(value), "value"), edit);
  if (note) line.append(el("small", note, "raid-note"));
  return line;
}
function signalRaid(key) {
  document
    .querySelector('[data-raid="' + CSS.escape(key) + '"]')
    ?.classList.add("signal");
}
function miniTotal(raids) {
  const { weekly, monthly } = totals(raids);
  const node = el("div", "", "mini-total");
  if (weekly.count) node.append(el("span", "주간 " + formatMeso(weekly.planned)));
  if (monthly.count) node.append(el("span", "월간 " + formatMeso(monthly.planned)));
  return node;
}
function collapsible(
  card,
  { key, name, subtitle, icon, actions, raids, now, orderId },
) {
  const heading = el("h2");
  const toggle = button(
    "",
    () => {
      selection.interrupt();
      setOpen(folded.has(key), true);
      refreshBoardActions(now);
    },
    "card-toggle",
  );
  const copy = el("span", "", "card-copy");
  copy.append(el("span", name, "card-name"));
  if (subtitle) copy.append(el("span", subtitle, "card-subtitle"));
  const chevron = el("span", "", "card-chevron");
  chevron.setAttribute("aria-hidden", "true");
  if (icon) toggle.append(icon);
  toggle.append(copy, chevron);
  toggle.dataset.focus = "fold-" + key;
  heading.append(toggle);

  const header = el("header", "", "card-head");
  header.dataset.motionKey = "header-" + key;
  const body = el("div", "", "card-content");
  body.id = "card-content-" + encodeURIComponent(key);
  toggle.setAttribute("aria-controls", body.id);
  header.append(heading);
  if (interaction === "check" && raids.length) {
    const cleared = raids.filter((raid) => raid.done).length;
    const progress = el("span", cleared + "/" + raids.length, "card-progress");
    progress.title = raids.length + "개 중 " + cleared + "개 격파";
    header.append(progress);
  }
  if (orderId) {
    card.dataset.orderId = orderId;
    actions ??= el("div", "", "card-controls");
    const grip = el("button", "", "card-grip");
    grip.type = "button";
    grip.title = "드래그 또는 방향키로 순서 바꾸기";
    grip.setAttribute("aria-label", name + " 순서 바꾸기");
    grip.setAttribute("aria-description", grip.title);
    grip.dataset.focus = "order-" + key;
    actions.append(grip);
  }
  if (actions?.childElementCount) header.append(actions);
  card.dataset.cardKey = key;
  card.dataset.motionKey = "card-" + key;
  card.append(header, body);

  let animation;
  function setOpen(open, animate = false) {
    const moving = animate && !reduceMotion.matches;
    const from = moving ? body.getBoundingClientRect().height : 0;
    animation?.cancel();
    if (open) folded.delete(key);
    else folded.add(key);
    toggle.setAttribute("aria-expanded", open);
    toggle.setAttribute("aria-label", name + (open ? " 접기" : " 펼치기"));
    body.inert = !open;
    body.classList.remove("fold-motion");
    if (!moving) {
      body.hidden = !open;
      return;
    }
    body.hidden = false;
    body.classList.add("fold-motion");
    const to = open ? body.getBoundingClientRect().height : 0;
    const duration = Math.min(260, 135 + Math.abs(to - from) * 0.23);
    const motion = body.animate(
      [{ height: from + "px" }, { height: to + "px" }],
      { duration, easing: "cubic-bezier(.22, .7, .3, 1)", fill: "both" },
    );
    animation = motion;
    motion.onfinish = () => {
      if (animation !== motion) return;
      body.hidden = !open;
      body.classList.remove("fold-motion");
      motion.cancel();
      animation = undefined;
    };
  }
  boardCards.set(key, { raids, setOpen });
  setOpen(!folded.has(key));
  return body;
}
function characterCard(character, raids, now, sortable, suffix = "") {
  const card = el("article", "", "card character");
  const key = "character-" + character.name + suffix;
  const meta = character.profile;
  const subtitle = meta
    ? [meta.world, meta.job, meta.level && "Lv. " + meta.level]
        .filter(Boolean)
        .join(" · ")
    : "직접 등록";
  const controls = el("div", "", "card-controls");
  if (interaction === "settings") {
    const edit = button("보스 편집", () => bulk.open(character.name));
    edit.setAttribute("aria-label", character.name + " 보스 편집");
    const more = el("details", "", "more");
    const menu = el("summary", "관리");
    const menuBody = el("div", "", "menu");
    menuBody.append(
      button("프로필 다시 조회", () => openCharacter(character.name)),
      button(
        "캐릭터 삭제",
        () => {
          if (confirm(character.name + " 캐릭터의 보스 기록을 삭제할까요?"))
            update((s) => {
              s.parties = s.parties.filter(
                (item) => item.name !== character.name,
              );
            });
        },
        "danger",
      ),
    );
    more.append(menu, menuBody);
    controls.append(edit, more);
  }
  const body = collapsible(card, {
    key,
    name: character.name,
    subtitle,
    icon: portrait(character),
    actions: controls,
    raids,
    now,
    orderId: sortable ? character.name : "",
  });
  const total = miniTotal(raids);
  if (state.experimentalDrops) total.append(drops.shortcut(character.name));
  body.append(total);
  if (!raids.length)
    body.append(el("p", "설정 모드에서 갈 보스를 골라 주세요.", "empty"));
  for (const cycle of ["weekly", "monthly"]) {
    const list = raids.filter((raid) => raid.boss.cycle === cycle);
    if (!list.length) continue;
    const cleared = list.filter((raid) => raid.done).length;
    const heading = el(
      "h3",
      cycleName(cycle) + " · " + cleared + "/" + list.length,
      "section-title",
    );
    heading.dataset.motionKey = "cycle-" + key + "-" + cycle;
    body.append(heading);
    list.forEach((raid) => body.append(raidRow(raid, "characters", now)));
  }
  return card;
}
function bossGroup(boss, raids, now, sortable) {
  const group = el("article", "", "card group boss-card");
  const body = collapsible(group, {
    key: "boss-" + boss.id,
    name: boss.name,
    subtitle: cycleName(boss.cycle),
    icon: bossIcon(boss),
    raids,
    now,
    orderId: sortable ? boss.id : "",
  });
  body.append(miniTotal(raids));
  raids.forEach((raid) => body.append(raidRow(raid, "bosses", now)));
  return group;
}
function squadCardKey(squad, label) {
  return !squad && label === "솔로" ? soloKey : "squad-" + (squad?.id || label);
}
function squadGroup(squad, label, raids, now, sortable = false, suffix = "") {
  const solo = !squad && label === "솔로";
  const group = el(
    solo ? "section" : "article",
    "",
    solo ? "card solo-card" : "card group",
  );
  const key = squadCardKey(squad, label) + suffix;
  paintParty(group, squad);
  const bossesInSquad = bosses.filter((boss) =>
    raids.some((raid) => raid.boss === boss),
  );
  const summary = solo
    ? new Set(raids.map((raid) => raid.character)).size +
      "캐릭터 · " +
      raids.length +
      "개 보스"
    : bossesInSquad.length
      ? bossesInSquad.map((boss) => boss.name).join(" · ")
      : "배정된 보스 없음";
  const controls = el("div", "", "card-controls");
  if (squad && interaction === "settings") {
    const edit = button("파티 편집", () => openSquad(squad));
    edit.setAttribute("aria-label", squad.name + " 편집");
    controls.append(edit);
  }
  const body = collapsible(group, {
    key,
    name: label,
    subtitle: summary,
    actions: controls,
    raids,
    now,
    orderId: sortable ? squad.id : "",
  });
  body.append(miniTotal(raids));
  if (squad?.note) body.append(el("p", squad.note, "group-note"));
  if (squad && !raids.length)
    body.append(
      el("p", "설정 모드의 보스 일괄 편집에서 이 파티를 배정하세요.", "empty"),
    );
  const roster = el("div", "", "squad-roster");
  for (const character of state.parties) {
    const list = raids.filter((raid) => raid.character === character);
    if (!list.length) continue;
    const section = el("section", "", "squad-character");
    const heading = el("div", "", "squad-character-head");
    const memberKey = "member-" + key + "-" + character.name;
    section.dataset.clearScope = memberKey;
    heading.dataset.motionKey = memberKey;
    heading.append(
      portrait(character),
      el("h3", character.name),
      el(
        "span",
        list.filter((raid) => raid.done).length + "/" + list.length,
        "squad-progress",
      ),
    );
    section.append(heading);
    list.forEach((raid) => section.append(raidRow(raid, "squads", now)));
    roster.append(section);
  }
  body.append(roster);
  return group;
}
function markClearedScopes(raids, separateMonthly) {
  const complete = new Map();
  function count(key, done) {
    complete.set(key, (complete.get(key) ?? true) && done);
  }
  for (const raid of raids) {
    const { boss, character, squad, done } = raid;
    const suffix = separateMonthly && boss.cycle === "monthly" ? "-cycle-monthly" : "";
    if (mode === "characters") count("character-" + character.name + suffix, done);
    else if (mode === "bosses") count("boss-" + boss.id, done);
    else {
      const key = squadCardKey(squad, partyName(raid)) + suffix;
      count(key, done);
      count("member-" + key + "-" + character.name, done);
    }
  }
  for (const node of board.querySelectorAll(
    "[data-card-key], [data-clear-scope]",
  )) {
    if (complete.get(node.dataset.cardKey || node.dataset.clearScope))
      node.classList.add("scope-cleared");
  }
}
const boardClasses = {
  characters: "character-grid",
  squads: "squad-board",
  bosses: "group-grid",
};
function appendListCards(target, visible, now, {
  terms, hideDone, filtering, showEmptyGroups = true, suffix = "",
}) {
  if (mode === "characters") {
    const shownCharacters = [];
    for (const character of state.parties) {
      const list = visible.filter((raid) => raid.character === character);
      const matchingName =
        activeTab !== "loot" && !selectedParties.size &&
        !hideDone &&
        terms.length &&
        terms.every((term) => character.name.toLowerCase().includes(term));
      if (list.length || (showEmptyGroups && (!filtering || matchingName)))
        shownCharacters.push({ character, list });
    }
    for (const { character, list } of shownCharacters) {
      target.append(
        characterCard(character, list, now, shownCharacters.length > 1, suffix),
      );
    }
  } else if (mode === "squads") {
    const parties = el("div", "", "group-grid");
    const shownSquads = state.squads
      .map((squad) => ({
        squad,
        list: visible.filter((raid) => raid.squad === squad),
      }))
      .filter(
        ({ squad, list }) =>
          list.length ||
          (showEmptyGroups && (!filtering ||
          (!hideDone && !terms.length && selectedParties.has(squad.id)))),
      );
    for (const { squad, list } of shownSquads) {
      parties.append(
        squadGroup(squad, squad.name, list, now, shownSquads.length > 1, suffix),
      );
    }
    const unassigned = visible.filter((raid) => !raid.squad && raid.size > 1);
    if (unassigned.length)
      parties.append(squadGroup(null, "파티 미지정", unassigned, now, false, suffix));
    if (parties.childElementCount) target.append(parties);
    const solo = visible.filter((raid) => !raid.squad && raid.size === 1);
    if (solo.length) target.append(squadGroup(null, "솔로", solo, now, false, suffix));
  } else {
    const shownBosses = bossViewOrder(state)
      .map((boss) => ({
        boss,
        list: visible.filter((raid) => raid.boss === boss),
      }))
      .filter(({ list }) => list.length);
    for (const { boss, list } of shownBosses) {
      target.append(bossGroup(boss, list, now, shownBosses.length > 1));
    }
  }
}
function render({
  previousEarnings,
  animateVisibility = false,
  justCleared = false,
  morphControls = false,
  layoutTransition = false,
  regroupMap = false,
  separatePeriods = false,
} = {}) {
  layoutMotion.finish();
  hideDropTooltip();
  cardOrder.reset();
  selection.interrupt();
  const previous = boardMotion.capture(
    (animateVisibility || morphControls || separatePeriods) && !reduceMotion.matches,
    { morphControls, separatePeriods },
  );
  if ((previous && separatePeriods) || regroupMap) raidViews.classList.add("period-motion");
  const now = Date.now();
  boardCards.clear();
  if (!state.experimentalDrops && interaction === "drops") interaction = "check";
  if (!state.experimentalDrops && activeTab === "loot") activeTab = "characters";
  $("lootTab").hidden = !state.experimentalDrops;
  const lootOnly = activeTab === "loot";
  mode = lootOnly ? "characters" : activeTab;
  document.body.dataset.interaction = interaction;
  $("dropGuide").hidden = interaction !== "drops";
  document.querySelectorAll("[data-settings-only]").forEach((node) => {
    node.hidden = interaction !== "settings";
  });
  document.querySelectorAll("[data-check-only]").forEach((node) => {
    node.hidden = interaction !== "check";
  });
  for (const control of $("interactionModes").children)
    control.setAttribute(
      "aria-pressed",
      control.dataset.interaction === interaction,
    );
  $("openBulk").disabled = !state.parties.length;
  const focus = document.activeElement?.dataset.focus;
  const raids = plannedRaids(state, now);
  if (interaction === "check" || lootOnly) attachDropBadges(raids, state, now);
  const { weekly, monthly } = totals(raids);
  const range = period("weekly", now);
  const month = period("monthly", now);
  if (interaction !== "check" || lastPeriod !== range.key + month.key) selection.reset();
  selectionTime = now;
  $("week").textContent =
    dateFormat.format(range.start) +
    " 목 – " +
    dateFormat.format(range.end - 1) +
    " 수";
  earningsMotion.weekly.update(weekly);
  earningsMotion.monthly.update(monthly);
  if (previousEarnings) {
    const delta = weekly.done + monthly.done - previousEarnings.weekly.done - previousEarnings.monthly.done;
    if (delta) sound(delta > 0 ? "gain" : "loss");
  }
  const over = state.parties.filter(
    (character) =>
      raids.filter(
        (raid) => raid.character === character && raid.boss.cycle === "weekly",
      ).length > 12,
  );
  $("cap").hidden = !over.length;
  $("cap").textContent = over.length ? "주간 격파 한도(12종)를 넘긴 캐릭터 " + over.length + "명" : "";
  for (const control of $("modes").children)
    control.setAttribute("aria-pressed", control.dataset.mode === activeTab);
  document.querySelector("main").dataset.mode = mode;
  const partyIds = new Set(state.squads.map((squad) => squad.id));
  for (const id of selectedParties)
    if (!partyIds.has(id)) selectedParties.delete(id);
  paintFilters(raids);
  const search = $("boardSearch");
  search.placeholder = lootOnly ? "아이템, 캐릭터, 보스, 파티 검색" : "캐릭터, 보스, 파티 검색";
  search.setAttribute("aria-label", search.placeholder);
  const terms = search
    .value.trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  $("hideDone").closest("label").hidden = lootOnly || interaction !== "check";
  const hideDone = !lootOnly && interaction === "check" && $("hideDone").checked;
  const filtering = Boolean(lootOnly || terms.length || selectedParties.size || hideDone);
  const visible = raids.filter((raid) => {
    if (lootOnly && !raid.drops?.length) return false;
    if (hideDone && raid.done) return false;
    if (selectedParties.size && !selectedParties.has(raid.squad?.id))
      return false;
    const text = [
      raid.character.name,
      raid.character.profile?.world,
      raid.boss.name,
      partyName(raid),
      raid.note,
      raid.level,
      lootOnly ? raid.drops.map(item => item.name).join(" ") : "",
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  $("boardCount").textContent = lootOnly
    ? new Set(visible.map(raid => raid.character)).size + "캐릭터 · " + visible.length + "개 보스"
    : (filtering ? visible.length + " / " : "") + raids.length + "개 배정";
  const separateMonthly = $("separateMonthly").checked;
  board.className = separateMonthly ? "cycle-separated-board" : boardClasses[mode];
  board.replaceChildren();
  const showTiles = layout === "tiles" && visible.length > 0;
  const showTreemap = layout === "treemap" && visible.length > 0;
  const activeLayout = showTreemap ? "treemap" : showTiles ? "tiles" : "list";
  document.querySelector("main").dataset.layout = activeLayout;
  for (const control of $("boardLayouts").children)
    control.setAttribute("aria-pressed", String(control.dataset.layout === layout));
  tileBoard.hidden = !showTiles;
  treemapBoard.hidden = !showTreemap;
  board.hidden = activeLayout !== "list";
  if (showTiles || showTreemap) {
    const renderer = showTreemap ? treemap : tiles;
    const items = showTreemap ? visible : tileOrder(visible);
    renderer.render(raidTreemap(items, mode, {
      partyName, raidKey, createPortrait: portrait, createBossIcon: bossIcon, partyColor,
      actionMode: interaction === "settings" ? "edit" : interaction, separateMonthly,
      decorateDrop: drops.decorate,
    }), { sync: layoutTransition || separatePeriods || regroupMap, resetZoom: separatePeriods || regroupMap });
    shownVisualRaids = visibleRaids(renderer.getVisibleNodes());
  } else if (separateMonthly) {
    const weeklyRaids = visible.filter((raid) => raid.boss.cycle !== "monthly");
    const monthlyRaids = visible.filter((raid) => raid.boss.cycle === "monthly");
    const weeklyBoard = el("div", "", boardClasses[mode]);
    weeklyBoard.dataset.listCycle = "weekly";
    appendListCards(weeklyBoard, weeklyRaids, now, {
      terms, hideDone, filtering,
    });
    if (weeklyBoard.childElementCount) board.append(weeklyBoard);
    if (monthlyRaids.length) {
      const section = el("section", "", "monthly-board-section");
      section.dataset.motionKey = "monthly-board-section";
      section.setAttribute("aria-labelledby", "monthlyBoardHeading");
      const heading = el("h2", "월간 보스", "section-title");
      heading.id = "monthlyBoardHeading";
      const monthlyBoard = el("div", "", boardClasses[mode]);
      monthlyBoard.dataset.listCycle = "monthly";
      appendListCards(monthlyBoard, monthlyRaids, now, {
        terms, hideDone, filtering, showEmptyGroups: false, suffix: "-cycle-monthly",
      });
      section.append(heading, monthlyBoard);
      board.append(section);
    }
  } else {
    appendListCards(board, visible, now, { terms, hideDone, filtering });
  }
  if (!board.hidden && !board.children.length) {
    const box = el("div", "", "empty-state");
    box.dataset.motionKey = "empty";
    if (lootOnly && state.parties.length && !raids.some(raid => raid.drops?.length)) {
      box.append(
        el("h2", "물욕템을 기록한 보스가 없어요."),
        el("p", "주간 보스는 이번 주, 월간 보스는 이번 달 기록을 표시해요.", "muted"),
        button("물욕템 기재하기", () => {
          activeTab = "characters";
          resetLayoutZoom();
          interaction = "drops";
          render({ morphControls: true });
        }),
      );
    } else if (filtering && state.parties.length) {
      box.append(
        el("h2", "필터에 맞는 배정이 없어요."),
        button("필터 초기화", () => {
          selectedParties.clear();
          $("boardSearch").value = "";
          if (!lootOnly) $("hideDone").checked = false;
          render({ animateVisibility: true });
        }),
      );
    } else if (mode === "squads") {
      box.append(
        el("h2", "등록된 파티가 없어요"),
        button(
          "+ 파티 추가",
          () => {
            setInteraction("settings");
            openSquad();
          },
          "primary",
        ),
      );
    } else if (!state.parties.length) {
      box.append(
        el("h2", "첫 캐릭터를 등록하세요"),
        el(
          "p",
          "닉네임으로 캐릭터 이미지를 가져오고 함께 갈 보스를 고를 수 있어요.",
          "muted",
        ),
        button(
          "캐릭터 추가",
          () => {
            setInteraction("settings");
            openCharacter();
          },
          "primary",
        ),
        button("넥슨 스케줄러에서 가져오기", () => schedulerImport.open()),
      );
    } else {
      box.append(
        el("h2", "선택한 보스가 없어요"),
        button("캐릭터별 보기", () => {
          activeTab = "characters";
          render({ animateVisibility: true });
        }),
      );
    }
    board.append(box);
  }
  if (!board.hidden && interaction === "check" && !hideDone && !lootOnly) markClearedScopes(raids, separateMonthly);
  refreshBoardActions(now, new Map(
    !showTreemap && interaction === "check" ? (lootOnly ? visible : raids).map((raid) => [raidKey(raid), raid]) : [],
  ));
  boardMotion.play(previous, justCleared);
  raidViews.classList.remove("period-motion");
  scheduleReset(range, month, period("daily", now));
  records.render(raids, now);
  analytics.render(now);
  drops.render(now);
  if (focus)
    (showTiles ? tileBoard : showTreemap ? treemapBoard : board)
      .querySelector('[data-focus="' + CSS.escape(focus) + '"]')
      ?.focus({ preventScroll: true });
}
function refreshBoardActions(now, selectable) {
  selection.refresh(selectable);
  const shown = board.hidden ? shownVisualRaids :
    [...boardCards].flatMap(([key, card]) => folded.has(key) ? [] : card.raids);
  const complete = $("completeShown");
  complete.disabled = shown.every((raid) => raid.done);
  complete.onclick = () => records.complete(shown, now);
  const allFolded =
    boardCards.size > 0 &&
    [...boardCards.keys()].every((key) => folded.has(key));
  const toggle = $("foldCards");
  toggle.disabled = !boardCards.size;
  toggle.setAttribute("aria-pressed", allFolded);
  toggle.textContent = allFolded ? "모두 펼치기" : "모두 접기";
  toggle.onclick = () => {
    selection.interrupt();
    for (const [key, card] of boardCards) {
      if (folded.has(key) !== allFolded) continue;
      card.setOpen(allFolded, true);
    }
    refreshBoardActions(now);
  };
}
function paintFilters(raids) {
  const filters = $("partyFilters");
  filters.hidden = !state.squads.length;
  if (filters.hidden) {
    filters.replaceChildren();
    return;
  }
  const existing = [...filters.children];
  const chips = new Map(existing.map((chip) => [chip.dataset.focus, chip]));
  const resetKey = "clear-party-filters";
  const reset =
    chips.get(resetKey) ??
    button(
      "필터 해제",
      () => {
        if (!selectedParties.size) return;
        selectedParties.clear();
        render({ animateVisibility: true });
      },
      "party-filter party-filter-reset",
    );
  reset.dataset.focus = resetKey;
  reset.setAttribute("aria-disabled", !selectedParties.size);
  const ordered = [reset];
  for (const squad of state.squads) {
    const { id, name } = squad;
    const count = raids.filter((raid) => raid.squad === squad).length;
    const key = "party-filter-" + id;
    let chip = chips.get(key);
    if (!chip) {
      chip = button(
        "",
        () => {
          if (selectedParties.has(id)) selectedParties.delete(id);
          else selectedParties.add(id);
          render({ animateVisibility: true });
        },
        "party-filter",
      );
      chip.append(el("span"), el("small"));
    }
    chip.firstElementChild.textContent = name;
    chip.lastElementChild.textContent = count;
    paintParty(chip, squad);
    chip.dataset.focus = key;
    chip.setAttribute("aria-pressed", selectedParties.has(id));
    ordered.push(chip);
  }
  if (
    existing.length !== ordered.length ||
    ordered.some((chip, index) => chip !== existing[index])
  )
    filters.replaceChildren(...ordered);
}
const newSquadOption = "@new";
let raidTarget;
function addOptions(select, options) {
  select.replaceChildren(
    ...options.map(([label, value]) => new Option(label, value)),
  );
}
function sizeOptions(limit) {
  return Array.from({ length: limit }, (_, index) => [
    index + 1 + "인",
    String(index + 1),
  ]);
}
function syncRaid(override) {
  const boss = raidTarget.boss;
  const level = $("level").value;
  const sizeSelect = $("players");
  const sizeLimit = maxPlayers(boss, level);
  const size = Math.min(sizeLimit, override ?? (Number(sizeSelect.value) || 1));
  addOptions(sizeSelect, sizeOptions(sizeLimit));
  sizeSelect.value = String(size);
  const creating = $("squadSelect").value === newSquadOption;
  $("newSquadField").hidden = !creating;
  $("newSquadName").required = creating;
  $("raidPreview").textContent =
    "내 결정석 몫 · " + meso(share(boss, level, size));
  paintParty(
    $("raidDialog"),
    state.squads.find((item) => item.id === $("squadSelect").value),
  );
}
function openRaid(raid) {
  raidTarget = raid;
  $("raidTitle").textContent = raid.boss.name + " · " + raid.character.name;
  addOptions(
    $("level"),
    raid.boss.levels.map((level) => [level, level]),
  );
  $("level").value = raid.level;
  addOptions($("squadSelect"), [
    ["지정 안 함", ""],
    ...state.squads.map((squad) => [squad.name, squad.id]),
    ["+ 새 파티", newSquadOption],
  ]);
  $("squadSelect").value = raid.squad?.id || "";
  $("raidNote").value = raid.note;
  $("newSquadName").value = "";
  $("newSquadName").setCustomValidity("");
  syncRaid(raid.size);
  $("raidDialog").showModal();
}
$("level").onchange = () => syncRaid();
$("players").onchange = () => syncRaid();
$("squadSelect").onchange = () => {
  const id = $("squadSelect").value;
  syncRaid(state.squads.find((item) => item.id === id)?.size);
  if (id === newSquadOption) $("newSquadName").focus();
};
function squadInput(input) {
  const name = input.value.trim();
  input.setCustomValidity(name ? "" : "파티 이름을 입력하세요.");
  return input.reportValidity() ? name : "";
}
function matchSquad(s, name) {
  return s.squads.find(
    (squad) => squad.name.toLowerCase() === name.toLowerCase(),
  );
}
$("raidForm").onsubmit = async (event) => {
  event.preventDefault();
  const { character, boss } = raidTarget;
  const selection = $("squadSelect").value;
  const newName =
    selection === newSquadOption ? squadInput($("newSquadName")) : "";
  if (selection === newSquadOption && !newName) return;
  const level = $("level").value;
  const size = Number($("players").value);
  const note = $("raidNote").value.trim();
  $("raidDialog").close();
  await update((s) => {
    const fresh = s.parties.find((item) => item.name === character.name);
    if (!fresh?.targets.includes(boss.id)) return;
    let squad = s.squads.find((item) => item.id === selection);
    if (newName) {
      squad = matchSquad(s, newName);
      if (!squad) {
        squad = {
          id: crypto.randomUUID(),
          name: newName,
          size: Math.max(2, size),
          note: "",
          color: nextPartyColor(s.squads),
        };
        s.squads.push(squad);
      }
    }
    fresh.settings[boss.id] = { level, size, note, squadId: squad?.id || "" };
  });
};
let squadId = "";
function openSquad(squad) {
  squadId = squad?.id || "";
  $("squadTitle").textContent = squad ? "파티 편집" : "파티 추가";
  $("squadName").value = squad?.name || "";
  $("squadName").setCustomValidity("");
  $("squadNote").value = squad?.note || "";
  addOptions($("squadSize"), sizeOptions(6).slice(1));
  $("squadSize").value = String(squad?.size || 2);
  $("removeSquad").hidden = !squad;
  $("squadColor").value = squad
    ? partyColor(squad)
    : nextPartyColor(state.squads);
  updateColorPreview();
  $("squadDialog").showModal();
}
function updateColorPreview() {
  const color = $("squadColor").value;
  paintParty($("colorPreview"), { color });
  paintParty($("squadDialog"), { color });
  for (const chip of $("partyPalette").children)
    chip.setAttribute("aria-pressed", chip.dataset.color === color);
}
for (const [label, color] of palette) {
  const swatch = button(
    "",
    () => {
      $("squadColor").value = color;
      updateColorPreview();
    },
    "swatch",
  );
  swatch.dataset.color = color;
  swatch.title = label;
  swatch.setAttribute("aria-label", label);
  paintParty(swatch, { color });
  $("partyPalette").append(swatch);
}
$("squadColor").oninput = updateColorPreview;
for (const id of ["squadName", "newSquadName"])
  $(id).oninput = () => $(id).setCustomValidity("");
$("squadForm").onsubmit = async (event) => {
  event.preventDefault();
  const nameInput = $("squadName");
  const name = squadInput(nameInput);
  if (!name) return;
  const size = Number($("squadSize").value);
  const note = $("squadNote").value.trim();
  const color = $("squadColor").value;
  const id = squadId;
  let saved = false;
  await update((s) => {
    const duplicate = matchSquad(s, name);
    if (duplicate && duplicate.id !== id) return;
    const existing = s.squads.find((squad) => squad.id === id);
    if (existing) Object.assign(existing, { name, size, note, color });
    else if (!id)
      s.squads.push({ id: crypto.randomUUID(), name, size, note, color });
    if (!id && !$("bulkDialog").open) activeTab = "squads";
    saved = true;
  });
  if (saved) {
    $("squadDialog").close();
    bulk.refreshSquads(matchSquad(state, name)?.id);
  } else {
    nameInput.setCustomValidity("이미 같은 이름의 파티가 있어요.");
    nameInput.reportValidity();
  }
};
$("removeSquad").onclick = () => {
  const id = squadId;
  if (
    !confirm(
      "파티를 삭제하고 배정된 보스를 파티 미지정으로 바꿀까요? 격파 기록은 남아요.",
    )
  )
    return;
  $("squadDialog").close();
  update((s) => {
    s.squads = s.squads.filter((squad) => squad.id !== id);
    for (const character of s.parties) {
      for (const config of Object.values(character.settings)) {
        if (config.squadId === id) config.squadId = "";
      }
    }
  });
};
function renderPrices() {
  $("priceExplanation").textContent =
    priceDate +
    " 확인 · 1인 " +
    meso(minimumPrice) +
    " 이상 · 인원별 1명 몫 (메소)";
  const table = $("priceTable");
  const head = table.createTHead().insertRow();
  for (const label of [
    "보스",
    "난이도",
    ...sizeOptions(6).map(([label]) => label),
  ]) {
    const cell = el("th", label);
    cell.scope = "col";
    head.append(cell);
  }
  const body = table.createTBody();
  for (const boss of bosses) {
    for (const level of boss.levels) {
      const row = body.insertRow();
      const name = el("span", "", "price-boss");
      name.append(
        bossIcon(boss),
        boss.name + (boss.cycle === "monthly" ? " (월간)" : ""),
      );
      row.insertCell().append(name);
      row.insertCell().textContent = level;
      for (let size = 1; size <= 6; size++) {
        row.insertCell().textContent =
          size <= maxPlayers(boss, level)
            ? number.format(share(boss, level, size))
            : "—";
      }
    }
  }
}
$("addCharacter").onclick = () => openCharacter();
$("addSquad").onclick = () => openSquad();
$("boardLayouts").onclick = (event) => {
  const next = event.target.closest("button[data-layout]")?.dataset.layout;
  if (!next || next === layout) return;
  const from = layout;
  const before = layoutMotion.captureSwitch(from, next);
  layout = next;
  if (next === "treemap") selection.reset();
  resetLayoutZoom();
  render({ layoutTransition: next === "treemap" });
  layoutMotion.switchView(from, next, before);
};
$("showPrices").onclick = () => $("pricesDialog").showModal();
$("boardSearch").oninput = () => render({ animateVisibility: true });
$("hideDone").onchange = () => render({ animateVisibility: true });
$("separateMonthly").onchange = () => render({ separatePeriods: true });
$("modes").onclick = (event) => {
  const next = event.target.closest("[data-mode]")?.dataset.mode;
  if (!next || next === activeTab) return;
  activeTab = next;
  if (layout === "treemap") {
    const before = layoutMotion.captureMap();
    render({ regroupMap: true });
    layoutMotion.regroup(before);
    return;
  }
  resetLayoutZoom();
  render({ animateVisibility: true });
};
function setInteraction(next) {
  if (interaction === next) return;
  interaction = next;
  $("recordToast").hidden = true;
  $("boardStatus").textContent = "";
  render({ morphControls: true });
}
$("interactionModes").onclick = (event) => {
  if (event.target.dataset.interaction)
    setInteraction(event.target.dataset.interaction);
};
document.querySelectorAll("[data-close]").forEach((control) => {
  control.onclick = () => control.closest("dialog").close();
});
let checkpoint;
function checkpointHistory() {
  checkpoint ??= withLatestState((now) => {
    if (captureHistory(state, now)) saveState();
    render();
  }).finally(() => { checkpoint = undefined; });
  return checkpoint;
}
function tick() {
  const now = Date.now();
  const weekly = period("weekly", now);
  const monthly = period("monthly", now);
  const daily = period("daily", now);
  if (lastPeriod !== weekly.key + monthly.key || lastHistoryDay !== daily.key) checkpointHistory();
  else scheduleReset(weekly, monthly, daily);
}
function scheduleReset(weekly, monthly, daily) {
  lastPeriod = weekly.key + monthly.key;
  lastHistoryDay = daily.key;
  clearTimeout(resetTimer);
  resetTimer = setTimeout(
    tick,
    Math.max(0, Math.min(weekly.end, monthly.end, daily.end) - Date.now()),
  );
}
window.addEventListener("storage", (event) => {
  if (!temporary && (event.key === storageKey || event.key === null)) {
    state = load();
    render({ animateVisibility: $("hideDone").checked });
  }
});
window.addEventListener("focus", tick);
document.addEventListener("visibilitychange", tick);
window.addEventListener("keydown", (event) => {
  if (
    event.defaultPrevented ||
    !event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    event.metaKey ||
    event.isComposing ||
    event.repeat ||
    event.key.toLowerCase() !== "z"
  )
    return;
  const target = event.target;
  if (
    target.isContentEditable ||
    target.matches?.(
      "input:not([type='checkbox']):not([type='radio']), textarea",
    ) ||
    document.querySelector("dialog[open]:not(#quickDialog)") ||
    !undoHistory.available
  )
    return;
  event.preventDefault();
  undoHistory.undo();
});
const bulk = setupBulk({
  getState: () => state,
  update,
  openSquad,
  meso,
  notify: (message) => {
    $("boardStatus").textContent = message;
  },
});
const records = setupRecords({
  getState: () => state,
  canRecord: () => interaction === "check",
  undoHistory,
  update,
  button,
  el,
  bossIcon,
  difficultyTag,
  partyName,
  signalRaid,
});
const openId = setupNexonOpenId();
const schedulerSync = setupSchedulerSync({
  getCharacters: () => state.parties,
  saveProfiles: async (profiles, shouldApply) => {
    let count = 0;
    await update((fresh, now) => {
      if (shouldApply()) count = mergeProfiles(fresh, profiles, now);
    });
    return count;
  },
  getRaids: () => plannedRaids(state).filter((raid) => !raid.done),
  apply: (entries, options) => {
    if (!options?.automatic) setInteraction("check");
    return records.applyScheduler(entries, options);
  },
  openId,
  el,
});
const drops = setupDrops({ getState: () => state, update, button, el });
const analytics = setupHistory({
  getState: () => state,
  canSave: () => !temporary,
  openQuick: () => {
    setInteraction("check");
    records.open();
  },
  el,
  button,
  bossIcon,
  difficultyTag,
});
setupSettingsTransfer({ getState: () => state, update, canSave: () => !temporary });
const schedulerImport = setupSchedulerImport({
  getState: () => state,
  update,
  canSave: () => !temporary,
  showCharacters: () => { activeTab = "characters"; },
  openId,
  hasSavedKey: schedulerSync.hasSavedKey,
  el,
});
$("openSchedulerImport").onclick = () => {
  $("characterDialog").close();
  schedulerImport.open();
};
$("openBulk").onclick = () => {
  $("boardStatus").textContent = "";
  bulk.open();
};
renderPrices();
render();
checkpointHistory().then(measureEarningsHeader);
function openRecordLink() {
  if (location.hash !== "#record") return;
  setInteraction("check");
  records.open();
}
window.addEventListener("hashchange", openRecordLink);
openRecordLink();
openId.ready.then(() => {
  $("nexonPrivacy").hidden = !openId.available;
  const url = new URL(location.href);
  const status = url.searchParams.get("nexon");
  const flow = url.searchParams.get("flow");
  const errorCode = url.searchParams.get("nexon_error");
  if (status) {
    const connected = status === "connected" && openId.connected;
    url.searchParams.delete("nexon");
    url.searchParams.delete("flow");
    url.searchParams.delete("nexon_error");
    history.replaceState(history.state, "", url);
    let message = {
      connected: connected ? "connected" : "넥슨 연결을 확인할 수 없어요.",
      cancelled: "넥슨 로그인이 취소됐어요.",
      consent: "캐릭터 목록과 스케줄러 정보 제공에 동의하면 연결할 수 있어요.",
      invalid: "로그인 요청이 만료됐어요. 다시 시도해 주세요.",
      token_failed: "넥슨 로그인 토큰을 발급받지 못했어요. 다시 로그인해 주세요. (N1)",
      identity_failed: "넥슨이 반환한 정보 제공 동의를 확인하지 못했어요. (N2)",
      session_failed: "메이플가계부에 로그인 세션을 저장하지 못했어요. (N3)",
    }[status] || "넥슨 연결을 완료하지 못했어요. 다시 시도해 주세요.";
    if (/^(token|identity|session)_failed$/.test(status) &&
        /^(OPENAPI\d{5}|HTTP[1-5]\d{2}|TOKEN_RESPONSE|UPSTREAM_TIMEOUT|UPSTREAM_CONNECTION)$/.test(errorCode ?? ""))
      message += " " + errorCode;
    if (connected && !state.parties.length) {
      setInteraction("settings");
      openCharacter();
      $("lookupMsg").textContent = "넥슨 계정이 연결됐어요. 스케줄러에서 캐릭터를 가져올 수 있어요.";
      $("openSchedulerImport").focus();
    } else if (flow === "import") schedulerImport.open(message);
    else schedulerSync.open(message);
  }
  schedulerSync.start();
});
