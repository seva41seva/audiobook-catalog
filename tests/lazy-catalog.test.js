"use strict";

// Тесты поуровневой (ленивой) загрузки каталога:
// вход -> уровень 1, раскрытие раздела -> уровень 2, открытие книги -> её главы.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { buildDomHarness } = require("./helpers/dom-harness");

const HTML = fs.readFileSync(path.resolve(__dirname, "../index.html"), "utf8");

function flushAsync(times = 12) {
  let p = Promise.resolve();
  for (let i = 0; i < times; i++) p = p.then(() => new Promise((r) => setImmediate(r)));
  return p;
}

function findNodeWithText(node, substr) {
  if (!node) return null;
  if (String(node.textContent || "").includes(substr)) return node;
  for (const ch of node.children || []) {
    const found = findNodeWithText(ch, substr);
    if (found) return found;
  }
  return null;
}

// Дерево каталога: корень -> [Раздел, Книга B]; Раздел -> [Книга А1, Книга А2]
const LISTINGS = {
  "/": { name: "Аудиотека", items: [
    { type: "dir", name: "Раздел", path: "/Раздел" },
    { type: "dir", name: "Книга B", path: "/Книга B" },
  ] },
  "/Раздел": { name: "Раздел", items: [
    { type: "dir", name: "Книга А1", path: "/Раздел/Книга А1" },
    { type: "dir", name: "Книга А2", path: "/Раздел/Книга А2" },
  ] },
  "/Раздел/Книга А1": { name: "Книга А1", items: [
    { type: "file", name: "01.mp3", path: "/Раздел/Книга А1/01.mp3", size: 100, mime_type: "audio/mpeg" },
  ] },
  "/Раздел/Книга А2": { name: "Книга А2", items: [
    { type: "file", name: "01.mp3", path: "/Раздел/Книга А2/01.mp3", size: 100, mime_type: "audio/mpeg" },
  ] },
  "/Книга B": { name: "Книга B", items: [
    { type: "file", name: "01.mp3", path: "/Книга B/01.mp3", size: 100, mime_type: "audio/mpeg" },
    { type: "file", name: "02.mp3", path: "/Книга B/02.mp3", size: 100, mime_type: "audio/mpeg" },
  ] },
};

test("lazy loading (local mode): entry reads only root + its direct children; deeper levels load on expand/open", async () => {
  const requestedPaths = [];
  const fetchImpl = async (url) => {
    const u = new URL(String(url));
    const p = u.searchParams.get("path") || "/";
    requestedPaths.push(p);
    const listing = LISTINGS[p] || { name: p, items: [] };
    const body = JSON.stringify({ type: "dir", name: listing.name, _embedded: { items: listing.items, total: listing.items.length } });
    return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
  };

  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "", fetchImpl });
  await flushAsync();

  // Вход: корень и его прямые подпапки (уровень 1 карточек). Внуки НЕ загружаются.
  assert.ok(requestedPaths.includes("/"), "root must be loaded");
  assert.ok(requestedPaths.includes("/Раздел"), "root children prefetched");
  assert.ok(requestedPaths.includes("/Книга B"), "root children prefetched");
  assert.equal(requestedPaths.includes("/Раздел/Книга А1"), false, "grandchildren must NOT be scanned on entry");
  assert.equal(requestedPaths.includes("/Раздел/Книга А2"), false, "grandchildren must NOT be scanned on entry");

  const root = T.foldersByPath.get("/");
  assert.equal(root.loaded, true);
  const section = T.foldersByPath.get("/Раздел");
  assert.equal(section.loaded, true);
  assert.equal(section.dirs.length, 2);
  const grand = T.foldersByPath.get("/Раздел/Книга А1");
  assert.ok(grand, "grandchild stub registered");
  assert.equal(grand.loaded, false, "grandchild content not loaded yet");

  // Раскрытие раздела -> загружается уровень 2 (только его содержимое)
  requestedPaths.length = 0;
  T.expandedSections.add("/Раздел");
  T.renderCatalog();
  await flushAsync();
  assert.ok(requestedPaths.includes("/Раздел/Книга А1"), "expanding a section loads its children");
  assert.ok(requestedPaths.includes("/Раздел/Книга А2"), "expanding a section loads its children");
  assert.equal(requestedPaths.includes("/"), false, "root is not re-read");
  assert.equal(requestedPaths.includes("/Книга B"), false, "sibling folders are not re-read");
  assert.equal(T.foldersByPath.get("/Раздел/Книга А1").loaded, true);

  // Открытие книги: содержимое уже загружено — повторных запросов нет
  requestedPaths.length = 0;
  await T.openBookPage("/Раздел/Книга А1");
  assert.deepEqual(requestedPaths, [], "opening an already loaded book makes no extra requests");
  assert.equal(T.getState().activeView, "book");
});

test("lazy loading (cloud mode): one cached request per level — entry, section expand, book open", async () => {
  const folderRequests = [];
  const summaryOf = (p) => {
    const l = LISTINGS[p];
    const dirs = l.items.filter((i) => i.type === "dir");
    const audios = l.items.filter((i) => i.type === "file" && /audio/.test(i.mime_type || ""));
    return { path: p, name: l.name, dirCount: dirs.length, audioCount: audios.length, coverItem: null, descItem: null, descPreview: "" };
  };
  const recordOf = (p) => {
    const l = LISTINGS[p];
    const segs = p.split("/").filter(Boolean); segs.pop();
    return {
      path: p, name: l.name, parentPath: segs.length ? "/" + segs.join("/") : "/",
      dirs: l.items.filter((i) => i.type === "dir").map((d) => ({ name: d.name, path: d.path })),
      audios: l.items.filter((i) => i.type === "file" && /audio/.test(i.mime_type || "")).map((a) => ({ name: a.name, path: a.path, size: a.size, mime_type: a.mime_type })),
      coverItem: null, descItem: null, descText: "", descLoaded: true,
    };
  };
  const fetchImpl = async (url) => {
    const u = new URL(String(url));
    const action = u.searchParams.get("action");
    let data = { ok: true };
    if (action === "public/bootstrap") {
      data = { ok: true, authEnabled: true, yandexClientId: "cid", catalogPublicUrl: "https://disk.yandex.com/d/Qb_HBohs2k5iEg" };
    } else if (action === "catalog/folder") {
      const p = u.searchParams.get("path") || "/";
      const children = u.searchParams.get("children") === "1";
      folderRequests.push({ path: p, children });
      const rec = recordOf(p);
      data = { ok: true, folder: rec, children: children ? Object.fromEntries(rec.dirs.map((d) => [d.path, summaryOf(d.path)])) : null, fromCache: true };
    } else if (u.pathname.endsWith("/public/resources")) {
      throw new Error("Direct Yandex Disk access must not happen when the gateway serves the catalog");
    }
    const body = JSON.stringify(data);
    return { ok: true, status: 200, text: async () => body, json: async () => data };
  };

  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "https://functions.yandexcloud.net/testfunc", fetchImpl });
  T.setUserForTest({ id: "u_1", name: "Слушатель", role: "user" }, "tok_1");
  T.showView("catalog");

  // Вход: ровно один запрос — корень + сводки дочерних папок
  await T.loadCatalog(false);
  await flushAsync();
  assert.deepEqual(folderRequests, [{ path: "/", children: true }], "entry = exactly one level-1 request");
  const section = T.foldersByPath.get("/Раздел");
  assert.equal(section.summaryLoaded, true);
  assert.equal(section.loaded, false, "section content is NOT loaded on entry");
  assert.equal(section.dirCount, 2);
  const bookB = T.foldersByPath.get("/Книга B");
  assert.equal(bookB.summaryLoaded, true);
  assert.equal(bookB.audioCount, 2);

  // Раскрытие раздела: один запрос уровня 2
  folderRequests.length = 0;
  T.expandedSections.add("/Раздел");
  T.renderCatalog();
  await flushAsync();
  assert.deepEqual(folderRequests, [{ path: "/Раздел", children: true }], "section expand = one level-2 request");
  assert.equal(T.foldersByPath.get("/Раздел").loaded, true);
  assert.equal(T.foldersByPath.get("/Раздел/Книга А1").summaryLoaded, true);
  assert.equal(T.foldersByPath.get("/Раздел/Книга А1").loaded, false);

  // Открытие книги: один запрос без children — только её главы
  folderRequests.length = 0;
  await T.openBookPage("/Раздел/Книга А1");
  await flushAsync();
  assert.deepEqual(folderRequests, [{ path: "/Раздел/Книга А1", children: false }], "book open = one request for its chapters");
  const book = T.foldersByPath.get("/Раздел/Книга А1");
  assert.equal(book.loaded, true);
  assert.equal(book.audios.length, 1);
});

test("lazy loading: «Продолжить слушать» and progress badges work from history without loading book folders", async () => {
  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "" });
  await flushAsync();
  const rootUrl = T.getState().ROOT_URL;

  // Книга в ещё не загруженной папке: прогресс известен только из истории
  const key = `${rootUrl}|||/Далёкая/Книга X/05.mp3`;
  T.upsertTrack(key, {
    title: "05.mp3", duration: 600, position: 120, completed: false,
    lastPlayedAt: Date.now(), inHistory: true,
    bookPath: "/Далёкая/Книга X", folderName: "Книга X",
  });

  T.renderCatalog();
  assert.equal(T.dom.continueShelf.classList.contains("hidden"), false, "continue shelf visible without catalog scan");
  assert.equal(T.dom.continueShelfGrid.children.length, 1);
  assert.ok(findNodeWithText(T.dom.continueShelfGrid, "Книга X"), "shelf shows the book from history");

  // Прогресс незагруженной книги считается по трекам + счётчику глав из сводки
  const stub = T.createEmptyFolderRecord("/Далёкая/Книга X", "Книга X");
  stub.audioCount = 4; // из серверной сводки
  const prog = T.getBookProgress(stub);
  assert.equal(prog.status, "in_progress");
  assert.equal(prog.totalCount, 4);
  assert.equal(prog.pct, 5); // 120/600 = 0.2 главы из 4
  assert.equal(prog.resumeItem.path, "/Далёкая/Книга X/05.mp3");
  assert.equal(prog.resumeBookPath, "/Далёкая/Книга X");

  // Фильтр «В процессе» находит незагруженную книгу по истории
  const root = T.foldersByPath.get("/") || T.createEmptyFolderRecord("/", "Аудиотека");
  root.loaded = true;
  T.foldersByPath.set("/", root);
  T.setCatalogStatusFilterForTest("in_progress");
  T.renderCatalog();
  assert.ok(findNodeWithText(T.dom.catalogContent, "Книга X"), "status filter surfaces unloaded in-progress book");
});

test("lazy loading (cloud): global search finds books on unloaded levels via server meta index", async () => {
  const searchQueries = [];
  const fetchImpl = async (url) => {
    const u = new URL(String(url));
    const action = u.searchParams.get("action");
    let data = { ok: true };
    if (action === "public/bootstrap") {
      data = { ok: true, authEnabled: true, catalogPublicUrl: "https://disk.yandex.com/d/Qb_HBohs2k5iEg" };
    } else if (action === "catalog/search") {
      searchQueries.push(u.searchParams.get("q"));
      data = { ok: true, metaReady: true, matches: [{ path: "/Глубоко/Серия/Книга Н", name: "Книга Н", audioCount: 3, dirCount: 0 }] };
    }
    const body = JSON.stringify(data);
    return { ok: true, status: 200, text: async () => body, json: async () => data };
  };
  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "https://functions.yandexcloud.net/testfunc", fetchImpl });
  T.setUserForTest({ id: "u_1", name: "Слушатель", role: "user" }, "tok_1");
  T.showView("catalog");

  const root = T.createEmptyFolderRecord("/", "Аудиотека");
  root.loaded = true;
  T.foldersByPath.set("/", root);

  T.dom.catalogSearch.value = "КНИГА Н";
  T.dom.catalogSearch.dispatchEvent({ type: "input" });
  await T.runServerCatalogSearch("книга н");
  await flushAsync();

  assert.deepEqual(searchQueries, ["книга н"]);
  const state = T.getServerSearchState();
  assert.equal(state.ready, true);
  assert.equal(state.matches.length, 1);
  const found = T.foldersByPath.get("/Глубоко/Серия/Книга Н");
  assert.ok(found, "search result registered as summary stub");
  assert.equal(found.audioCount, 3);
  assert.equal(found.loaded, false);
  // Заголовок секции задаётся через innerHTML (фейковый DOM его не парсит),
  // поэтому проверяем саму карточку результата и наличие секции в выдаче.
  assert.ok(T.dom.catalogContent.children.length > 0, "search results section rendered");
  assert.ok(findNodeWithText(T.dom.catalogContent, "Книга Н"), "deep book visible without loading its folder");
});

function findImg(node, pred) {
  if (!node) return null;
  if (node.tagName === "IMG" && (!pred || pred(node))) return node;
  for (const ch of node.children || []) {
    const found = findImg(ch, pred);
    if (found) return found;
  }
  return null;
}

test("section page («О разделе»): subfolder covers load and are rendered, not just the section cover", async () => {
  // Облачный режим: сводки детей приходят с coverItem, но без готового URL обложки.
  // Баг был в том, что URL резолвился в фоне, а сетка подпапок на странице раздела не перерисовывалась.
  const recordOf = (p, name, dirs, audios, cover) => ({
    path: p, name, parentPath: p === "/" ? "/" : "/" + p.split("/").filter(Boolean).slice(0, -1).join("/"),
    dirs: dirs.map((d) => ({ name: d, path: p === "/" ? "/" + d : p + "/" + d })),
    audios: audios.map((a) => ({ name: a, path: p + "/" + a, size: 100, mime_type: "audio/mpeg" })),
    coverItem: cover ? { name: cover, path: p + "/" + cover, mime_type: "image/jpeg" } : null,
    descItem: null, descText: "", descLoaded: true,
  });
  const summaryOf = (rec) => ({
    path: rec.path, name: rec.name, dirCount: rec.dirs.length, audioCount: rec.audios.length,
    coverItem: rec.coverItem, descItem: null, descPreview: "",
  });
  const root = recordOf("/", "Аудиотека", ["Раздел"], [], null);
  const section = recordOf("/Раздел", "Раздел", ["Книга А"], [], "cover.jpg");
  const bookA = recordOf("/Раздел/Книга А", "Книга А", [], ["01.mp3"], "cover.jpg");
  const records = { "/": root, "/Раздел": section, "/Раздел/Книга А": bookA };

  const fetchImpl = async (url) => {
    const u = new URL(String(url));
    const action = u.searchParams.get("action");
    let data = { ok: true };
    if (action === "public/bootstrap") {
      data = { ok: true, authEnabled: true, catalogPublicUrl: "https://disk.yandex.com/d/Qb_HBohs2k5iEg" };
    } else if (action === "catalog/folder") {
      const p = u.searchParams.get("path") || "/";
      const children = u.searchParams.get("children") === "1";
      const rec = records[p];
      data = { ok: true, folder: rec, children: children ? Object.fromEntries(rec.dirs.map((d) => [d.path, summaryOf(records[d.path])])) : null, fromCache: true };
    } else if (action === "disk/download") {
      const p = u.searchParams.get("path") || "";
      data = { ok: true, href: "https://dl.mock/cover?path=" + encodeURIComponent(p) };
    }
    const body = JSON.stringify(data);
    return { ok: true, status: 200, text: async () => body, json: async () => data };
  };

  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "https://functions.yandexcloud.net/testfunc", fetchImpl });
  T.setUserForTest({ id: "u_1", name: "Слушатель", role: "user" }, "tok_1");
  T.showView("catalog");
  await T.loadCatalog(false);
  await flushAsync();

  // Открываем страницу раздела (как по кнопке «О разделе»)
  await T.openBookPage("/Раздел");
  await flushAsync();

  assert.equal(T.getState().activeView, "book");
  assert.equal(T.getState().activeBookPath, "/Раздел");
  const sub = T.foldersByPath.get("/Раздел/Книга А");
  assert.ok(sub.coverUrl, "subfolder cover URL must be resolved");
  // Главное: обложка подпапки реально отрисована в сетке подпапок страницы раздела.
  const img = findImg(T.dom.bookSubfoldersGrid, (n) => /cover/.test(String(n.src || "")));
  assert.ok(img, "subfolder cover image must be rendered in the section page subfolder grid");
});

test("admin: «Прослушанные книги» is a collapsible button (renamed from «Популярные книги»), collapsed by default", () => {
  assert.equal(HTML.includes("Популярные книги"), false, "old label removed");
  assert.equal(HTML.includes("Прослушанные книги"), true, "new label present");
  assert.equal(HTML.includes('id="adminBookStatsToggle"'), true, "toggle button exists");

  const { T } = buildDomHarness(HTML, { apiBaseUrlOverride: "" });
  const toggle = T.dom.adminBookStatsToggle;
  const list = T.dom.adminBookStatsList;

  // По умолчанию список свёрнут
  assert.equal(list.classList.contains("hidden"), true, "list collapsed by default");

  // Клик раскрывает
  toggle.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(list.classList.contains("hidden"), false, "list expanded on click");

  // Повторный клик сворачивает
  toggle.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(list.classList.contains("hidden"), true, "list collapsed again on second click");
});
