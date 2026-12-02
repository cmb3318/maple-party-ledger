import { NexonError } from "./scheduler.js";

const endpoint = "/api/nexon/";
const actions = {
  "character/list": "roster",
  "character/basic": "appearance",
  "scheduler/character-state": "scheduler",
};

export function setupNexonOpenId() {
  let available = false;
  let connected = false;
  let sessionRequest;
  const listeners = new Set();

  function setStatus(nextAvailable, nextConnected) {
    if (available === nextAvailable && connected === nextConnected) return;
    available = nextAvailable;
    connected = nextConnected;
    for (const listener of listeners) listener();
  }

  function refresh() {
    if (sessionRequest) return sessionRequest;
    sessionRequest = fetch(endpoint + "session", {
      cache: "no-store", signal: AbortSignal.timeout(5000),
    })
      .then(async (response) => {
        if (!response.ok) return;
        const status = await response.json();
        const configured = status.available === true;
        setStatus(configured, configured && status.connected === true);
      })
      .catch(() => {})
      .finally(() => { sessionRequest = undefined; });
    return sessionRequest;
  }
  function request(signal) {
    return async (path, params) => {
      const url = endpoint + actions[path] + (params ? "?" + new URLSearchParams(params) : "");
      const response = await fetch(url, {
        cache: "no-store", redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(16000)]),
      });
      if (response.status === 401) {
        setStatus(available, false);
        throw new NexonError("넥슨 로그인 세션이 만료됐어요. 다시 로그인해 주세요.");
      }
      if (response.status === 403) throw new NexonError("넥슨에서 데이터 조회 권한을 확인하지 못했어요.");
      if (response.status === 429) throw new NexonError("조회 한도에 도달했어요. 잠시 후 다시 시도해 주세요.");
      if (!response.ok) throw new NexonError("넥슨에서 정보를 가져오지 못했어요.");
      return response.json();
    };
  }
  async function logout() {
    const response = await fetch(endpoint + "logout", {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new NexonError("넥슨 연결을 해제하지 못했어요. 다시 시도해 주세요.");
    setStatus(available, false);
  }
  const ready = refresh();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  return {
    get available() { return available; },
    get connected() { return connected; },
    onChange(listener) { listeners.add(listener); },
    ready, refresh, request, logout,
  };
}
