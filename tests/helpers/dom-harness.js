"use strict";

// Общий DOM-харнес: запускает клиентский скрипт из index.html в vm-контексте
// с фейковыми DOM/localStorage/fetch и раскрывает внутренности через window.__TEST__.
const assert = require("node:assert/strict");
const vm = require("node:vm");

function extractScriptFromHtml(html) {
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m, "Expected <script> block in index.html");
  return m[1];
}

function createFakeElement(tag, id, className) {
  const classes = new Set((className || "").split(/\s+/).filter(Boolean));
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  let _innerHTML = "";
  let _textContent = "";

  const el = {
    tagName: String(tag || "div").toUpperCase(),
    id: id || "",
    style: {},
    dataset: {},
    value: "",
    checked: false,
    disabled: false,
    required: false,
    title: "",
    src: "",
    alt: "",
    href: "",
    children,
    classList: {
      add(...cs) { cs.forEach((c) => classes.add(c)); },
      remove(...cs) { cs.forEach((c) => classes.delete(c)); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) { classes.delete(c); return false; }
          classes.add(c); return true;
        }
        if (force) classes.add(c); else classes.delete(c);
        return !!force;
      },
      contains(c) { return classes.has(c); },
    },
    get className() { return Array.from(classes).join(" "); },
    set className(v) {
      classes.clear();
      String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const arr = listeners.get(ev) || [];
      listeners.set(ev, arr.filter((x) => x !== fn));
    },
    dispatchEvent(evObj) {
      const arr = listeners.get(evObj.type) || [];
      for (const fn of arr) fn(evObj);
    },
    click() { el.dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} }); },
    focus() {},
    scrollIntoView() {},
    remove() {},
    appendChild(child) { children.push(child); return child; },
    getBoundingClientRect() { return { top: 0, bottom: 200 }; },
    set innerHTML(v) { _innerHTML = String(v || ""); children.length = 0; },
    get innerHTML() { return _innerHTML; },
    set textContent(v) { _textContent = String(v ?? ""); },
    get textContent() { return _textContent; },
    querySelector(sel) {
      if (sel === ".title" || sel === ".meta" || sel === ".mini-progress > div" || sel === ".chapter-check-btn" || sel === "span" || sel === ".kpi-val" || sel === ".kpi-lbl") {
        return createFakeElement("div");
      }
      return null;
    },
    querySelectorAll() { return []; },
  };
  return el;
}

function buildDomHarness(html, { hash = "#catalog", search = "", apiBaseUrlOverride = null, fetchImpl = null } = {}) {
  let script = extractScriptFromHtml(html);
  if (apiBaseUrlOverride !== null) {
    script = script.replace(/apiBaseUrl:\s*"[^"]*"/, `apiBaseUrl: ${JSON.stringify(apiBaseUrlOverride)}`);
  }
  // Expose internal state/helpers at the end of IIFE for verification
  script = script.replace(
    /initApp\(\);\s*\}\)\(\);/,
    `initApp();
    window.__TEST__ = {
      isNearTrackEnd,
      setTrackCompleted,
      setBookCompleted,
      cancelBookListening,
      getBookProgress,
      isBookFolder,
      normalizeSearchText,
      matchesCatalogFilter,
      collectFolderAudioEntries,
      renderBookDetailContent,
      openBookPage,
      renderCatalog,
      renderHistory,
      refreshFolderContents,
      deleteHistoryItem,
      clearCompletedHistory,
      clearAllHistory,
      applyCloudProgress,
      buildProgressPayload,
      getHistoryClearedAt,
      nextPlayTimestamp,
      storageKeyFor,
      upsertTrack,
      getTrack,
      loadTracks,
      loadJSON,
      saveJSON,
      foldersByPath,
      createEmptyFolderRecord,
      applySettingsToUI,
      showView,
      loadCatalog,
      fetchFolderDetails,
      applyFolderPayload,
      applyServerFolderSummary,
      ensureSectionChildrenLoaded,
      getBookProgressFromTracks,
      renderContinueShelf,
      renderFavoritesResults,
      collectFavoriteRecords,
      loadFavorites,
      saveFavorites,
      loadFavoritesMeta,
      normalizeFavoritesMap,
      isFavoriteBook,
      isFavorite,
      setFavorite,
      toggleFavorite,
      toggleBookFavorite,
      renderAdminDashboard,
      runServerCatalogSearch,
      scheduleServerCatalogSearch,
      prefetchFolderRecord,
      expandedSections,
      getServerSearchState(){ return serverSearchState; },
      setCatalogStatusFilterForTest(f){ catalogStatusFilter = f; },
      setCatalogSearchQueryForTest(q){ catalogSearchQuery = q; },
      setUserForTest(u, tok){ currentUser = u; currentSessionToken = tok || null; },
      setBootstrapForTest(meta){ bootstrapMeta = Object.assign({}, bootstrapMeta, meta); },
      getBootstrap(){ return bootstrapMeta; },
      normalizeOAuthRedirectUri,
      getOAuthRedirectUri,
      oauthRedirectHint,
      showPendingOAuthHint,
      setCurrentTrackForTest(url, bookPath){ currentUrl = url; currentHref = "https://dl.test/a.mp3"; currentBookPath = bookPath; },
      getState(){ return { activeView, currentUser, currentSessionToken, ROOT_URL, currentUrl, currentBookPath, activeBookPath, cloudFavoritesSupported }; },
      dom: {
        yandexAdminLoginBtn: $("#yandexAdminLoginBtn"),
        authStatus: $("#authStatus"),
        headerAdminBtn: $("#headerAdminBtn"),
        headerUserBtn: $("#headerUserBtn"),
        authView: $("#authView"),
        catalogView: $("#catalogView"),
        adminView: $("#adminView"),
        bookMarkDoneBtn: $("#bookMarkDoneBtn"),
        bookFavoriteBtn: $("#bookFavoriteBtn"),
        bookFavoriteText: $("#bookFavoriteText"),
        bookListenBtn: $("#bookListenBtn"),
        bookListenText: $("#bookListenText"),
        bookCancelPlayBtn: $("#bookCancelPlayBtn"),
        bookRefreshBtn: $("#bookRefreshBtn"),
        trackDoneBtn: $("#trackDoneBtn"),
        catalogSearch: $("#catalogSearch"),
        catalogSearchClear: $("#catalogSearchClear"),
        historyList: $("#historyList"),
        historyCount: $("#historyCount"),
        clearCompletedHistoryBtn: $("#clearCompletedHistoryBtn"),
        catalogContent: $("#catalogContent"),
        catalogStatus: $("#catalogStatus"),
        continueShelf: $("#continueShelf"),
        continueShelfGrid: $("#continueShelfGrid"),
        catalogFilters: $("#catalogFilters"),
        bookSubfoldersGrid: $("#bookSubfoldersGrid"),
        bookSubfoldersCard: $("#bookSubfoldersCard"),
        adminBookStatsToggle: $("#adminBookStatsToggle"),
        adminBookStatsList: $("#adminBookStatsList"),
        adminBookStatsCount: $("#adminBookStatsCount"),
        speedSelect: $("#speedSelect"),
        audio: $("#audio"),
        adminFavoriteStatsToggle: $("#adminFavoriteStatsToggle"),
        adminFavoriteStatsList: $("#adminFavoriteStatsList"),
        adminFavoriteStatsCount: $("#adminFavoriteStatsCount"),
      },
    };
    })();`
  );

  const byId = new Map();
  for (const m of html.matchAll(/<([a-z0-9-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)) {
    const tag = m[1];
    const attrsStr = m[2];
    const id = m[3];
    const clsM = attrsStr.match(/\bclass="([^"]+)"/);
    byId.set(id, createFakeElement(tag, id, clsM ? clsM[1] : ""));
  }

  const lsMap = new Map();
  const localStorage = {
    getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
    setItem(k, v) { lsMap.set(k, String(v)); },
    removeItem(k) { lsMap.delete(k); },
    clear() { lsMap.clear(); },
  };

  const docListeners = new Map();
  const document = {
    title: "",
    visibilityState: "visible",
    body: createFakeElement("body"),
    querySelector(sel) {
      if (sel.startsWith("#")) {
        const id = sel.slice(1);
        if (!byId.has(id)) byId.set(id, createFakeElement("div", id));
        return byId.get(id);
      }
      return null;
    },
    querySelectorAll() { return []; },
    createElement(tag) { return createFakeElement(tag); },
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener() {},
  };
  // Patch audio element with extra playback methods/props
  const audioEl = byId.get("audio");
  Object.assign(audioEl, {
    currentTime: 0,
    duration: NaN,
    volume: 1,
    playbackRate: 1,
    paused: true,
    muted: false,
    buffered: { length: 0, end: () => 0 },
    load() {},
    play() { return Promise.resolve(); },
    pause() { this.paused = true; },
  });

  // Переход в Яндекс.OAuth: реальной навигации в тестах нет, ссылку запоминаем
  // в loc.__lastAuthorize (её видно из теста через возвращённый loc).
  const loc = {
    origin: "https://seva41seva.github.io",
    pathname: "/audiobook-catalog/",
    hash,
    search,
    protocol: "https:",
    assign(u) { loc.__lastAuthorize = String(u); },
  };

  const context = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    JSON,
    URL,
    URLSearchParams,
    Error,
    Promise,
    TextDecoder,
    AbortController,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (fn) => 1,
    confirm: () => true,
    alert: () => {},
    prompt: () => "",
    localStorage,
    location: loc,
    history: {
      pushState(_s, _t, u) { if (String(u).startsWith("#")) loc.hash = u; },
      replaceState(_s, _t, u) { const i = String(u).indexOf("#"); if (i >= 0) loc.hash = String(u).slice(i); },
    },
    navigator: {
      clipboard: { writeText: async () => {} },
    },
    matchMedia: () => ({ matches: false }),
    crypto: require("node:crypto").webcrypto,
    fetch: fetchImpl || (async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        ok: true,
        type: "dir",
        name: "Аудиотека",
        _embedded: { items: [], total: 0 },
      }),
      json: async () => ({ ok: true }),
    })),
    document,
  };
  context.window = context;
  context.window.addEventListener = () => {};
  context.window.scrollTo = () => {};

  vm.runInNewContext(script, context);
  return { T: context.__TEST__, localStorage, loc, lsMap };
}

module.exports = { extractScriptFromHtml, createFakeElement, buildDomHarness };
