import { safeImage, validName } from "../../../public/model.js";

const openId = "https://openid.nexon.com/oauth2/";
const game = "https://open.api.nexon.com/maplestory/v1/";
const callbackPath = "/api/nexon/callback";
const stateCookie = "__Host-ledger-nexon-state";
const sessionCookie = "__Host-ledger-nexon-session";
const scopes = ["maplestory.characterlist", "maplestory.scheduler"];
const twoWeeks = 14 * 24 * 3600;
const loginLifetime = 600;
const encode = new TextEncoder();
const decode = new TextDecoder();

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function unbase64url(value) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
}
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (value) => base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encode.encode(value))));

async function cipher(secret, purpose) {
  const material = await crypto.subtle.digest("SHA-256", encode.encode("maple-ledger:" + purpose + ":" + secret));
  return crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(values, key, binding) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encode.encode(binding) }, key, encode.encode(JSON.stringify(values)));
  return base64url(iv) + "." + base64url(new Uint8Array(data));
}
async function unseal(value, key, binding) {
  const [iv, data] = value.split(".");
  const raw = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: unbase64url(iv), additionalData: encode.encode(binding),
  }, key, unbase64url(data));
  return JSON.parse(decode.decode(raw));
}
function cookie(name, value = "", lifetime = 0) {
  return name + "=" + value + "; Max-Age=" + lifetime + "; Path=/; Secure; HttpOnly; SameSite=Lax";
}
function readCookie(request, name) {
  const entry = request.headers.get("Cookie")?.split(/;\s*/).find((part) => part.startsWith(name + "="));
  const value = entry?.slice(name.length + 1) ?? "";
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : "";
}
function headers() {
  return new Headers({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
}
function json(value, status = 200, setCookie) {
  const result = headers();
  result.set("Content-Type", "application/json; charset=utf-8");
  if (setCookie) result.append("Set-Cookie", setCookie);
  return new Response(JSON.stringify(value), { status, headers: result });
}
function redirect(url, cookies = []) {
  const result = headers();
  result.set("Location", url);
  for (const item of cookies) result.append("Set-Cookie", item);
  return new Response(null, { status: 303, headers: result });
}
function finish(status, flow = "sync", session = "", detail = "") {
  const query = new URLSearchParams({ nexon: status, flow });
  if (detail) query.set("nexon_error", detail);
  return redirect("/?" + query, [
    cookie(stateCookie),
    ...(session ? [cookie(sessionCookie, session, twoWeeks)] : []),
  ]);
}
function callbackFailure(stage, flow, error) {
  let providerCode = "";
  if (error instanceof ProviderError) {
    if (/^OPENAPI\d{5}$/.test(error.code ?? "")) providerCode = error.code;
    else if (error.code === "invalid_token_response") providerCode = "TOKEN_RESPONSE";
    else if (error.code === "upstream_timeout") providerCode = "UPSTREAM_TIMEOUT";
    else if (error.code === "upstream_unreachable") providerCode = "UPSTREAM_CONNECTION";
    else if (error.status >= 100 && error.status <= 599) providerCode = "HTTP" + error.status;
  }
  console.warn("Nexon login callback failed", {
    stage, providerCode, providerStatus: error instanceof ProviderError ? error.status : undefined,
  });
  return finish(stage, flow, "", providerCode);
}
function configured(env, url) {
  return Boolean(env.NEXON_SESSIONS && env.NEXON_OPEN_ID_CLIENT_ID &&
    env.NEXON_OPEN_ID_CLIENT_SECRET && env.NEXON_OPEN_ID_ORIGIN === url.origin);
}
function normalized(value) {
  return value?.normalize("NFC").trim().toLowerCase();
}

class ProviderError extends Error {
  constructor(status, code) {
    super("Nexon request failed");
    this.status = status;
    this.code = code;
  }
}
async function call(url, init) {
  let response;
  try {
    response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(10000) });
  } catch (error) {
    const code = error.name === "TimeoutError" || error.name === "AbortError"
      ? "upstream_timeout"
      : "upstream_unreachable";
    throw new ProviderError(0, code);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.error)
    throw new ProviderError(response.status, body?.error?.name ?? body?.error);
  return body;
}
const bearer = (token) => ({ Authorization: "Bearer " + token });
const expires = (seconds, maximum) =>
  Math.max(0, Math.min(maximum, Math.floor(Number(seconds ?? maximum) || 0)));

async function tokenRequest(env, fields) {
  const response = await call(openId + "token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.NEXON_OPEN_ID_CLIENT_ID.trim(),
      client_secret: env.NEXON_OPEN_ID_CLIENT_SECRET.trim(), ...fields,
    }),
  });
  const body = response.result ?? response;
  const access = expires(body.expires_in, 1800);
  const refresh = expires(body.refresh_token_expires_in, twoWeeks);
  if (typeof body.access_token !== "string" || !body.access_token ||
      typeof body.refresh_token !== "string" || !body.refresh_token || !access || !refresh)
    throw new ProviderError(502, "invalid_token_response");
  return { values: { access: body.access_token, refresh: body.refresh_token }, access, refresh };
}
async function begin(request, url, env, db) {
  if (request.headers.get("Sec-Fetch-Site") === "cross-site")
    return json({ error: "forbidden" }, 403);
  const state = random();
  const now = Date.now();
  const flow = url.searchParams.get("flow") === "import" ? "import" : "sync";
  await db.batch([
    db.prepare("DELETE FROM nexon_login_states WHERE expires_at <= ?").bind(now),
    db.prepare("DELETE FROM nexon_sessions WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO nexon_login_states (id, flow, expires_at) VALUES (?, ?, ?)")
      .bind(await digest(state), flow, now + loginLifetime * 1000),
  ]);
  const target = new URL(openId + "authorize");
  target.search = new URLSearchParams({
    response_type: "code", client_id: env.NEXON_OPEN_ID_CLIENT_ID.trim(),
    redirect_uri: env.NEXON_OPEN_ID_ORIGIN + callbackPath, scope: scopes.join(","), state,
  });
  return redirect(target.href, [cookie(stateCookie, state, loginLifetime)]);
}
async function complete(request, url, env, db) {
  const state = readCookie(request, stateCookie);
  if (!state || url.searchParams.getAll("state").length !== 1 || url.searchParams.get("state") !== state)
    return finish("invalid");
  const login = await db.prepare("DELETE FROM nexon_login_states WHERE id = ? AND expires_at > ? RETURNING flow")
    .bind(await digest(state), Date.now()).first();
  if (!login) return finish("invalid");
  const code = url.searchParams.get("code");
  if (!code || code.length > 2048 || url.searchParams.getAll("code").length !== 1)
    return finish("cancelled", login.flow);
  let stage = "token_failed";
  try {
    const token = await tokenRequest(env, {
      grant_type: "authorization_code", code,
      redirect_uri: env.NEXON_OPEN_ID_ORIGIN + callbackPath,
    });
    stage = "identity_failed";
    const info = await call(openId + "userinfo", { headers: bearer(token.values.access) });
    if (!Array.isArray(info.result?.scope) || !scopes.every((scope) => info.result.scope.includes(scope)))
      return finish("consent", login.flow);
    stage = "session_failed";
    const session = random();
    const id = await digest(session);
    const payload = await seal(token.values, await cipher(env.NEXON_OPEN_ID_CLIENT_SECRET, "tokens"), id);
    const now = Date.now();
    const old = readCookie(request, sessionCookie);
    const writes = [db.prepare("INSERT INTO nexon_sessions (id, payload, access_until, expires_at) VALUES (?, ?, ?, ?)")
      .bind(id, payload, now + token.access * 1000, now + token.refresh * 1000)];
    if (old) writes.push(db.prepare("DELETE FROM nexon_sessions WHERE id = ?").bind(await digest(old)));
    await db.batch(writes);
    return finish("connected", login.flow, session);
  } catch (error) {
    return callbackFailure(stage, login.flow, error);
  }
}

async function getSession(request, db) {
  const cookieValue = readCookie(request, sessionCookie);
  if (!cookieValue) return null;
  return db.prepare("SELECT * FROM nexon_sessions WHERE id = ? AND expires_at > ?")
    .bind(await digest(cookieValue), Date.now()).first();
}
async function accessToken(session, env, db) {
  const key = await cipher(env.NEXON_OPEN_ID_CLIENT_SECRET, "tokens");
  for (let attempt = 0; attempt < 12; attempt++) {
    const now = Date.now();
    if (!session || session.expires_at <= now) throw new ProviderError(401);
    const values = await unseal(session.payload, key, session.id);
    if (session.access_until > now + 15000) return values.access;
    const lease = now + 15000;
    const lock = await db.prepare("UPDATE nexon_sessions SET refresh_lock = ? WHERE id = ? AND refresh_lock <= ? AND access_until = ? AND expires_at > ? RETURNING id")
      .bind(lease, session.id, now, session.access_until, now).first();
    if (lock) {
      try {
        const token = await tokenRequest(env, { grant_type: "refresh_token", refresh_token: values.refresh });
        const updated = await db.prepare("UPDATE nexon_sessions SET payload = ?, access_until = ?, expires_at = ?, refresh_lock = 0 WHERE id = ? AND refresh_lock = ? RETURNING id")
          .bind(await seal(token.values, key, session.id), Date.now() + token.access * 1000,
            Date.now() + token.refresh * 1000, session.id, lease).first();
        if (!updated) throw new ProviderError(401);
        return token.values.access;
      } catch (error) {
        if (error instanceof ProviderError && [400, 401, 403].includes(error.status)) {
          await db.prepare("DELETE FROM nexon_sessions WHERE id = ? AND refresh_lock = ?").bind(session.id, lease).run();
          throw new ProviderError(401);
        }
        await db.prepare("UPDATE nexon_sessions SET refresh_lock = 0 WHERE id = ? AND refresh_lock = ?").bind(session.id, lease).run();
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    session = await db.prepare("SELECT * FROM nexon_sessions WHERE id = ? AND expires_at > ?")
      .bind(session.id, Date.now()).first();
  }
  throw new ProviderError(503);
}

async function roster(token, handleKey, id) {
  const response = await call(game + "character/list", { headers: bearer(token) });
  if (!Array.isArray(response.account_list)) throw new ProviderError(502);
  const owned = new Map();
  for (const account of response.account_list) {
    if (!Array.isArray(account?.character_list)) continue;
    for (const character of account.character_list) {
      if (validName(character?.character_name) && typeof character.ocid === "string" &&
          character.ocid && character.ocid.length <= 256 &&
          typeof character.world_name === "string" && character.world_name && character.world_name.length <= 32)
        owned.set(character.ocid, character);
    }
  }
  const character_list = await Promise.all([...owned.values()].map(async (owner) => ({
    character_name: owner.character_name,
    world_name: owner.world_name,
    character_class: typeof owner.character_class === "string" ? owner.character_class : "",
    character_level: Number(owner.character_level) || null,
    ocid: await seal({ ocid: owner.ocid, name: owner.character_name, world: owner.world_name }, handleKey, id),
  })));
  return { account_list: [{ character_list }] };
}
async function characterLookup(action, url, session, key, env, db) {
  const handle = url.searchParams.get("ocid");
  if (!handle || handle.length > 800 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(handle))
    return json({ error: "invalid_character" }, 400);
  const owner = await unseal(handle, key, session.id).catch(() => null);
  if (!owner) return json({ error: "invalid_character" }, 400);
  const query = new URLSearchParams({ ocid: owner.ocid });
  if (action === "appearance" && !env.NEXON_API_KEY) return json({ error: "appearance_unavailable" }, 503);
  const scheduler = action === "scheduler";
  const response = scheduler
    ? await call(game + "scheduler/character-state?" + query, { headers: bearer(await accessToken(session, env, db)) })
    : await call(game + "character/basic?" + query, { headers: { "x-nxopen-api-key": env.NEXON_API_KEY } });
  if (normalized(response.character_name) !== normalized(owner.name) ||
      normalized(response.world_name) !== normalized(owner.world))
    throw new ProviderError(502);
  const character = { character_name: owner.name, world_name: owner.world };
  if (!scheduler) return json({
    ...character, character_image: safeImage(response.character_image),
    character_level: Number(response.character_level) || null,
  });
  if (!Array.isArray(response.boss_contents)) throw new ProviderError(502);
  return json({ ...character, date: response.date, boss_contents: response.boss_contents.map((item) => ({
    content_name: item?.content_name, cycle: item?.cycle, difficulty: item?.difficulty,
    registration_flag: item?.registration_flag, complete_flag: item?.complete_flag,
  })) });
}

export async function onRequest({ request, env, params }) {
  const action = params.action;
  const url = new URL(request.url);
  const method = action === "logout" ? "POST" : "GET";
  if (request.method !== method) return json({ error: "method" }, 405);
  if (action === "logout" && request.headers.get("Origin") !== url.origin)
    return json({ error: "forbidden" }, 403);
  if (!configured(env, url)) {
    if (action === "session") return json({ available: false, connected: false });
    return json({ error: "not_configured" }, 503);
  }
  const db = env.NEXON_SESSIONS;
  try {
    if (action === "login") return await begin(request, url, env, db);
    if (action === "callback") return await complete(request, url, env, db);
    if (action === "logout") {
      const value = readCookie(request, sessionCookie);
      if (value) await db.prepare("DELETE FROM nexon_sessions WHERE id = ?").bind(await digest(value)).run();
      const result = headers();
      result.append("Set-Cookie", cookie(sessionCookie));
      result.append("Set-Cookie", cookie(stateCookie));
      return new Response(null, { status: 204, headers: result });
    }
    const session = await getSession(request, db);
    if (action === "session") return json({ available: true, connected: Boolean(session) });
    if (!session) return json({ error: "sign_in_required" }, 401, cookie(sessionCookie));
    const handleKey = await cipher(env.NEXON_OPEN_ID_CLIENT_SECRET, "character");
    if (action === "roster") return json(await roster(await accessToken(session, env, db), handleKey, session.id));
    if (action === "scheduler" || action === "appearance")
      return await characterLookup(action, url, session, handleKey, env, db);
    return json({ error: "not_found" }, 404);
  } catch (error) {
    if (action === "callback") return callbackFailure("session_failed", "sync", error);
    if (action === "session") return json({ available: false, connected: false }, 503);
    if (error instanceof ProviderError) {
      if ((error.status === 401 || error.code === "OPENAPI00012") && action !== "appearance") {
        const value = readCookie(request, sessionCookie);
        if (value) await db.prepare("DELETE FROM nexon_sessions WHERE id = ?").bind(await digest(value)).run();
        return json({ error: "sign_in_required" }, 401, cookie(sessionCookie));
      }
      if (error.status === 429 || error.code === "OPENAPI00007") return json({ error: "rate_limited" }, 429);
      if (error.status === 403) return json({ error: "access_denied" }, 403);
    }
    return json({ error: "nexon_unavailable" }, 502);
  }
}
