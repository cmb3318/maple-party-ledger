import { fetchSchedulerChanges, schedulerError } from "./scheduler.js";

const storageKey = "maple-party-ledger.scheduler-sync.v1";
const defaults = { key: "", enabled: false };
const validKey = (value) =>
  typeof value === "string" && /^[\x21-\x7E]{1,256}$/.test(value);

function readSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (validKey(saved?.key)) return { key: saved.key, enabled: saved.enabled === true };
  } catch {
    // A browser may block storage. One-time lookups still work.
  }
  return defaults;
}

export function setupSchedulerSync({ getRaids, apply, el }) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("syncDialog");
  const input = $("syncKey");
  const toggle = $("syncAuto");
  const save = $("syncSaveKey");
  const forget = $("syncForgetKey");
  const previewButton = $("previewSync");
  const results = $("syncResults");
  const status = $("syncStatus");
  const autoStatus = $("syncAutoStatus");
  let settings = readSettings();
  let manual;
  let automatic;
  let previews = [];

  function renderSettings() {
    toggle.disabled = !settings.key;
    toggle.checked = settings.enabled;
    $("syncAutoState").textContent = settings.enabled ? "ON" : "OFF";
    save.textContent = settings.key ? "키 변경" : "키 등록";
    forget.hidden = !settings.key;
    input.placeholder = settings.key ? "이 브라우저에 키 등록됨" : "";
    previewButton.disabled = Boolean(manual || automatic);
  }
  function stopAutomatic() {
    automatic?.abort();
    automatic = undefined;
  }
  function clearPreview() {
    previews = [];
    results.replaceChildren();
    $("syncActions").hidden = true;
  }
  function resetManual() {
    manual?.abort();
    manual = undefined;
    input.value = "";
    input.setCustomValidity("");
    status.textContent = "";
    clearPreview();
    renderSettings();
  }
  function loadSettings() {
    const next = readSettings();
    if (next.key === settings.key && next.enabled === settings.enabled) return;
    settings = next;
    stopAutomatic();
    autoStatus.textContent = "";
    renderSettings();
  }
  function store(next) {
    try {
      if (next.key) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch {
      status.textContent = "이 브라우저에 연동 설정을 저장할 수 없어요.";
      renderSettings();
      return false;
    }
    settings = next;
    stopAutomatic();
    autoStatus.textContent = "";
    renderSettings();
    return true;
  }
  function readInput(required = false) {
    const typed = input.value.trim();
    if (validKey(typed) || (!typed && !required)) return typed;
    input.setCustomValidity("메이플스토리 개인 API 키를 입력해 주세요.");
    input.reportValidity();
    return null;
  }
  input.oninput = () => input.setCustomValidity("");
  save.onclick = () => {
    const key = readInput(true);
    if (!key) return;
    resetManual();
    if (!store({ key, enabled: settings.enabled })) return;
    status.textContent = "이 브라우저에 API 키를 등록했어요.";
    if (settings.enabled) start();
  };
  forget.onclick = () => {
    resetManual();
    if (store(defaults)) status.textContent = "등록한 API 키를 삭제했어요.";
  };
  toggle.onchange = () => {
    if (!settings.key) {
      renderSettings();
      return;
    }
    const enabled = toggle.checked;
    if (!store({ key: settings.key, enabled })) return;
    if (enabled) {
      resetManual();
      start();
    } else {
      autoStatus.textContent = "접속 시 자동 갱신을 껐어요.";
    }
  };

  async function start() {
    loadSettings();
    if (!settings.enabled || automatic) return;
    const raids = getRaids();
    if (!raids.length) {
      autoStatus.textContent = "자동 갱신할 미격파 보스가 없어요.";
      return;
    }
    const run = new AbortController();
    const key = settings.key;
    automatic = run;
    renderSettings();
    autoStatus.textContent = "접속 시 자동 갱신 중이에요…";
    const stillEnabled = () => {
      if (run.signal.aborted) return false;
      const saved = readSettings();
      return saved.enabled && saved.key === key;
    };
    try {
      const result = await fetchSchedulerChanges({
        key, raids, signal: run.signal, onProgress: (index, count) => {
          if (!run.signal.aborted)
            autoStatus.textContent = "자동 갱신 중 · " + index + "/" + count;
        },
      });
      if (!stillEnabled()) return;
      const changed = result.candidates.length
        ? await apply(result.candidates, { automatic: true, shouldApply: stillEnabled })
        : [];
      if (!stillEnabled()) return;
      const skipped = result.unavailable.length;
      autoStatus.textContent = result.checked
        ? "자동 갱신 · " + (changed?.length || 0) + "건 반영" +
          (skipped ? " · " + skipped + "명 확인 불가" : "")
        : "자동 갱신 확인 불가 · " + (result.unavailable[0] || "조회 대상 없음");
    } catch (error) {
      if (stillEnabled()) autoStatus.textContent = "자동 갱신 · " + schedulerError(error);
    } finally {
      if (automatic === run) {
        automatic = undefined;
        renderSettings();
      }
    }
  }

  function showResults(result) {
    previews = result.candidates;
    for (const [index, entry] of previews.entries()) {
      const label = el("label", "", "sync-entry");
      const check = el("input");
      check.type = "checkbox";
      check.value = String(index);
      check.checked = true;
      label.append(check, el("span", entry.name + " · " + entry.bossName + " " + entry.level));
      results.append(label);
    }
    if (result.unavailable.length) {
      const details = el("details", "", "sync-unavailable");
      details.append(el("summary", "확인하지 못한 캐릭터 " + result.unavailable.length + "명"));
      for (const message of result.unavailable) details.append(el("p", message, "muted"));
      results.append(details);
    }
    $("syncActions").hidden = !previews.length;
    status.textContent = result.checked + "명 조회 · " + (previews.length
      ? previews.length + "건을 반영할 수 있어요."
      : "새로 반영할 격파가 없어요.");
  }
  $("syncForm").onsubmit = async (event) => {
    event.preventDefault();
    if (manual || automatic) return;
    const typed = readInput(!settings.key);
    const key = typed || settings.key;
    if (typed === null || !key) return;
    input.value = "";
    clearPreview();
    const raids = getRaids();
    if (!raids.length) {
      status.textContent = "등록된 미격파 보스가 없어요.";
      return;
    }
    const run = new AbortController();
    manual = run;
    renderSettings();
    status.textContent = "넥슨 계정의 캐릭터를 확인하고 있어요…";
    try {
      const result = await fetchSchedulerChanges({
        key, raids, signal: run.signal, onProgress: (index, count) => {
          if (!run.signal.aborted) status.textContent = "스케줄러 확인 중 · " + index + "/" + count;
        },
      });
      if (!run.signal.aborted) showResults(result);
    } catch (error) {
      if (!run.signal.aborted) status.textContent = schedulerError(error);
    } finally {
      if (manual === run) {
        manual = undefined;
        renderSettings();
      }
    }
  };
  $("applySync").onclick = () => {
    const selected = [...results.querySelectorAll("input:checked")]
      .map(({ value }) => previews[Number(value)]);
    if (!selected.length) {
      status.textContent = "반영할 격파를 선택해 주세요.";
      return;
    }
    dialog.close();
    apply(selected);
  };

  function open() {
    if (dialog.open) return;
    loadSettings();
    resetManual();
    dialog.showModal();
  }
  $("openSync").onclick = $("quickSync").onclick = open;
  dialog.addEventListener("close", resetManual);
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) loadSettings();
  });
  window.addEventListener("pagehide", () => {
    stopAutomatic();
    resetManual();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) start();
  });
  renderSettings();
  return { start };
}
