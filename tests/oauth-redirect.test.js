"use strict";

// Яндекс.OAuth сверяет redirect_uri с Callback URI приложения посимвольно.
// Эти тесты фиксируют поведение, из-за которого вход отваливался с
// «400 redirect_uri не совпадает с Callback URL»:
//  - сайт открыт как /audiobook-catalog/index.html (PWA-ярлык) — адрес возврата
//    должен приходить к каноническому /audiobook-catalog/;
//  - адрес возврата должен быть одинаковым в authorize и в обмене code -> token;
//  - YANDEX_REDIRECT_URI из настроек функции имеет приоритет над клиентским.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { buildDomHarness } = require("./helpers/dom-harness");

const html = fs.readFileSync(path.resolve(__dirname, "../index.html"), "utf8");

function bootstrapFetch(payload) {
  return async (url) => {
    const u = new URL(String(url));
    const action = u.searchParams.get("action");
    if (action === "public/bootstrap") {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          authEnabled: true,
          yandexClientId: "cid_123",
          ...payload,
        }),
        text: async () => "{}",
      };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => "{}" };
  };
}

test("client: redirect_uri нормализуется к каталоговому виду (PWA-ярлык index.html)", () => {
  const { T, loc } = buildDomHarness(html, { apiBaseUrlOverride: "", hash: "#auth" });

  // Каноническая форма.
  assert.equal(
    T.normalizeOAuthRedirectUri("https://seva41seva.github.io/audiobook-catalog/"),
    "https://seva41seva.github.io/audiobook-catalog/"
  );
  // PWA-ярлык (manifest.start_url = "./index.html") — самый частый источник расхождения.
  assert.equal(
    T.normalizeOAuthRedirectUri("https://seva41seva.github.io/audiobook-catalog/index.html"),
    "https://seva41seva.github.io/audiobook-catalog/"
  );
  // Без завершающего слэша.
  assert.equal(
    T.normalizeOAuthRedirectUri("https://seva41seva.github.io/audiobook-catalog"),
    "https://seva41seva.github.io/audiobook-catalog/"
  );
  // Корень домена и локальный сервер не ломаются.
  assert.equal(T.normalizeOAuthRedirectUri("https://example.com/"), "https://example.com/");
  assert.equal(T.normalizeOAuthRedirectUri("http://localhost:8080"), "http://localhost:8080/");
  // Пустое значение — пустая строка (а не «undefined/»).
  assert.equal(T.normalizeOAuthRedirectUri(""), "");

  // Текущий адрес страницы тоже нормализуется.
  loc.pathname = "/audiobook-catalog/index.html";
  assert.equal(T.getOAuthRedirectUri(), "https://seva41seva.github.io/audiobook-catalog/");
});

test("client: YANDEX_REDIRECT_URI со шлюза используется как есть и кнопка входа шлёт его в authorize", async () => {
  const registered = "https://seva41seva.github.io/audiobook-catalog/index.html";
  const { T, loc } = buildDomHarness(html, {
    apiBaseUrlOverride: "https://functions.yandexcloud.net/test",
    hash: "#auth",
    fetchImpl: bootstrapFetch({ yandexRedirectUri: registered }),
  });

  // Пользователь открыл каталог по короткому адресу, но зарегистрирован другой —
  // приоритет у настройки сервера, иначе Яндекс снова ответит 400.
  loc.pathname = "/audiobook-catalog/";
  T.setBootstrapForTest({ yandexClientId: "cid_123", yandexRedirectUri: registered });
  assert.equal(T.getOAuthRedirectUri(), registered);

  T.dom.yandexAdminLoginBtn.click();
  await new Promise((r) => setTimeout(r, 0));

  assert.ok(loc.__lastAuthorize, "кнопка должна уводить на oauth.yandex.ru");
  const url = new URL(loc.__lastAuthorize);
  assert.equal(url.origin + url.pathname, "https://oauth.yandex.ru/authorize");
  assert.equal(url.searchParams.get("redirect_uri"), registered);
  assert.equal(url.searchParams.get("client_id"), "cid_123");

  // redirect_uri сохраняется вместе со state — при возврате обмен кода на токен
  // пойдёт с тем же адресом.
  const saved = T.loadJSON("yd-oauth-state-v1", null);
  assert.equal(saved.redirectUri, registered);
  assert.equal(saved.state, url.searchParams.get("state"));
});

test("client: без настройки на сервере в authorize уходит нормализованный адрес", async () => {
  const { T, loc } = buildDomHarness(html, {
    apiBaseUrlOverride: "https://functions.yandexcloud.net/test",
    hash: "#auth",
    fetchImpl: bootstrapFetch({}),
  });
  loc.pathname = "/audiobook-catalog/index.html";
  T.setBootstrapForTest({ yandexClientId: "cid_123", yandexRedirectUri: "" });

  T.dom.yandexAdminLoginBtn.click();
  await new Promise((r) => setTimeout(r, 0));

  const url = new URL(loc.__lastAuthorize);
  assert.equal(url.searchParams.get("redirect_uri"), "https://seva41seva.github.io/audiobook-catalog/");
});

test("client: ошибка про redirect_uri объясняет, какой адрес указать в Callback URI", () => {
  const { T } = buildDomHarness(html, { apiBaseUrlOverride: "", hash: "#auth" });
  const hint = T.oauthRedirectHint(
    new Error("redirect_uri не совпадает с Callback URL, указанным при регистрации приложения"),
    "https://seva41seva.github.io/audiobook-catalog/"
  );
  assert.match(hint, /Callback URI/);
  assert.match(hint, /YANDEX_REDIRECT_URI/);
  assert.match(hint, /https:\/\/seva41seva\.github\.io\/audiobook-catalog\//);
  // Для посторонних ошибок подсказка не добавляется.
  assert.equal(T.oauthRedirectHint(new Error("Неверный PIN"), "https://x/"), "");
});

test("gateway: redirect_uri берётся из YANDEX_REDIRECT_URI, иначе из запроса клиента", async () => {
  const envBackup = { ...process.env };
  process.env.YANDEX_CLIENT_ID = "cid_123";
  process.env.YANDEX_CLIENT_SECRET = "csec_456";
  delete process.env.YANDEX_REDIRECT_URI;

  const origFetch = global.fetch;
  const modPath = path.resolve(__dirname, "../cloud-function/index.js");
  delete require.cache[modPath];
  const gw = require(modPath);

  const tokenBodies = [];
  global.fetch = async (url, options = {}) => {
    const u = new URL(String(url));
    if (u.origin === "https://oauth.yandex.ru" && u.pathname === "/token") {
      tokenBodies.push(new URLSearchParams(options.body || ""));
      return { ok: true, status: 200, json: async () => ({ access_token: "acc", expires_in: 3600 }), text: async () => "{}" };
    }
    throw new Error("Unexpected fetch: " + url);
  };

  try {
    // 1. Без настройки: используется адрес, присланный клиентом.
    assert.equal(gw._internal.getYandexRedirectUri(), "");
    assert.equal(gw._internal.resolveOAuthRedirectUri("https://site.example/app/"), "https://site.example/app/");
    await gw._internal.exchangeAuthCode("code_1", gw._internal.resolveOAuthRedirectUri("https://site.example/app/"));
    assert.equal(tokenBodies[0].get("redirect_uri"), "https://site.example/app/");

    // 2. С настройкой: она главнее (пробелы по краям обрезаются).
    process.env.YANDEX_REDIRECT_URI = "  https://seva41seva.github.io/audiobook-catalog/index.html  ";
    assert.equal(gw._internal.getYandexRedirectUri(), "https://seva41seva.github.io/audiobook-catalog/index.html");
    assert.equal(
      gw._internal.resolveOAuthRedirectUri("https://seva41seva.github.io/audiobook-catalog/"),
      "https://seva41seva.github.io/audiobook-catalog/index.html"
    );
    await gw._internal.exchangeAuthCode("code_2", gw._internal.resolveOAuthRedirectUri("https://seva41seva.github.io/audiobook-catalog/"));
    assert.equal(tokenBodies[1].get("redirect_uri"), "https://seva41seva.github.io/audiobook-catalog/index.html");

    // 3. public/bootstrap отдаёт адрес клиенту, чтобы он отправил его в authorize.
    global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => "" });
    const boot = await gw.handler({
      httpMethod: "GET",
      headers: { origin: "https://seva41seva.github.io" },
      queryStringParameters: { action: "public/bootstrap" },
      body: "",
    });
    const bootData = JSON.parse(boot.body);
    assert.equal(bootData.yandexRedirectUri, "https://seva41seva.github.io/audiobook-catalog/index.html");
  } finally {
    global.fetch = origFetch;
    Object.keys(process.env).forEach((k) => {
      if (!(k in envBackup)) delete process.env[k];
      else process.env[k] = envBackup[k];
    });
  }
});
