import {
  fetchSchedulerChanges, refreshProfiles, schedulerError, schedulerRequest, schedulerRoster,
} from "./scheduler.js";

const storageKey = "maple-party-ledger.scheduler-sync.v1";
const refreshInterval = 5 * 60 * 1000;
const defaults = { key: "", enabled: false };
const validKey = (value) =>
  typeof value === "string" && /^[\x21-\x7E]{1,256}$/.test(value);

function readSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && typeof saved === "object")
      return { key: validKey(saved.key) ? saved.key : "", enabled: saved.enabled === true };
  } catch {
    // A browser may block storage. One-time lookups still work.
  }
  return defaults;
}

export function setupSchedulerSync({ getRaids, getCharacters, saveProfiles, apply, openId, el }) {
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
  const refreshButton = $("refreshScheduler");
  const refreshStatus = $("refreshStatus");
  const cooldown = 5000;
  let readyAt = 0;
  let countdown;
  let dismissStatus;
  const logout = $("syncNexonLogout");
  let settings = readSettings();
  let manual;
  let automatic;
  let previews = [];
  let timer;
  let nextRefresh = 0;
  let pageActive = true;

  function paintRefresh() {
    clearTimeout(countdown);
    const remaining = Math.max(0, readyAt - Date.now());
    refreshButton.disabled = Boolean(remaining || manual || automatic || logout.disabled);
    refreshButton.textContent = remaining ? "갱신 " + Math.ceil(remaining / 1000) + "초"
      : automatic ? "갱신 중…" : "정보 갱신";
    refreshButton.style.setProperty("--cooldown", (remaining ? 100 * (1 - remaining / cooldown) : 0) + "%");
    if (remaining) countdown = setTimeout(paintRefresh, Math.min(remaining, 100));
  }

  function showRefresh(message, pending = false) {
    clearTimeout(dismissStatus);
    refreshStatus.textContent = message;
    refreshStatus.hidden = !message;
    if (!pending) dismissStatus = setTimeout(() => { refreshStatus.hidden = true; }, 5500);
  }

  function renderSettings() {
    paintRefresh();
    $("mastNexonLogin").hidden = !openId.available || openId.connected || Boolean(settings.key);
    toggle.disabled = !settings.key && !openId.connected && !settings.enabled;
    toggle.checked = settings.enabled;
    $("syncAutoState").textContent = settings.enabled ? "ON" : "OFF";
    save.textContent = settings.key ? "키 변경" : "키 등록";
    forget.hidden = !settings.key;
    input.placeholder = settings.key ? "이 브라우저에 키 등록됨" : "";
    previewButton.disabled = Boolean(manual || automatic);
    $("syncNexon").hidden = !openId.available;
    $("syncNexonLogin").hidden = openId.connected;
    logout.hidden = !openId.connected;
    $("syncNexonConnected").hidden = !openId.connected;
  }
  function stopAutomatic() {
    clearTimeout(timer);
    timer = undefined;
    nextRefresh = 0;
    automatic?.abort();
    automatic = undefined;
    showRefresh("");
    paintRefresh();
  }
  function scheduleRefresh() {
    clearTimeout(timer);
    nextRefresh = Date.now() + refreshInterval;
    timer = setTimeout(start, refreshInterval);
  }
  function refreshIfDue() {
    if (pageActive && settings.enabled && Date.now() >= nextRefresh) start();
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
    if (next.key === settings.key && next.enabled === settings.enabled) return false;
    settings = next;
    stopAutomatic();
    autoStatus.textContent = "";
    renderSettings();
    return true;
  }
  function store(next) {
    try {
      if (next.key || next.enabled) localStorage.setItem(storageKey, JSON.stringify(next));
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
    if (store({ key: "", enabled: openId.connected && settings.enabled })) {
      status.textContent = "등록한 API 키를 삭제했어요.";
      if (settings.enabled) start();
    }
  };
  logout.onclick = async () => {
    logout.disabled = true;
    stopAutomatic();
    resetManual();
    try {
      await openId.logout();
      if (!settings.key && settings.enabled) store(defaults);
      status.textContent = "메이플가계부에서 넥슨 연결을 해제했어요.";
    } catch (error) {
      status.textContent = schedulerError(error);
    } finally {
      logout.disabled = false;
      renderSettings();
      if (settings.enabled) start();
    }
  };
  toggle.onchange = () => {
    if (!settings.key && !openId.connected && toggle.checked) {
      renderSettings();
      return;
    }
    const enabled = toggle.checked;
    if (!store({ key: settings.key, enabled })) return;
    if (enabled) {
      resetManual();
      start();
    } else {
      autoStatus.textContent = "API 기반 갱신을 껐어요.";
    }
  };

  refreshButton.onclick = () => start(true);

  async function start(oneTime = false) {
    await openId.ready;
    if (!pageActive || logout.disabled) return;
    loadSettings();
    if (!oneTime && !settings.enabled) return;
    if (!oneTime) scheduleRefresh();
    if (manual || automatic) return;
    if (oneTime && Date.now() < readyAt) return;
    const byAccount = openId.connected;
    const connected = byAccount || Boolean(settings.key);
    if (!connected && !oneTime) {
      autoStatus.textContent = "넥슨에 다시 로그인하면 자동 갱신을 이어갈 수 있어요.";
      renderSettings();
      return;
    }
    const raids = getRaids();
    const characters = oneTime ? [...getCharacters()] : [];
    if (oneTime && !characters.length) return showRefresh("등록된 캐릭터가 없어요.");
    if (!oneTime && !raids.length) {
      autoStatus.textContent = "자동 갱신할 미격파 보스가 없어요.";
      return;
    }
    if (oneTime) readyAt = Date.now() + cooldown;
    const report = (message, pending = false) => {
      if (oneTime) showRefresh("정보 갱신 " + message, pending);
      else autoStatus.textContent = "자동 갱신 " + message;
    };
    const run = new AbortController();
    const key = settings.key;
    automatic = run;
    renderSettings();
    report("중이에요…", true);
    const stillEnabled = () => {
      if (run.signal.aborted) return false;
      const saved = readSettings();
      return (oneTime || saved.enabled) && saved.key === key;
    };
    const request = byAccount ? openId.request(run.signal) : schedulerRequest(key, run.signal);
    let roster;
    let summary = "";
    try {
      if (oneTime) {
        let rosterError;
        if (connected) {
          try { roster = await schedulerRoster(request); }
          catch (error) { rosterError = schedulerError(error); }
        }
        if (!stillEnabled()) return;
        const profiles = await refreshProfiles({
          characters, owned: roster ?? [], request, signal: run.signal,
          onProgress: (index, count) => report("중 · 캐릭터 " + index + "/" + count, true),
        });
        if (!stillEnabled()) return;
        const count = profiles.length ? await saveProfiles(profiles, stillEnabled) : 0;
        if (!stillEnabled()) return;
        summary = "· 레벨·이미지 " + count + "/" + characters.length + "명 · ";
        if (!connected) return report(summary + "격파 갱신은 API 연동이 필요해요.");
        if (rosterError) return report(summary + rosterError);
        if (!raids.length) return report(summary + "미격파 보스 없음");
      }
      const result = await fetchSchedulerChanges({
        request, roster, raids: oneTime ? getRaids() : raids, signal: run.signal,
        onProgress: (index, count) => {
          if (!run.signal.aborted)
            report("중 · " + index + "/" + count, true);
        },
      });
      if (!stillEnabled()) return;
      const changed = result.candidates.length
        ? await apply(result.candidates, { automatic: true, shouldApply: stillEnabled })
        : [];
      if (!stillEnabled()) return;
      const skipped = result.unavailable.length;
      report((oneTime ? summary + "격파 " : "· ") + (result.checked
        ? (changed?.length || 0) + "건 반영" +
          (skipped ? " · " + skipped + "명 확인 불가" : "")
        : "확인 불가 · " + (result.unavailable[0] || "조회 대상 없음")));
    } catch (error) {
      if (stillEnabled()) report((summary || "· ") + schedulerError(error));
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
    const typed = readInput(!settings.key && !openId.connected);
    const key = typed || settings.key;
    const byAccount = !typed && openId.connected;
    if (typed === null || (!key && !byAccount)) return;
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
        key, raids, signal: run.signal,
        request: byAccount ? openId.request(run.signal) : undefined,
        onProgress: (index, count) => {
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

  function open(authResult) {
    if (dialog.open) return;
    loadSettings();
    resetManual();
    dialog.showModal();
    if (typeof authResult === "string")
      status.textContent = authResult === "connected"
        ? "넥슨 계정을 연결했어요."
        : authResult;
    openId.refresh().then(renderSettings);
  }
  $("openSync").onclick = $("quickSync").onclick = open;
  dialog.addEventListener("close", resetManual);
  window.addEventListener("storage", (event) => {
    if ((event.key === storageKey || event.key === null) && loadSettings() && settings.enabled) start();
  });
  window.addEventListener("focus", refreshIfDue);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshIfDue();
  });
  window.addEventListener("pagehide", () => {
    pageActive = false;
    stopAutomatic();
    resetManual();
  });
  window.addEventListener("pageshow", async (event) => {
    if (event.persisted) {
      pageActive = true;
      await openId.refresh();
      start();
    }
  });
  openId.onChange(renderSettings);
  renderSettings();
  return { start, open, hasSavedKey: () => Boolean(readSettings().key) };
}
