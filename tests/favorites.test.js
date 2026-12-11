"use strict";

// Избранное (звёздочка): личный список книг каждого пользователя,
// кнопка-звезда на странице книги, раздел на главной и статистика в админке.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { buildDomHarness } = require("./helpers/dom-harness");

const HTML = fs.readFileSync(path.resolve(__dirname, "../index.html"), "utf8");

function findNodeWithText(node, substr) {
  if (!node) return null;
  if (String(node.textContent || "").includes(substr)) return node;
  if (String(node.innerHTML || "").includes(substr)) return node;
  for (const ch of node.children || []) {
    const found = findNodeWithText(ch, substr);
    if (found) return found;
  }
  return null;
}

function mkBook(T, bookPath, name) {
  const r = T.createEmptyFolderRecord(bookPath, name);
  r.loaded = true;
  r.audios = [{ name: "01.mp3", path: bookPath + "/01.mp3", size: 100 }];
  r.descLoaded = true;
  return r;
}

test("favorites: toggle add/remove, per-user isolation, payload & cloud merge", () => {
  const { T, lsMap } = buildDomHarness(HTML, { apiBaseUrlOverride: "" });
  T.setUserForTest({ id: "u_fav", name: "Фанат", role: "user" }, "tok_fav");

  // Пусто по умолчанию
  assert.equal(Object.keys(T.loadFavorites()).length, 0);
  assert.equal(T.isFavoriteBook("/Книга А"), false);

  // Добавляем и убираем звёздочкой
  T.toggleFavorite("/Книга А", "Книга А");
  assert.equal(T.isFavoriteBook("/Книга А"), true);
  assert.equal(T.loadFavorites()["/Книга А"].bookName, "Книга А");
  assert.ok(T.loadFavorites()["/Книга А"].addedAt > 0);

  T.toggleFavorite("/Книга Б", "Книга Б");
  assert.equal(Object.keys(T.loadFavorites()).length, 2);

  // setFavorite(false) убирает
  T.setFavorite("/Книга А", false);
  assert.equal(T.isFavoriteBook("/Книга А"), false);
  assert.equal(T.isFavoriteBook("/Книга Б"), true);

  // Нормализация: массив и карта с true/числом тоже принимаются
  assert.deepEqual(Object.keys(T.normalizeFavoritesMap(["/X", { bookPath: "/Y", bookName: "Y" }])), ["/X", "/Y"]);
  assert.equal(T.normalizeFavoritesMap({ "/Z": true })["/Z"].bookPath, "/Z");
  assert.equal(T.normalizeFavoritesMap({ "/Z": 123 })["/Z"].addedAt, 123);

  // buildProgressPayload несёт избранное в облако
  const payload = T.buildProgressPayload();
  assert.equal(payload.favorites["/Книга Б"].bookName, "Книга Б");
  assert.ok(payload.favoritesMeta["/Книга Б"] > 0);
  assert.ok(payload.favoritesUpdatedAt >= payload.favoritesMeta["/Книга Б"]);

  // applyCloudProgress: удалённая локально книга не воскресает от старого облака,
  // а добавленная в облаке — появляется локально
  const removedAt = T.loadFavoritesMeta()["/Книга А"];
  T.applyCloudProgress({
    favorites: { "/Книга А": { bookPath: "/Книга А", bookName: "Книга А", addedAt: removedAt - 1000 } },
    favoritesMeta: { "/Книга А": removedAt - 1000 },
  });
  assert.equal(T.isFavoriteBook("/Книга А"), false, "stale remote add must not resurrect a locally removed favorite");

  T.applyCloudProgress({
    favorites: { "/Книга В": { bookPath: "/Книга В", bookName: "Книга В", addedAt: Date.now() } },
    favoritesMeta: { "/Книга В": Date.now() },
  });
  assert.equal(T.isFavoriteBook("/Книга В"), true, "remote favorite appears locally");
  assert.equal(T.isFavoriteBook("/Книга Б"), true, "local favorites survive a remote merge");

  // Очистка истории избранное не трогает
  T.clearAllHistory({ skipConfirm: true });
  assert.equal(T.isFavoriteBook("/Книга Б"), true, "clearing history keeps favorites");

  // Изоляция по пользователю: у другого пользователя свой список
  T.setUserForTest({ id: "u_other", name: "Другой", role: "user" }, "tok_other");
  assert.equal(T.storageKeyFor("favorites"), "yd-player-u-v2::u_other::favorites");
  assert.equal(Object.keys(T.loadFavorites()).length, 0);
  assert.ok(lsMap.has("yd-player-u-v2::u_fav::favorites"));
});

test("favorites: star button on book page (visible for books, hidden for sections) + favorites filter", async () => {
  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "" });

  const bookA = mkBook(T, "/Книга А", "Книга А");
  const bookB = mkBook(T, "/Книга Б", "Книга Б");
  const section = T.createEmptyFolderRecord("/Раздел", "Раздел");
  section.loaded = true;
  section.dirs = [{ name: "Книга А", path: "/Книга А" }];
  const root = T.createEmptyFolderRecord("/", "Аудиотека");
  root.loaded = true;
  root.dirs = [{ name: "Книга А", path: "/Книга А" }, { name: "Книга Б", path: "/Книга Б" }, { name: "Раздел", path: "/Раздел" }];
  T.foldersByPath.set("/", root);
  T.foldersByPath.set("/Книга А", bookA);
  T.foldersByPath.set("/Книга Б", bookB);
  T.foldersByPath.set("/Раздел", section);

  // Раздел: звёздочки нет (как «Слушать»/«Отметить прослушанной»)
  await T.openBookPage("/Раздел");
  assert.equal(T.dom.bookFavoriteBtn.classList.contains("hidden"), true, "star hidden in a section folder");

  // Книга: звёздочка видна, клик добавляет в избранное, повторный — убирает
  await T.openBookPage("/Книга А");
  assert.equal(T.dom.bookFavoriteBtn.classList.contains("hidden"), false, "star visible on a book page");
  assert.equal(T.dom.bookFavoriteText.textContent, "В избранное");
  T.dom.bookFavoriteBtn.click();
  assert.equal(T.isFavoriteBook("/Книга А"), true);
  assert.equal(T.dom.bookFavoriteText.textContent, "★ В избранном");
  assert.equal(T.dom.bookFavoriteBtn.getAttribute("aria-pressed"), "true");
  T.dom.bookFavoriteBtn.click();
  assert.equal(T.isFavoriteBook("/Книга А"), false);
  assert.equal(T.dom.bookFavoriteText.textContent, "В избранное");

  // Фильтр «Избранное» в строке поиска: пусто -> подсказка, с избранным -> только избранные книги
  T.setCatalogStatusFilterForTest("favorites");
  T.renderCatalog();
  assert.ok(findNodeWithText(T.dom.catalogContent, "В избранном пока нет книг"), "empty favorites shows a hint");

  T.toggleFavorite("/Книга А", "Книга А");
  T.toggleFavorite("/Книга Б", "Книга Б");
  T.renderCatalog();
  assert.ok(findNodeWithText(T.dom.catalogContent, "Книга А"), "favorite book rendered");
  assert.ok(findNodeWithText(T.dom.catalogContent, "Книга Б"), "favorite book rendered");
  assert.equal(findNodeWithText(T.dom.catalogContent, "Раздел"), null, "sections are not shown in the favorites filter");

  // Убираем всё — снова подсказка
  T.setFavorite("/Книга А", false, null, { skipToast: true });
  T.setFavorite("/Книга Б", false, null, { skipToast: true });
  T.renderCatalog();
  assert.ok(findNodeWithText(T.dom.catalogContent, "В избранном пока нет книг"));
});

test("favorites: «Избранное» is a filter chip next to search, not a separate shelf", async () => {
  // Кнопки фильтров идут по порядку: Все, В процессе, Прослушанные, Избранное.
  const chips = Array.from(HTML.matchAll(/data-status-filter="([a-z_]+)"/g)).map((m) => m[1]);
  assert.deepEqual(chips, ["all", "in_progress", "done", "favorites"], "filter chips order");
  assert.ok(/data-status-filter="favorites"[^>]*>Избранное</.test(HTML), "favorites chip label");
  assert.equal(HTML.includes("favoritesShelf"), false, "separate favorites shelf removed from markup");

  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "" });
  const mk = (p) => {
    const r = T.createEmptyFolderRecord(p, p.slice(1));
    r.loaded = true;
    r.descLoaded = true;
    r.audios = [{ name: "01.mp3", path: p + "/01.mp3", size: 100 }];
    return r;
  };
  const root = T.createEmptyFolderRecord("/", "Аудиотека");
  root.loaded = true;
  root.dirs = ["/Книга А", "/Книга Б", "/Книга В"].map((p) => ({ name: p.slice(1), path: p }));
  T.foldersByPath.set("/", root);
  ["/Книга А", "/Книга Б", "/Книга В"].forEach((p) => T.foldersByPath.set(p, mk(p)));

  T.renderCatalog();
  ["Книга А", "Книга Б", "Книга В"].forEach((n) => assert.ok(findNodeWithText(T.dom.catalogContent, n), n + " shown with «Все»"));

  T.toggleFavorite("/Книга А", "Книга А");
  T.toggleFavorite("/Книга В", "Книга В");

  T.setCatalogStatusFilterForTest("favorites");
  T.renderCatalog();
  assert.ok(findNodeWithText(T.dom.catalogContent, "Книга А"), "favorite 1 shown");
  assert.ok(findNodeWithText(T.dom.catalogContent, "Книга В"), "favorite 2 shown");
  assert.equal(findNodeWithText(T.dom.catalogContent, "Книга Б"), null, "non-favorite book hidden by the filter");

  // Поиск работает внутри избранного
  T.setCatalogSearchQueryForTest("Книга В");
  T.renderCatalog();
  assert.ok(findNodeWithText(T.dom.catalogContent, "Книга В"));
  assert.equal(findNodeWithText(T.dom.catalogContent, "Книга А"), null, "search narrows the favorites list");

  // Возврат ко «Все» — каталог снова целиком
  T.setCatalogSearchQueryForTest("");
  T.setCatalogStatusFilterForTest("all");
  T.renderCatalog();
  ["Книга А", "Книга Б", "Книга В"].forEach((n) => assert.ok(findNodeWithText(T.dom.catalogContent, n), n + " back with «Все»"));
});

test("favorites: admin «★ Избранное» collapsible list shows book + star + user count", () => {
  assert.equal(HTML.includes('id="adminFavoriteStatsToggle"'), true, "admin favorites toggle exists");
  assert.equal(HTML.includes('id="adminFavoriteStatsList"'), true, "admin favorites list exists");

  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "" });
  const toggle = T.dom.adminFavoriteStatsToggle;
  const list = T.dom.adminFavoriteStatsList;

  // По умолчанию свёрнут, как «Прослушанные книги»
  assert.equal(list.classList.contains("hidden"), true, "list collapsed by default");
  toggle.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(list.classList.contains("hidden"), false, "list expanded on click");
  toggle.click();
  assert.equal(list.classList.contains("hidden"), true, "list collapsed again");

  // Рендер статистики: «Название книги» + ★ + число пользователей
  T.renderAdminDashboard(null, {
    config: {},
    totals: { totalUsers: 2, blockedUsers: 0, activeLast7d: 2, totalCompletedFiles: 0, totalListenedHours: 0 },
    users: [],
    bookStats: [],
    favoriteStats: [
      { bookPath: "/Книга А", bookName: "Книга А", favoriteUsers: 3, lastAddedAt: Date.now() },
      { bookPath: "/Книга Б", bookName: "Книга Б", favoriteUsers: 1, lastAddedAt: Date.now() },
    ],
  });
  assert.equal(list.children.length, 2);
  const first = list.children[0];
  assert.ok(findNodeWithText(first, "Книга А"), "book title rendered");
  assert.ok(findNodeWithText(first, "★"), "star rendered");
  assert.ok(findNodeWithText(first, "3"), "favorite user count rendered");
  assert.ok(String(T.dom.adminFavoriteStatsCount.textContent).includes("2"), "count badge shows distinct books");

  // Пустое избранное — понятное сообщение
  T.renderAdminDashboard(null, { config: {}, totals: {}, users: [], bookStats: [], favoriteStats: [] });
  assert.ok(String(list.innerHTML).includes("избранное"), "empty favorites message rendered");
});

test("favorites: server merge keeps per-book add/remove and ignores history clearing", () => {
  const gw = require("../cloud-function/index.js");
  const { mergeProgressDocuments, normalizeFavoritesMap, createEmptyProgress } = gw._internal;

  // Нормализация на сервере: массив, карта true/число/объект
  assert.deepEqual(Object.keys(normalizeFavoritesMap(["/A"])), ["/A"]);
  assert.equal(normalizeFavoritesMap({ "/A": true })["/A"].bookPath, "/A");
  assert.equal(normalizeFavoritesMap({ "/A": { bookName: "A", addedAt: 5 } })["/A"].addedAt, 5);
  assert.deepEqual(createEmptyProgress("u1").favorites, {});

  const base = Date.now() - 100000;
  // Добавление синхронизируется
  let merged = mergeProgressDocuments(null, {
    favorites: { "/Книга 1": { bookPath: "/Книга 1", bookName: "Книга 1", addedAt: base } },
    favoritesMeta: { "/Книга 1": base },
  }, "u1");
  assert.equal(merged.favorites["/Книга 1"].bookName, "Книга 1");

  // Удаление (tombstone новее) побеждает старое добавление
  merged = mergeProgressDocuments(merged, {
    favorites: {},
    favoritesMeta: { "/Книга 1": base + 5000 },
  }, "u1");
  assert.equal(merged.favorites["/Книга 1"], undefined, "newer removal wins");

  // Старое добавление не воскрешает удалённую книгу
  merged = mergeProgressDocuments(merged, {
    favorites: { "/Книга 1": { bookPath: "/Книга 1", bookName: "Книга 1", addedAt: base } },
    favoritesMeta: { "/Книга 1": base },
  }, "u1");
  assert.equal(merged.favorites["/Книга 1"], undefined, "stale add does not resurrect");

  // Разные книги с разных устройств не затирают друг друга
  merged = mergeProgressDocuments(merged, {
    favorites: { "/Книга 2": { bookPath: "/Книга 2", bookName: "Книга 2", addedAt: base + 9000 } },
    favoritesMeta: { "/Книга 2": base + 9000 },
  }, "u1");
  assert.equal(merged.favorites["/Книга 2"].bookName, "Книга 2");

  // Массивный формат (старый клиент) тоже принимается
  merged = mergeProgressDocuments(merged, { favorites: ["/Книга 3"] }, "u1");
  assert.equal(merged.favorites["/Книга 3"].bookPath, "/Книга 3");
  assert.equal(merged.favorites["/Книга 2"].bookName, "Книга 2", "array sync does not drop existing favorites");

  // Очистка истории избранное не сносит
  merged = mergeProgressDocuments(merged, { historyClearedAt: base + 20000 }, "u1");
  assert.ok(merged.favorites["/Книга 2"], "history clearing keeps favorites");
  assert.ok(merged.favorites["/Книга 3"], "history clearing keeps favorites");
});

test("favorites: old cloud function (not deployed) is detected and reported in UI, data kept locally", () => {
  // Ветка с сайтом обновляется коммитом, а функцию в Yandex Cloud нужно выкладывать вручную.
  // Пока это не сделано, избранное должно работать локально и честно предупреждать об этом.
  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "https://functions.yandexcloud.net/testfunc" });
  T.setUserForTest({ id: "u_old", name: "Админ", role: "admin" }, "tok_old");
  T.toggleFavorite("/Книга А", "Книга А");

  // Ответ СТАРОЙ функции: ни favorites, ни features
  T.applyCloudProgress({ version: 2, userId: "u_old", tracks: {}, bookmarks: {}, bookmarksMeta: {}, settings: {} });
  assert.equal(T.isFavoriteBook("/Книга А"), true, "favorites are not lost when the server is old");
  assert.equal(T.getState().cloudFavoritesSupported, false, "old function detected");

  T.setCatalogStatusFilterForTest("favorites");
  T.renderCatalog();
  const warnNode = findNodeWithText(T.dom.catalogContent, "только на этом устройстве");
  assert.ok(warnNode, "favorites filter warns that sync is unavailable");

  T.renderAdminDashboard(null, { config: {}, totals: {}, users: [], bookStats: [] });
  assert.ok(String(T.dom.adminFavoriteStatsList.innerHTML).includes("не обновлена"), "admin explains the function is not updated");

  // Ответ НОВОЙ функции: features:["favorites"]
  T.applyCloudProgress(
    { version: 2, userId: "u_old", favorites: {}, favoritesMeta: {}, tracks: {}, bookmarks: {}, bookmarksMeta: {}, settings: {} },
    ["favorites"]
  );
  assert.equal(T.getState().cloudFavoritesSupported, true);
  T.renderCatalog();
  assert.equal(findNodeWithText(T.dom.catalogContent, "только на этом устройстве"), null, "warning disappears after the function is updated");

  T.renderAdminDashboard(null, { config: {}, totals: {}, users: [], bookStats: [], features: ["favorites"], favoriteStats: [] });
  assert.equal(String(T.dom.adminFavoriteStatsList.innerHTML).includes("не обновлена"), false);
  assert.ok(String(T.dom.adminFavoriteStatsList.innerHTML).includes("Пока никто не добавил"));
});

// --- Сквозной тест шлюза: sync избранного -> admin/stats «★ Избранное» ---
function createMockPlatform() {
  const appFiles = new Map();
  const appDirs = new Set(["app:/"]);
  const publicTree = {
    "/": { name: "Аудиотека", items: [
      { type: "dir", name: "Книга 1", path: "/Книга 1" },
      { type: "dir", name: "Книга 2", path: "/Книга 2" },
    ] },
    "/Книга 1": { name: "Книга 1", items: [
      { type: "file", name: "01.mp3", path: "/Книга 1/01.mp3", size: 1200, mime_type: "audio/mpeg" },
    ] },
    "/Книга 2": { name: "Книга 2", items: [
      { type: "file", name: "01.mp3", path: "/Книга 2/01.mp3", size: 1200, mime_type: "audio/mpeg" },
    ] },
  };
  let uploadSeq = 0;
  const pendingUploads = new Map();
  let currentYandexUser = { id: "100500", login: "admin_user", display_name: "Админ" };
  async function mockFetch(url, options = {}) {
    const u = new URL(String(url));
    const method = (options.method || "GET").toUpperCase();
    const headers = options.headers || {};
    if (u.origin === "https://oauth.yandex.ru" && u.pathname === "/token") {
      const params = new URLSearchParams(options.body || "");
      if (params.get("grant_type") === "authorization_code") return jsonRes(200, { access_token: "acc_admin_1", refresh_token: "ref_admin_1", expires_in: 3600 });
      if (params.get("grant_type") === "refresh_token") return jsonRes(200, { access_token: "acc_admin_refreshed", refresh_token: params.get("refresh_token"), expires_in: 3600 });
    }
    if (u.origin === "https://login.yandex.ru" && u.pathname === "/info") return jsonRes(200, currentYandexUser);
    if (u.origin === "https://cloud-api.yandex.net") {
      if (u.pathname === "/v1/disk/public/resources") {
        const node = publicTree[u.searchParams.get("path") || "/"];
        if (!node) return jsonRes(404, { message: "Not found" });
        return jsonRes(200, { type: "dir", name: node.name, _embedded: { items: node.items, total: node.items.length } });
      }
      if (u.pathname === "/v1/disk/public/resources/download") {
        return jsonRes(200, { href: "https://dl.mock.yandex.net/public?path=" + encodeURIComponent(u.searchParams.get("path") || "") });
      }
      const auth = headers.Authorization || headers.authorization || "";
      if (!auth.startsWith("OAuth ")) return jsonRes(401, { message: "Unauthorized" });
      const diskPath = u.searchParams.get("path") || "";
      if (u.pathname === "/v1/disk/resources" && method === "PUT") {
        if (appDirs.has(diskPath)) return jsonRes(409, { message: "Exists" });
        appDirs.add(diskPath);
        return jsonRes(201, { path: diskPath });
      }
      if (u.pathname === "/v1/disk/resources" && method === "DELETE") {
        appFiles.delete(diskPath); appDirs.delete(diskPath);
        return { ok: true, status: 204, json: async () => ({}), text: async () => "" };
      }
      if (u.pathname === "/v1/disk/resources" && method === "GET") {
        if (appDirs.has(diskPath)) {
          const prefix = diskPath.endsWith("/") ? diskPath : diskPath + "/";
          const items = [];
          for (const k of appFiles.keys()) {
            if (k.startsWith(prefix) && !k.slice(prefix.length).includes("/")) items.push({ type: "file", name: k.slice(prefix.length), path: k });
          }
          return jsonRes(200, { type: "dir", _embedded: { items, total: items.length } });
        }
        if (appFiles.has(diskPath)) return jsonRes(200, { type: "file", path: diskPath });
        return jsonRes(404, { message: "Not found" });
      }
      if (u.pathname === "/v1/disk/resources/download") {
        if (!appFiles.has(diskPath)) return jsonRes(404, { message: "Not found" });
        return jsonRes(200, { href: "https://dl.mock.yandex.net/app?path=" + encodeURIComponent(diskPath) });
      }
      if (u.pathname === "/v1/disk/resources/upload") {
        const upId = "u" + ++uploadSeq;
        pendingUploads.set(upId, diskPath);
        return jsonRes(200, { href: "https://ul.mock.yandex.net/" + upId, method: "PUT" });
      }
    }
    if (u.origin === "https://dl.mock.yandex.net" && u.pathname === "/app") {
      const dp = u.searchParams.get("path");
      if (!appFiles.has(dp)) return { ok: false, status: 404, text: async () => "" };
      return { ok: true, status: 200, text: async () => appFiles.get(dp) };
    }
    if (u.origin === "https://dl.mock.yandex.net" && u.pathname === "/public") {
      return { ok: true, status: 200, arrayBuffer: async () => Buffer.from("text").buffer };
    }
    if (u.origin === "https://ul.mock.yandex.net") {
      appFiles.set(pendingUploads.get(u.pathname.slice(1)), String(options.body || ""));
      return { ok: true, status: 201, text: async () => "" };
    }
    throw new Error("Unexpected fetch: " + url);
  }
  function jsonRes(status, obj) {
    return { ok: status >= 200 && status < 300, status, json: async () => obj, text: async () => JSON.stringify(obj) };
  }
  return { mockFetch, appFiles, setYandexUser(u) { currentYandexUser = u; } };
}

async function invoke(handler, action, method = "GET", { body, query, token } = {}) {
  const res = await handler({
    httpMethod: method,
    headers: { origin: "https://seva41seva.github.io", ...(token ? { "x-session-token": token } : {}) },
    queryStringParameters: { action, ...(query || {}) },
    body: body ? JSON.stringify(body) : "",
  });
  return { statusCode: res.statusCode, data: res.body ? JSON.parse(res.body) : null };
}

test("favorites: gateway sync -> admin stats aggregates ★ counts across users", async () => {
  const envBackup = { ...process.env };
  process.env.YANDEX_CLIENT_ID = "cid_123";
  process.env.YANDEX_CLIENT_SECRET = "csec_456";
  process.env.ADMIN_YANDEX_ID = "100500,admin_user";
  process.env.SESSION_SECRET = "super-secret-key-for-tests-123456";
  process.env.CATALOG_PUBLIC_URL = "https://disk.yandex.com/d/Qb_HBohs2k5iEg";
  delete process.env.YANDEX_REFRESH_TOKEN;
  delete process.env.YANDEX_ACCESS_TOKEN;

  const platform = createMockPlatform();
  const origFetch = global.fetch;
  global.fetch = platform.mockFetch;
  const modPath = path.resolve(__dirname, "../cloud-function/index.js");
  delete require.cache[modPath];
  const gw = require(modPath);

  try {
    const adminLogin = await invoke(gw.handler, "auth/admin-yandex", "POST", { body: { code: "c1", redirectUri: "https://seva41seva.github.io/audiobook-catalog/" } });
    assert.equal(adminLogin.statusCode, 200);
    const adminToken = adminLogin.data.sessionToken;
    const invite = adminLogin.data.configSummary.activeInviteCode;

    const reg1 = await invoke(gw.handler, "auth/register", "POST", { body: { inviteCode: invite, name: "Мама", pin: "1234" } });
    const reg2 = await invoke(gw.handler, "auth/register", "POST", { body: { inviteCode: invite, name: "Папа", pin: "4321" } });
    assert.equal(reg1.statusCode, 200);
    assert.equal(reg2.statusCode, 200);
    const t1 = reg1.data.sessionToken;
    const t2 = reg2.data.sessionToken;

    // Мама: Книга 1 + Книга 2; Папа: Книга 1 (массивный формат тоже принимается)
    const now = Date.now();
    const s1 = await invoke(gw.handler, "progress/sync", "POST", {
      token: t1,
      body: {
        favorites: {
          "/Книга 1": { bookPath: "/Книга 1", bookName: "Книга 1", addedAt: now },
          "/Книга 2": { bookPath: "/Книга 2", bookName: "Книга 2", addedAt: now },
        },
        favoritesMeta: { "/Книга 1": now, "/Книга 2": now },
      },
    });
    assert.equal(s1.statusCode, 200);
    assert.equal(s1.data.progress.favorites["/Книга 1"].bookName, "Книга 1");

    const s2 = await invoke(gw.handler, "progress/sync", "POST", {
      token: t2,
      body: { favorites: ["/Книга 1"] },
    });
    assert.equal(s2.statusCode, 200);
    assert.equal(s2.data.progress.favorites["/Книга 1"].bookPath, "/Книга 1");

    // Удаление у Мамы: Книга 2 уходит из избранного
    const s3 = await invoke(gw.handler, "progress/sync", "POST", {
      token: t1,
      body: {
        favorites: { "/Книга 1": { bookPath: "/Книга 1", bookName: "Книга 1", addedAt: now } },
        favoritesMeta: { "/Книга 1": now, "/Книга 2": now + 5000 },
      },
    });
    assert.equal(s3.data.progress.favorites["/Книга 2"], undefined);

    // Админка: «★ Избранное» — Книга 1 у 2 пользователей, Книга 2 ни у кого (не в списке)
    const stats = await invoke(gw.handler, "admin/stats", "GET", { token: adminToken });
    assert.equal(stats.statusCode, 200);
    const favStats = stats.data.favoriteStats || stats.data.favoritesStats || stats.data.favoriteBooks;
    assert.ok(Array.isArray(favStats), "admin stats carries favoriteStats");
    // Маркер возможностей: по нему клиент понимает, что функция обновлена.
    assert.ok(Array.isArray(stats.data.features) && stats.data.features.includes("favorites"), "admin stats advertises favorites feature");
    assert.ok(Array.isArray(s1.data.features) && s1.data.features.includes("favorites"), "progress/sync advertises favorites feature");
    assert.equal(favStats.length, 1);
    assert.equal(favStats[0].bookName, "Книга 1");
    assert.equal(favStats[0].favoriteUsers, 2);
    assert.equal(stats.data.users.find((u) => u.name === "Мама").favoritesCount, 1);
    assert.equal(stats.data.users.find((u) => u.name === "Папа").favoritesCount, 1);

    // Обычный пользователь не видит админскую статистику
    const forbidden = await invoke(gw.handler, "admin/stats", "GET", { token: t1 });
    assert.equal(forbidden.statusCode, 403);
  } finally {
    global.fetch = origFetch;
    Object.keys(process.env).forEach((k) => {
      if (!(k in envBackup)) delete process.env[k];
      else process.env[k] = envBackup[k];
    });
  }
});
