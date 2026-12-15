import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { onRequest } from "../functions/api/nexon/[action].js";

const sqlite = process.getBuiltinModule("node:sqlite");
const origin = "https://ledger.example";
const path = "/api/nexon/";

test("the login entry point stays unavailable until the production origin and server settings are configured", async () => {
  const response = await onRequest({
    request: new Request(origin + path + "session"), env: {}, params: { action: "session" },
  });
  assert.deepEqual(await response.json(), { available: false, connected: false });
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
});

test("Nexon authorization, scoped lookup, refresh and logout work without exposing tokens or raw IDs",
  { skip: !sqlite }, async (t) => {
    const db = new sqlite.DatabaseSync(":memory:");
    t.after(() => db.close());
    db.exec(readFileSync(new URL("../migrations/nexon-open-id.sql", import.meta.url), "utf8"));
    const binding = {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...params) {
            return {
              first: async () => statement.get(...params) ?? null,
              run: async () => statement.run(...params),
            };
          },
        };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const results = await Promise.all(statements.map((statement) => statement.run()));
          db.exec("COMMIT");
          return results;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    };
    const env = {
      NEXON_SESSIONS: binding, NEXON_OPEN_ID_ORIGIN: origin,
      NEXON_API_KEY: "example-appearance-key",
      NEXON_OPEN_ID_CLIENT_ID: "client-example",
      NEXON_OPEN_ID_CLIENT_SECRET: "client-secret-example",
    };
    const request = (action, spec = "", cookie = "", init = {}) => onRequest({
      request: new Request(origin + path + action + spec, {
        ...init,
        headers: { Cookie: cookie, ...init.headers },
      }),
      env, params: { action },
    });
    const cookiePart = (response, name) =>
      response.headers.getSetCookie().find((value) => value.startsWith(name + "=")).split(";")[0];
    let tokenCalls = 0;
    let refreshCalls = 0;
    let schedulerCalls = 0;
    let denyToken = false;
    const diagnostics = t.mock.method(console, "warn", () => {});
    t.mock.method(globalThis, "fetch", async (url, init) => {
      assert.equal(init.redirect, "manual");
      if (url === "https://openid.nexon.com/oauth2/token") {
        tokenCalls++;
        assert.equal(init.method, "POST");
        assert.equal(init.headers["Content-Type"], "application/x-www-form-urlencoded");
        assert.equal(init.body.get("client_secret"), env.NEXON_OPEN_ID_CLIENT_SECRET);
        if (init.body.get("grant_type") === "refresh_token") {
          refreshCalls++;
          assert.equal(init.body.get("refresh_token"), "private-refresh-1");
          await new Promise((resolve) => setTimeout(resolve, 30));
        } else {
          assert.equal(init.body.get("grant_type"), "authorization_code");
          assert.equal(init.body.get("code"), "approved");
          assert.equal(init.body.get("redirect_uri"), origin + path + "callback");
        }
        if (denyToken) return Response.json({
          error: { name: "OPENAPI00005", message: "private diagnostic from provider" },
        }, { status: 401 });
        const issued = {
          token_type: "Bearer", access_token: "private-access-" + tokenCalls, expires_in: 1800,
          refresh_token: "private-refresh-" + tokenCalls, refresh_token_expires_in: 1209600,
        };
        if (init.body.get("grant_type") !== "refresh_token") return Response.json(issued);
        return Response.json({ result: {
          token_type: issued.token_type, access_token: issued.access_token, refresh_token: issued.refresh_token,
        } });
      }
      if (url.endsWith("/character/basic?ocid=private-character")) {
        assert.equal(init.headers["x-nxopen-api-key"], env.NEXON_API_KEY);
        return Response.json({
          character_name: "테스트", world_name: "루나", character_level: 281,
          character_image: "https://open.api.nexon.com/static/maplestory/character/look/new.png",
        });
      }
      assert.match(init.headers.Authorization, /^Bearer private-access-\d+$/);
      if (url.endsWith("/userinfo")) return Response.json({
        result: { uid: "private-uid", scope: ["maplestory.characterlist", "maplestory.scheduler"] },
      });
      if (url.endsWith("/character/list")) return Response.json({
        account_list: [{ account_id: "private-account", character_list: [
          { ocid: "private-character", character_name: "테스트", world_name: "루나", character_level: 280 },
        ] }],
      });
      assert.ok(url.endsWith("/scheduler/character-state?ocid=private-character"));
      schedulerCalls++;
      return Response.json({
        date: "2026-12-02", character_name: "테스트", world_name: "루나",
        boss_contents: [{ content_name: "스우", cycle: "bossWeekly", difficulty: "normal",
          registration_flag: true, complete_flag: true, internal: "private-extra" }],
      });
    });

    async function begin() {
      const start = await request("login", "?flow=import");
      assert.equal(start.status, 303);
      const target = new URL(start.headers.get("Location"));
      assert.equal(target.origin, "https://openid.nexon.com");
      assert.equal(target.searchParams.get("scope"), "maplestory.characterlist,maplestory.scheduler");
      assert.equal(target.searchParams.get("redirect_uri"), origin + path + "callback");
      return {
        state: target.searchParams.get("state"),
        cookie: cookiePart(start, "__Host-ledger-nexon-state"),
      };
    }
    async function connect({ state, cookie }) {
      const callback = await request("callback", "?code=approved&state=" + state, cookie);
      assert.equal(callback.headers.get("Location"), "/?nexon=connected&flow=import");
      assert.ok(callback.headers.getSetCookie().every((entry) => /Secure; HttpOnly; SameSite=Lax/.test(entry)));
      return cookiePart(callback, "__Host-ledger-nexon-session");
    }
    const login = await begin();
    const wrong = await request("callback", "?code=approved&state=wrong", login.cookie);
    assert.equal(wrong.headers.get("Location"), "/?nexon=invalid&flow=sync");
    assert.equal(tokenCalls, 0);
    const session = await connect(login);
    assert.equal((await request("callback", "?code=approved&state=" + login.state, login.cookie)).headers.get("Location"),
      "/?nexon=invalid&flow=sync");
    assert.equal(tokenCalls, 1);
    const row = db.prepare("SELECT * FROM nexon_sessions").get();
    assert.doesNotMatch(JSON.stringify(row), /private-access|private-refresh|private-uid/);
    assert.ok(!session.includes(row.id));
    assert.deepEqual(await (await request("session", "", session)).json(), { available: true, connected: true });

    db.exec("UPDATE nexon_sessions SET access_until = 0");
    const lookups = await Promise.all([request("roster", "", session), request("roster", "", session)]);
    assert.equal(refreshCalls, 1);
    const roster = await lookups[0].json();
    assert.ok(lookups.every((response) => response.ok));
    assert.doesNotMatch(JSON.stringify(roster), /private-account|private-character/);
    const [{ character_list: [owner] }] = roster.account_list;
    const lookup = "?ocid=" + encodeURIComponent(owner.ocid);
    const appearance = await (await request("appearance", lookup, session)).json();
    assert.equal(appearance.character_level, 281);
    assert.match(appearance.character_image, /new\.png$/);
    assert.doesNotMatch(JSON.stringify(appearance), /private-character|example-appearance-key/);
    const scheduler = await (await request("scheduler", lookup, session)).json();
    assert.equal(scheduler.boss_contents[0].complete_flag, true);
    assert.doesNotMatch(JSON.stringify(scheduler), /private-extra/);
    const anotherSession = await connect(await begin());
    assert.equal((await request("scheduler", lookup, anotherSession)).status, 400);
    assert.equal(schedulerCalls, 1);
    assert.equal((await request("logout", "", session, { method: "POST", headers: { Origin: "https://other.example" } })).status, 403);
    assert.equal((await request("logout", "", session, { method: "POST", headers: { Origin: origin } })).status, 204);
    assert.equal((await request("roster", "", session)).status, 401);

    denyToken = true;
    const deniedLogin = await begin();
    const denied = await request("callback", "?code=approved&state=" + deniedLogin.state, deniedLogin.cookie);
    assert.equal(denied.headers.get("Location"), "/?nexon=token_failed&flow=import&nexon_error=OPENAPI00005");
    assert.doesNotMatch(JSON.stringify(diagnostics.mock.calls[0].arguments), /private diagnostic|private-refresh|client-secret/);
  });
