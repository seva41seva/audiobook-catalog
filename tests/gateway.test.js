"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

function createMockPlatform() {
  const appFiles = new Map(); // "app:/..." -> string
  const appDirs = new Set(["app:/"]);
  const publicTree = {
    "/": {
      name: "Аудиотека",
      items: [
        { type: "dir", name: "Книга 1", path: "/Книга 1" },
        { type: "dir", name: "Цикл", path: "/Цикл" },
      ],
    },
    "/Книга 1": {
      name: "Книга 1",
      items: [
        { type: "file", name: "01.mp3", path: "/Книга 1/01.mp3", size: 1200, mime_type: "audio/mpeg" },
        { type: "file", name: "02.mp3", path: "/Книга 1/02.mp3", size: 1400, mime_type: "audio/mpeg" },
        { type: "file", name: "cover.jpg", path: "/Книга 1/cover.jpg", mime_type: "image/jpeg" },
        { type: "file", name: "описание.txt", path: "/Книга 1/описание.txt", mime_type: "text/plain" },
      ],
    },
    "/Цикл": {
      name: "Цикл",
      items: [
        { type: "dir", name: "Том 1", path: "/Цикл/Том 1" },
      ],
    },
    "/Цикл/Том 1": {
      name: "Том 1",
      items: [
        { type: "file", name: "глава1.mp3", path: "/Цикл/Том 1/глава1.mp3", size: 800, mime_type: "audio/mpeg" },
      ],
    },
  };

  let uploadSeq = 0;
  const pendingUploads = new Map();
  let currentYandexUser = { id: "100500", login: "admin_user", display_name: "Главный Админ" };
  let publicAuthHeadersSeen = [];

  // Windows-1251 bytes for "Привет мир"
  const win1251Text = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x20, 0xec, 0xe8, 0xf0]);

  async function mockFetch(url, options = {}) {
    const u = new URL(String(url));
    const method = (options.method || "GET").toUpperCase();
    const headers = options.headers || {};

    if (u.origin === "https://oauth.yandex.ru" && u.pathname === "/token") {
      const params = new URLSearchParams(options.body || "");
      const gt = params.get("grant_type");
      if (gt === "authorization_code") {
        return jsonRes(200, {
          access_token: "acc_admin_1",
          refresh_token: "ref_admin_1",
          expires_in: 3600,
        });
      }
      if (gt === "refresh_token") {
        return jsonRes(200, {
          access_token: "acc_admin_refreshed",
          refresh_token: params.get("refresh_token"),
          expires_in: 3600,
        });
      }
    }

    if (u.origin === "https://login.yandex.ru" && u.pathname === "/info") {
      return jsonRes(200, currentYandexUser);
    }

    if (u.origin === "https://cloud-api.yandex.net") {
      // Публичный диск (должен вызываться БЕЗ Authorization заголовка!)
      if (u.pathname === "/v1/disk/public/resources") {
        publicAuthHeadersSeen.push(headers.Authorization || headers.authorization || null);
        // Небольшая сетевая задержка, чтобы бюджет времени пересборки был наблюдаем в тестах
        await new Promise((r) => setTimeout(r, 3));
        const dirPath = u.searchParams.get("path") || "/";
        const node = publicTree[dirPath];
        if (!node) return jsonRes(404, { message: "Not found" });
        return jsonRes(200, {
          type: "dir",
          name: node.name,
          _embedded: { items: node.items, total: node.items.length },
        });
      }
      if (u.pathname === "/v1/disk/public/resources/download") {
        publicAuthHeadersSeen.push(headers.Authorization || headers.authorization || null);
        const fp = u.searchParams.get("path") || "/";
        return jsonRes(200, { href: "https://dl.mock.yandex.net/public?path=" + encodeURIComponent(fp) });
      }

      // Приватный app:/ диск (требует Authorization: OAuth ...)
      const auth = headers.Authorization || headers.authorization || "";
      if (!auth.startsWith("OAuth ")) {
        return jsonRes(401, { message: "Unauthorized" });
      }

      const diskPath = u.searchParams.get("path") || "";
      if (u.pathname === "/v1/disk/resources" && method === "PUT") {
        if (appDirs.has(diskPath)) return jsonRes(409, { message: "Exists" });
        appDirs.add(diskPath);
        return jsonRes(201, { path: diskPath });
      }
      if (u.pathname === "/v1/disk/resources" && method === "DELETE") {
        appFiles.delete(diskPath);
        appDirs.delete(diskPath);
        return { ok: true, status: 204, json: async () => ({}), text: async () => "" };
      }
      if (u.pathname === "/v1/disk/resources" && method === "GET") {
        if (appDirs.has(diskPath)) {
          const prefix = diskPath.endsWith("/") ? diskPath : diskPath + "/";
          const items = [];
          for (const k of appFiles.keys()) {
            if (k.startsWith(prefix) && !k.slice(prefix.length).includes("/")) {
              items.push({ type: "file", name: k.slice(prefix.length), path: k });
            }
          }
          return jsonRes(200, { type: "dir", _embedded: { items, total: items.length } });
        }
        if (appFiles.has(diskPath)) {
          return jsonRes(200, { type: "file", path: diskPath });
        }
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
      const txt = appFiles.get(dp);
      return { ok: true, status: 200, text: async () => txt };
    }

    if (u.origin === "https://dl.mock.yandex.net" && u.pathname === "/public") {
      const fp = u.searchParams.get("path");
      if (fp === "/Книга 1/описание.txt") {
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => win1251Text.buffer.slice(win1251Text.byteOffset, win1251Text.byteOffset + win1251Text.byteLength),
        };
      }
      return { ok: true, status: 200, arrayBuffer: async () => Buffer.from("text").buffer };
    }

    if (u.origin === "https://ul.mock.yandex.net") {
      const upId = u.pathname.slice(1);
      const targetPath = pendingUploads.get(upId);
      appFiles.set(targetPath, String(options.body || ""));
      return { ok: true, status: 201, text: async () => "" };
    }

    throw new Error("Unexpected fetch: " + url);
  }

  function jsonRes(status, obj) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => obj,
      text: async () => JSON.stringify(obj),
    };
  }

  return {
    mockFetch,
    appFiles,
    appDirs,
    setYandexUser(u) { currentYandexUser = u; },
    getPublicAuthHeaders() { return publicAuthHeadersSeen; },
  };
}

async function invoke(handler, action, method = "GET", { body, query, token } = {}) {
  const event = {
    httpMethod: method,
    headers: {
      origin: "https://seva41seva.github.io",
      ...(token ? { "x-session-token": token } : {}),
    },
    queryStringParameters: { action, ...(query || {}) },
    body: body ? JSON.stringify(body) : "",
  };
  const res = await handler(event);
  return { statusCode: res.statusCode, headers: res.headers, data: res.body ? JSON.parse(res.body) : null };
}

test("Cloud Function end-to-end flow: admin OAuth, invites, PIN auth, lockout, progress merge, cache & security", async () => {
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
    // 1. Bootstrap check & CORS preflight for X-Session-Token
    const preflight = await gw.handler({
      httpMethod: "OPTIONS",
      headers: { origin: "https://seva41seva.github.io" },
    });
    assert.equal(preflight.statusCode, 204);
    assert.match(preflight.headers["Access-Control-Allow-Headers"], /X-Session-Token/i);

    const boot = await invoke(gw.handler, "public/bootstrap");
    assert.equal(boot.statusCode, 200);
    assert.equal(boot.data.yandexClientId, "cid_123");
    assert.equal(boot.data.diskConfigured, false);

    // 2. Non-admin Yandex login rejected with ID hint
    platform.setYandexUser({ id: "999", login: "stranger", display_name: "Чужой" });
    const badAdmin = await invoke(gw.handler, "auth/admin-yandex", "POST", {
      body: { code: "oauth_code_1", redirectUri: "https://seva41seva.github.io/audiobook-catalog/" },
    });
    assert.equal(badAdmin.statusCode, 403);
    assert.match(badAdmin.data.error, /ID: 999/);

    // isAllowedAdminYandexUser tolerates @yandex.ru, quotes, @prefix, and default_email
    const prevAdminEnv = process.env.ADMIN_YANDEX_ID;
    process.env.ADMIN_YANDEX_ID = '"seva41seva@yandex.ru", @other_admin';
    assert.equal(gw._internal.isAllowedAdminYandexUser({ id: "123", login: "seva41seva" }), true);
    assert.equal(gw._internal.isAllowedAdminYandexUser({ id: "123", login: "other_admin" }), true);
    assert.equal(gw._internal.isAllowedAdminYandexUser({ id: "123", login: "stranger" }), false);
    process.env.ADMIN_YANDEX_ID = prevAdminEnv;

    // 3. Valid admin login initializes app:/ and returns setupPending refresh token
    platform.setYandexUser({ id: "100500", login: "admin_user", display_name: "Главный Админ" });
    const adminLogin = await invoke(gw.handler, "auth/admin-yandex", "POST", {
      body: { code: "oauth_code_2", redirectUri: "https://seva41seva.github.io/audiobook-catalog/" },
    });
    assert.equal(adminLogin.statusCode, 200);
    assert.equal(adminLogin.data.user.role, "admin");
    assert.equal(adminLogin.data.setupPending.refreshToken, "ref_admin_1");
    const adminToken = adminLogin.data.sessionToken;
    const inviteCode1 = adminLogin.data.configSummary.activeInviteCode;
    assert.ok(inviteCode1.length >= 10);
    assert.ok(platform.appDirs.has("app:/users"));
    assert.ok(platform.appDirs.has("app:/progress"));
    assert.ok(platform.appDirs.has("app:/cache"));
    assert.ok(platform.appDirs.has("app:/stats"));

    // 4. Invite check & user registration
    const chk1 = await invoke(gw.handler, "auth/invite-check", "GET", { query: { code: inviteCode1 } });
    assert.equal(chk1.data.valid, true);

    const badPinReg = await invoke(gw.handler, "auth/register", "POST", {
      body: { inviteCode: inviteCode1, name: "Мама", pin: "12" },
    });
    assert.equal(badPinReg.statusCode, 400);

    const reg = await invoke(gw.handler, "auth/register", "POST", {
      body: { inviteCode: inviteCode1, name: "  Мама  ", pin: "1234" },
    });
    assert.equal(reg.statusCode, 200);
    assert.equal(reg.data.user.name, "Мама");
    assert.equal(reg.data.user.role, "user");
    let mamaToken = reg.data.sessionToken;

    // Duplicate registration rejected
    const dupReg = await invoke(gw.handler, "auth/register", "POST", {
      body: { inviteCode: inviteCode1, name: "мама", pin: "5678" },
    });
    assert.equal(dupReg.statusCode, 409);

    // Non-admin cannot access admin endpoints
    const forbiddenAdmin = await invoke(gw.handler, "admin/stats", "GET", { token: mamaToken });
    assert.equal(forbiddenAdmin.statusCode, 403);

    // 5. Invite rotation invalidates old invite for registration, keeps existing user login working
    const rot = await invoke(gw.handler, "admin/invite-rotate", "POST", { token: adminToken });
    assert.equal(rot.statusCode, 200);
    const inviteCode2 = rot.data.activeInviteCode;
    assert.notEqual(inviteCode2, inviteCode1);

    const oldInviteReg = await invoke(gw.handler, "auth/register", "POST", {
      body: { inviteCode: inviteCode1, name: "Папа", pin: "4321" },
    });
    assert.equal(oldInviteReg.statusCode, 403);

    const reloginMama = await invoke(gw.handler, "auth/login", "POST", {
      body: { name: "мама", pin: "1234" },
    });
    assert.equal(reloginMama.statusCode, 200);

    // 6. Progress sync: decoupling completed from clearHistory / position, single-item delete & historyClearedAt
    const trackKey = "https://disk.yandex.com/d/Qb_HBohs2k5iEg|||/Книга 1/01.mp3";
    const trackKey2 = "https://disk.yandex.com/d/Qb_HBohs2k5iEg|||/Книга 1/02.mp3";
    const trackKey3 = "https://disk.yandex.com/d/Qb_HBohs2k5iEg|||/Цикл/Том 1/глава1.mp3";
    const baseTs = Date.now() - 100000;
    const sync1 = await invoke(gw.handler, "progress/sync", "POST", {
      token: mamaToken,
      body: {
        tracks: {
          [trackKey]: {
            url: trackKey,
            title: "01.mp3",
            duration: 600,
            position: 120,
            lastPlayedAt: baseTs + 1000,
            inHistory: true,
            completed: true,
            completedAt: baseTs + 2000,
            completedBy: "manual",
            bookPath: "/Книга 1",
            folderName: "Книга 1",
          },
          [trackKey2]: {
            url: trackKey2,
            title: "02.mp3",
            duration: 600,
            position: 180,
            lastPlayedAt: baseTs + 1500,
            inHistory: true,
            completed: false,
            bookPath: "/Книга 1",
            folderName: "Книга 1",
          },
        },
        bookmarks: { [trackKey]: [{ t: 55, label: "00:55", createdAt: baseTs + 1000 }] },
        bookmarksMeta: { [trackKey]: baseTs + 1000 },
      },
    });
    assert.equal(sync1.statusCode, 200);
    assert.equal(sync1.data.progress.tracks[trackKey].completed, true);
    assert.equal(sync1.data.progress.tracks[trackKey2].position, 180);

    // Single-item delete on uncompleted trackKey2 (lastPlayedAt: 0, historyUpdatedAt: baseTs + 2000) must override server's baseTs + 1500
    const syncDelOne = await invoke(gw.handler, "progress/sync", "POST", {
      token: mamaToken,
      body: {
        tracks: {
          [trackKey2]: {
            url: trackKey2,
            title: "02.mp3",
            duration: 600,
            position: 0,
            lastPlayedAt: 0,
            historyUpdatedAt: baseTs + 2000,
            inHistory: false,
            completed: false,
            bookPath: "/Книга 1",
            folderName: "Книга 1",
          },
        },
      },
    });
    assert.equal(syncDelOne.statusCode, 200);
    assert.equal(syncDelOne.data.progress.tracks[trackKey2].inHistory, false);
    assert.equal(syncDelOne.data.progress.tracks[trackKey2].position, 0);

    // Simulate keepalive unload sync (no custom headers, _sessionToken in body) clearing ALL history via historyClearedAt
    // Notice completed track keeps lastPlayedAt=0 & completed=true, uncompleted track is omitted, and bookmarks are cleared
    const sync2 = await invoke(gw.handler, "progress/sync", "POST", {
      body: {
        _sessionToken: mamaToken,
        historyClearedAt: baseTs + 3000,
        tracks: {
          [trackKey]: {
            url: trackKey,
            title: "01.mp3",
            duration: 600,
            position: 0,
            lastPlayedAt: 0,
            historyUpdatedAt: baseTs + 3000,
            inHistory: false,
            completed: true,
            completedAt: baseTs + 2000,
            completedBy: "manual",
            bookPath: "/Книга 1",
            folderName: "Книга 1",
          },
        },
        bookmarks: {},
        bookmarksMeta: { [trackKey]: baseTs + 3000 },
      },
    });
    assert.equal(sync2.statusCode, 200);
    assert.equal(sync2.data.progress.historyClearedAt, baseTs + 3000);
    assert.equal(sync2.data.progress.tracks[trackKey].inHistory, false);
    assert.equal(sync2.data.progress.tracks[trackKey].position, 0);
    assert.equal(sync2.data.progress.tracks[trackKey].completed, true);
    assert.equal(sync2.data.progress.tracks[trackKey2], undefined);
    assert.equal(sync2.data.progress.bookmarks[trackKey], undefined);
    assert.equal(sync2.data.progress._sessionToken, undefined);

    // Stale offline device pushing pre-clear history (lastPlayedAt <= historyClearedAt) must NOT resurrect old history
    const syncStale = await invoke(gw.handler, "progress/sync", "POST", {
      token: mamaToken,
      body: {
        tracks: {
          [trackKey3]: {
            url: trackKey3,
            title: "глава1.mp3",
            duration: 500,
            position: 99,
            lastPlayedAt: baseTs + 2500,
            inHistory: true,
            completed: false,
            bookPath: "/Цикл/Том 1",
            folderName: "Том 1",
          },
        },
      },
    });
    assert.equal(syncStale.statusCode, 200);
    assert.equal(syncStale.data.progress.tracks[trackKey3], undefined);

    // New playback strictly AFTER historyClearedAt persists normally
    const syncAfterClear = await invoke(gw.handler, "progress/sync", "POST", {
      token: mamaToken,
      body: {
        tracks: {
          [trackKey3]: {
            url: trackKey3,
            title: "глава1.mp3",
            duration: 500,
            position: 95,
            lastPlayedAt: baseTs + 4000,
            historyUpdatedAt: baseTs + 4000,
            inHistory: true,
            completed: false,
            bookPath: "/Цикл/Том 1",
            folderName: "Том 1",
          },
        },
      },
    });
    assert.equal(syncAfterClear.statusCode, 200);
    assert.equal(syncAfterClear.data.progress.tracks[trackKey3].inHistory, true);
    assert.equal(syncAfterClear.data.progress.tracks[trackKey3].position, 95);

    // 7. Ленивый каталог: пошаговая пересборка, поуровневые ответы, поиск + windows-1251
    const rebuild = await invoke(gw.handler, "admin/cache-rebuild", "POST", { token: adminToken, body: { reset: true } });
    assert.equal(rebuild.statusCode, 200);
    assert.equal(rebuild.data.done, true);
    assert.equal(rebuild.data.cacheInfo.folderCount, 4);
    assert.equal(rebuild.data.cacheInfo.bookCount, 2);
    assert.equal(rebuild.data.cacheInfo.audioCount, 3);
    assert.ok(platform.getPublicAuthHeaders().every((h) => h === null));

    // Кэш хранится по папкам + лёгкий мета-индекс; старый монолитный индекс удалён
    assert.ok(platform.appFiles.has(gw._internal.CATALOG_META_PATH));
    assert.ok(platform.appFiles.has(gw._internal.folderCachePath("/Книга 1")));
    assert.ok(platform.appFiles.has(gw._internal.folderCachePath("/Цикл/Том 1")));
    assert.equal(platform.appFiles.has(gw._internal.LEGACY_CATALOG_INDEX_PATH), false);
    assert.equal(platform.appFiles.has(gw._internal.CATALOG_REBUILD_STATE_PATH), false);

    // Уровень 1: корень + краткие сводки дочерних папок (без списков глав и полных описаний)
    const level1 = await invoke(gw.handler, "catalog/folder", "GET", { token: mamaToken, query: { path: "/", children: "1" } });
    assert.equal(level1.statusCode, 200);
    assert.equal(level1.data.fromCache, true);
    assert.equal(level1.data.folder.path, "/");
    assert.equal(level1.data.children["/Книга 1"].audioCount, 2);
    assert.equal(level1.data.children["/Книга 1"].dirCount, 0);
    assert.equal(level1.data.children["/Книга 1"].audios, undefined);
    assert.equal(level1.data.children["/Книга 1"].descText, undefined);
    assert.ok(level1.data.children["/Книга 1"].descPreview.includes("Привет мир"));
    assert.equal(level1.data.children["/Цикл"].dirCount, 1);
    assert.equal(level1.data.children["/Цикл"].audioCount, 0);

    // Уровень 2: открытие книги возвращает её главы и описание (windows-1251 декодирован)
    const book = await invoke(gw.handler, "catalog/folder", "GET", { token: mamaToken, query: { path: "/Книга 1" } });
    assert.equal(book.statusCode, 200);
    assert.equal(book.data.fromCache, true);
    assert.equal(book.data.folder.audios.length, 2);
    assert.equal(book.data.folder.descText, "Привет мир");
    assert.equal(book.data.children, null);

    // Книга глубже старой границы «глубина 3» тоже попадает в кэш (ленивый обход без лимита глубины)
    const deep = await invoke(gw.handler, "catalog/folder", "GET", { token: mamaToken, query: { path: "/Цикл/Том 1" } });
    assert.equal(deep.statusCode, 200);
    assert.equal(deep.data.folder.audios.length, 1);

    // Глобальный поиск по мета-индексу, без учёта регистра
    const found = await invoke(gw.handler, "catalog/search", "GET", { token: mamaToken, query: { q: "КНИГА" } });
    assert.equal(found.statusCode, 200);
    assert.equal(found.data.metaReady, true);
    assert.deepEqual(found.data.matches.map((m) => m.path), ["/Книга 1"]);
    const notFound = await invoke(gw.handler, "catalog/search", "GET", { token: mamaToken, query: { q: "нет такой книги" } });
    assert.deepEqual(notFound.data.matches, []);

    // Ленивые эндпоинты требуют авторизации
    const unauthFolder = await invoke(gw.handler, "catalog/folder", "GET", { query: { path: "/" } });
    assert.equal(unauthFolder.statusCode, 401);

    // Совместимость: монолитный индекс после миграции больше не отдаётся
    const catIdx = await invoke(gw.handler, "catalog/index", "GET", { token: mamaToken });
    assert.equal(catIdx.statusCode, 200);
    assert.equal(catIdx.data.cached, false);

    // Пошаговая пересборка: маленький бюджет + параллелизм 1 => несколько вызовов с продолжением
    process.env.CATALOG_REBUILD_BUDGET_MS = "1";
    process.env.CATALOG_REBUILD_CONCURRENCY = "1";
    let steps = 0;
    let chunk = null;
    let resetFlag = true;
    do {
      chunk = await invoke(gw.handler, "admin/cache-rebuild", "POST", { token: adminToken, body: { reset: resetFlag } });
      resetFlag = false;
      assert.equal(chunk.statusCode, 200);
      steps++;
      assert.ok(steps < 20, "rebuild must converge");
      if (!chunk.data.done) {
        // Между шагами очередь сохранена и может быть продолжена
        assert.ok(platform.appFiles.has(gw._internal.CATALOG_REBUILD_STATE_PATH));
      }
    } while (chunk.data.done === false);
    assert.ok(steps >= 3, "4 folders with concurrency 1 and tiny budget should take several steps, got " + steps);
    assert.equal(chunk.data.cacheInfo.folderCount, 4);
    assert.equal(chunk.data.cacheInfo.bookCount, 2);
    assert.equal(chunk.data.cacheInfo.audioCount, 3);
    assert.equal(platform.appFiles.has(gw._internal.CATALOG_REBUILD_STATE_PATH), false);
    delete process.env.CATALOG_REBUILD_BUDGET_MS;
    delete process.env.CATALOG_REBUILD_CONCURRENCY;

    const diskTxt = await invoke(gw.handler, "disk/text", "GET", {
      token: mamaToken,
      query: { path: "/Книга 1/описание.txt" },
    });
    assert.equal(diskTxt.statusCode, 200);
    assert.equal(diskTxt.data.text, "Привет мир");

    // 8. Admin stats & backup never leak PIN hashes
    const stats = await invoke(gw.handler, "admin/stats", "GET", { token: adminToken });
    assert.equal(stats.statusCode, 200);
    assert.equal(stats.data.users.length, 1);
    assert.equal(stats.data.users[0].completedFiles, 1);
    assert.equal(stats.data.users[0].pinHash, undefined);
    assert.equal(stats.data.users[0].pinSalt, undefined);

    const backup = await invoke(gw.handler, "admin/backup", "GET", { token: adminToken });
    assert.equal(backup.statusCode, 200);
    assert.equal(backup.data.backup.users[0].pinHash, undefined);
    // Бэкап содержит лёгкий мета-индекс, а не полное дерево каталога
    assert.equal(backup.data.backup.catalogMeta.folders["/Книга 1"].audioCount, 2);
    assert.equal(backup.data.backup.catalogIndex, undefined);

    // 9. Admin reset PIN invalidates old tokenVersion
    const nameHash = stats.data.users[0].nameHash;
    const resetRes = await invoke(gw.handler, "admin/user-reset-pin", "POST", {
      token: adminToken,
      body: { nameHash, newPin: "9876" },
    });
    assert.equal(resetRes.statusCode, 200);

    const staleMe = await invoke(gw.handler, "auth/me", "GET", { token: mamaToken });
    assert.equal(staleMe.statusCode, 401);

    // 10. Brute-force PIN lockout persists in app:/users/<hash>.json
    for (let i = 1; i <= 4; i++) {
      const bad = await invoke(gw.handler, "auth/login", "POST", { body: { name: "Мама", pin: "0000" } });
      assert.equal(bad.statusCode, 401);
    }
    const locked = await invoke(gw.handler, "auth/login", "POST", { body: { name: "Мама", pin: "0000" } });
    assert.equal(locked.statusCode, 429);

    // Even right PIN is locked during 15 min window
    const lockedValid = await invoke(gw.handler, "auth/login", "POST", { body: { name: "Мама", pin: "9876" } });
    assert.equal(lockedValid.statusCode, 429);

    // Admin blocking + unblocking + delete
    const blk = await invoke(gw.handler, "admin/user-toggle-block", "POST", {
      token: adminToken,
      body: { nameHash, blocked: true },
    });
    assert.equal(blk.statusCode, 200);
    const blockedLogin = await invoke(gw.handler, "auth/login", "POST", { body: { name: "Мама", pin: "9876" } });
    assert.equal(blockedLogin.statusCode, 403);

    const del = await invoke(gw.handler, "admin/user-delete", "POST", {
      token: adminToken,
      body: { nameHash },
    });
    assert.equal(del.statusCode, 200);
    const afterDelStats = await invoke(gw.handler, "admin/stats", "GET", { token: adminToken });
    assert.equal(afterDelStats.data.users.length, 0);
  } finally {
    global.fetch = origFetch;
    Object.keys(process.env).forEach((k) => {
      if (!(k in envBackup)) delete process.env[k];
      else process.env[k] = envBackup[k];
    });
  }
});

test("Cloud Function lazy catalog: cold cache reads live, caches per folder, respects children budget and TTL", async () => {
  const envBackup = { ...process.env };
  process.env.YANDEX_CLIENT_ID = "cid_123";
  process.env.YANDEX_CLIENT_SECRET = "csec_456";
  process.env.ADMIN_YANDEX_ID = "100500,admin_user";
  process.env.SESSION_SECRET = "super-secret-key-for-tests-123456";
  process.env.CATALOG_PUBLIC_URL = "https://disk.yandex.com/d/Qb_HBohs2k5iEg";
  delete process.env.YANDEX_REFRESH_TOKEN;
  delete process.env.YANDEX_ACCESS_TOKEN;
  delete process.env.CATALOG_FOLDER_TTL_MS;
  delete process.env.CATALOG_CHILDREN_LIVE_LIMIT;

  const platform = createMockPlatform();
  const origFetch = global.fetch;
  global.fetch = platform.mockFetch;

  const modPath = path.resolve(__dirname, "../cloud-function/index.js");
  delete require.cache[modPath];
  const gw = require(modPath);

  try {
    const adminLogin = await invoke(gw.handler, "auth/admin-yandex", "POST", {
      body: { code: "oauth_code_lazy", redirectUri: "https://seva41seva.github.io/audiobook-catalog/" },
    });
    assert.equal(adminLogin.statusCode, 200);
    const adminToken = adminLogin.data.sessionToken;

    // Холодный кэш (пересборка не запускалась): уровень 1 читается вживую и кэшируется по папкам
    assert.equal(platform.appFiles.has(gw._internal.folderCachePath("/")), false);
    const cold = await invoke(gw.handler, "catalog/folder", "GET", { token: adminToken, query: { path: "/", children: "1" } });
    assert.equal(cold.statusCode, 200);
    assert.equal(cold.data.fromCache, false);
    assert.equal(cold.data.folder.path, "/");
    assert.equal(cold.data.children["/Книга 1"].audioCount, 2);
    assert.equal(cold.data.children["/Цикл"].dirCount, 1);
    assert.ok(platform.appFiles.has(gw._internal.folderCachePath("/")));
    assert.ok(platform.appFiles.has(gw._internal.folderCachePath("/Книга 1")));
    assert.ok(platform.appFiles.has(gw._internal.folderCachePath("/Цикл")));
    // Внуки не читаются на уровне 1 — только прямые дети
    assert.equal(platform.appFiles.has(gw._internal.folderCachePath("/Цикл/Том 1")), false);

    // Повторный запрос — уже из кэша
    const warm = await invoke(gw.handler, "catalog/folder", "GET", { token: adminToken, query: { path: "/", children: "1" } });
    assert.equal(warm.data.fromCache, true);
    assert.equal(warm.data.children["/Книга 1"].audioCount, 2);

    // Бюджет дочитывания исчерпан -> оставшиеся дети помечаются pending (клиент догрузит фоном)
    process.env.CATALOG_CHILDREN_LIVE_LIMIT = "0";
    const budgeted = await invoke(gw.handler, "catalog/folder", "GET", { token: adminToken, query: { path: "/Цикл", children: "1" } });
    assert.equal(budgeted.statusCode, 200);
    assert.equal(budgeted.data.children["/Цикл/Том 1"].pending, true);
    assert.equal(budgeted.data.children["/Цикл/Том 1"].audioCount, undefined);
    delete process.env.CATALOG_CHILDREN_LIVE_LIMIT;

    // Без бюджета тот же уровень доедает внука вживую
    const full = await invoke(gw.handler, "catalog/folder", "GET", { token: adminToken, query: { path: "/Цикл", children: "1" } });
    assert.equal(full.data.children["/Цикл/Том 1"].audioCount, 1);
    assert.equal(full.data.children["/Цикл/Том 1"].pending, undefined);

    // Протухший кэш (TTL) перечитывается вживую
    const cacheFile = gw._internal.folderCachePath("/Книга 1");
    const stale = JSON.parse(platform.appFiles.get(cacheFile));
    stale.generatedAt = 0;
    platform.appFiles.set(cacheFile, JSON.stringify(stale));
    const refreshed = await invoke(gw.handler, "catalog/folder", "GET", { token: adminToken, query: { path: "/Книга 1" } });
    assert.equal(refreshed.data.fromCache, false);
    assert.equal(refreshed.data.folder.audios.length, 2);

    // force=1 перечитывает даже свежий кэш
    const forced = await invoke(gw.handler, "catalog/folder", "GET", { token: adminToken, query: { path: "/Книга 1", force: "1" } });
    assert.equal(forced.data.fromCache, false);

    // Поиск без мета-индекса (пересборка не запускалась) мягко сообщает metaReady=false
    const noMeta = await invoke(gw.handler, "catalog/search", "GET", { token: adminToken, query: { q: "книга" } });
    assert.equal(noMeta.statusCode, 200);
    assert.equal(noMeta.data.metaReady, false);
    assert.deepEqual(noMeta.data.matches, []);

    // Защита от выхода за пределы каталога
    const traversal = await invoke(gw.handler, "catalog/folder", "GET", { token: adminToken, query: { path: "/../секрет" } });
    assert.equal(traversal.statusCode, 400);
  } finally {
    global.fetch = origFetch;
    Object.keys(process.env).forEach((k) => {
      if (!(k in envBackup)) delete process.env[k];
      else process.env[k] = envBackup[k];
    });
  }
});
