import { callable, definePlugin, routerHook } from "@decky/api";
import {
  ButtonItem, DialogButton, Focusable, Navigation, PanelSection, PanelSectionRow, Router, SliderField, staticClasses,
  Tabs, TextField, ToggleField,
} from "@decky/ui";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CART_PRESET_IDS, COLOR_PRESETS, OV_KEYS, THICK_MAX, thicknessName, WEAR_SORTED, THICK_MIN, CORNER_MAX, DISC_PRESET_IDS, HslColor, ItemOv, Look, CheckLine, CustomColor, DEFAULTS, Engine, InsertArt, Provider,
  SHAPE_IDS, SHAPE_LABELS, Settings, ShapeId, StyleId, WEAR_LABELS, TEMPLATES, TemplateIn, autoWindowColor, whiteWindowColor, buildInteriorPreview, buildMedia, resolvePreset, caseColorOf, spineColorOf, MAX_PRESETS, DEFAULT_PRESET, cssToHsl, loadSettings, withLessMotion,
  ADJUST_RANGE, ART_Y_MAX, ART_Y_MIN, LOGO_POS_IDS, LOGO_POS_LABELS, loadTemplates, dropBrowserSettings, sanitize, loadBest, gamePageKey, lookForIds, lookParts, mediaColorOf, mediaGeom, normId, paletteFor, registerTemplates, styleLabel, templateIds, wearCss,
} from "./engine";
import { LaunchGate } from "./launch";
import { patchGameMenu } from "./contextMenu";

const PAGE = "/sanso-3d-cases";

// The plugin's icon: an isometric cube drawn at a true isometric proportion (about 0.8 as wide as high), so it is
// narrower than the old Font Awesome cube, which was as wide as it was tall and looked stretched.
function CubeIcon() {
  return (
    <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round">
      <path d="M12 1.6 20.6 6.6 20.6 17.4 12 22.4 3.4 17.4 3.4 6.6 Z" />
      <path d="M3.4 6.6 12 11.6 20.6 6.6" />
      <path d="M12 11.6 12 22.4" />
    </svg>
  );
}

// ---------- Steam data (undocumented, every access is guarded) ----------

function steamDocuments(): Document[] {
  const out: Document[] = [];
  const add = (w: any) => {
    try { if (w && w.document && w.document.body && out.indexOf(w.document) < 0) out.push(w.document); } catch (e) { /* ignore */ }
  };
  add(window);
  const R: any = Router;
  try { add(R && R.WindowStore && R.WindowStore.GamepadUIMainWindowInstance && R.WindowStore.GamepadUIMainWindowInstance.BrowserWindow); } catch (e) { /* ignore */ }
  try {
    const list = R && R.WindowStore && R.WindowStore.SteamUIWindows;
    if (list && typeof list.forEach === "function") list.forEach((x: any) => add(x && (x.BrowserWindow || x)));
  } catch (e) { /* ignore */ }
  return out;
}

interface AppEntry { key: string; id: number; name: string; shortcut: boolean }
let appIdx: { t: number; byKey: Map<string, AppEntry>; byName: Map<string, string | null> } | null = null;

const TOOL_NAMES = /proton|steam linux runtime|steamworks common|steamvr|redistributable/i;

// Every game Steam knows, keyed by the unsigned app id. Non-Steam shortcuts have negative / 64-bit ids; they are
// all folded into the same key here, so a cover and a game list entry always agree on who the game is.
function buildIndex(force?: boolean) {
  const now = Date.now();
  if (appIdx && !force && now - appIdx.t < 8000) return appIdx;
  const byKey = new Map<string, AppEntry>();
  const add = (a: any) => {
    try {
      if (!a || a.appid === undefined || !a.display_name) return;
      const key = normId(a.appid);
      if (!key || byKey.has(key)) return;
      byKey.set(key, { key, id: Number(a.appid), name: String(a.display_name), shortcut: a.app_type === 1073741824 });
    } catch (e) { /* ignore */ }
  };
  try {
    const cs: any = (window as any).collectionStore;
    const lists: any[] = [];
    if (cs) {
      lists.push(cs.allGamesCollection, cs.allAppsCollection, cs.localGamesCollection, cs.deckDesktopApps);
      try { if (cs.appTypeCollectionMap && cs.appTypeCollectionMap.get) { lists.push(cs.appTypeCollectionMap.get("type-games")); lists.push(cs.appTypeCollectionMap.get("type-other")); } } catch (e) { /* ignore */ }
      for (const c of (cs.userCollections || [])) lists.push(c);
    }
    for (const c of lists) {
      try {
        const apps = c && (c.allApps || (c.apps && typeof c.apps.values === "function" ? Array.from(c.apps.values()) : null));
        if (apps) for (const a of Array.from(apps) as any[]) add(a);
      } catch (e) { /* ignore */ }
    }
    try {
      const m: any = (window as any).appStore && (window as any).appStore.m_mapApps;
      if (m && typeof m.forEach === "function") m.forEach((a: any) => add(a));
    } catch (e) { /* ignore */ }
  } catch (e) { /* ignore */ }
  const byName = new Map<string, string | null>();
  byKey.forEach((e) => {
    const n = e.name.toLowerCase();
    byName.set(n, byName.has(n) ? null : e.key);
  });
  appIdx = { t: now, byKey, byName };
  return appIdx;
}

function appName(key: string): string {
  const e = buildIndex().byKey.get(key);
  if (e) return e.name;
  try {
    const st = (window as any).appStore;
    const o = st.GetAppOverviewByAppID(Number(key)) || st.GetAppOverviewByAppID(Number(key) | 0);
    return (o && o.display_name) || "";
  } catch (e2) { return ""; }
}

interface CollInfo { id: string; name: string; apps: string[] }
let collCache: { t: number; list: CollInfo[]; byApp: Map<string, string[]>; names: Map<string, string> } | null = null;

function collections(force?: boolean) {
  const now = Date.now();
  if (collCache && !force && now - collCache.t < 8000) return collCache;
  const list: CollInfo[] = [];
  try {
    const cs: any = (window as any).collectionStore;
    const uc: any[] = (cs && cs.userCollections) || [];
    for (const c of uc) {
      let apps: any[] = [];
      try {
        if (c.allApps) apps = Array.from(c.allApps);
        else if (c.apps && typeof c.apps.values === "function") apps = Array.from(c.apps.values());
      } catch (e) { apps = []; }
      list.push({
        id: String(c.id), name: String(c.displayName || c.name || c.id),
        apps: apps.map((a: any) => normId(a && (a.appid !== undefined ? a.appid : a))).filter((x: string) => !!x),
      });
    }
  } catch (e) { /* ignore */ }
  const byApp = new Map<string, string[]>();
  const names = new Map<string, string>();
  for (const c of list) {
    names.set(c.id, c.name);
    for (const a of c.apps) {
      const arr = byApp.get(a);
      if (arr) arr.push(c.id); else byApp.set(a, [c.id]);
    }
  }
  collCache = { t: now, list, byApp, names };
  return collCache;
}

const provider: Provider = {
  getDocs: steamDocuments,
  // the route Steam's own router has for its main window (the window's address may not follow it)
  pagePath: (doc: Document) => {
    try {
      const R: any = Router, w = R && R.WindowStore && R.WindowStore.GamepadUIMainWindowInstance;
      const path = w && (w.LocationPathName || w.m_history?.location?.pathname);
      if (typeof path === "string" && w.BrowserWindow && w.BrowserWindow.document === doc) return path;
    } catch (e) { /* unknown */ }
    return "";
  },
  appName,
  collectionsOf: (key) => collections().byApp.get(key) || [],
  collectionName: (id) => collections().names.get(id) || "",
  resolveId: (cands) => {
    let ix = buildIndex();
    for (let pass = 0; pass < 2; pass++) {
      for (const c of cands) {
        const k = normId(c);
        if (k && ix.byKey.has(k)) return k;
      }
      // a game added a moment ago (new shortcut) may not be in the list yet: refresh once, at most every 3 s
      if (pass === 0 && Date.now() - ix.t > 3000) ix = buildIndex(true); else break;
    }
    return null;
  },
  byName: (name) => buildIndex().byName.get(name.trim().toLowerCase()) || null,
  playInfo: (key) => {
    try {
      const st = (window as any).appStore;
      const e = buildIndex().byKey.get(key);
      const o = st.GetAppOverviewByAppID(e ? e.id : Number(key)) || st.GetAppOverviewByAppID(Number(key) | 0);
      if (!o) return null;
      return { minutes: Number(o.minutes_playtime_forever) || 0, last: Number(o.rt_last_time_played) || 0 };
    } catch (e) { return null; }
  },
  // the same art sources Steam's own cover uses: your custom art first, then the cached and store covers
  artUrls: (key) => {
    const out: string[] = [];
    try {
      const st = (window as any).appStore;
      const e = buildIndex().byKey.get(key);
      const o = st.GetAppOverviewByAppID(e ? e.id : Number(key)) || st.GetAppOverviewByAppID(Number(key) | 0);
      if (!o) return out;
      const add = (v: any) => { (Array.isArray(v) ? v : [v]).forEach((u: any) => { if (typeof u === "string" && u && out.indexOf(u) < 0) out.push(u); }); };
      try { add(st.GetCustomVerticalCapsuleURLs(o)); } catch (x) { /* ignore */ }
      try { add(st.GetCachedVerticalCapsuleURL(o)); } catch (x) { /* ignore */ }
      try { if (!(o.BIsModOrShortcut && o.BIsModOrShortcut())) add(st.GetVerticalCapsuleURLForApp(o)); } catch (x) { /* ignore */ }
    } catch (x) { /* ignore */ }
    return out;
  },
};

interface GameInfo { id: string; name: string; shortcut: boolean; installed: boolean }
// the games installed on this device (the "local games" of Steam's own collections); null when Steam does not give that list
function installedKeys(): Set<string> | null {
  try {
    const c: any = (window as any).collectionStore && (window as any).collectionStore.localGamesCollection;
    const apps = c && (c.allApps || (c.apps && typeof c.apps.values === "function" ? Array.from(c.apps.values()) : null));
    if (!apps) return null;
    const set = new Set<string>();
    for (const a of Array.from(apps) as any[]) { const k = a && a.appid !== undefined ? normId(a.appid) : ""; if (k) set.add(k); }
    return set.size ? set : null;
  } catch (e) { return null; }
}
function allGames(): GameInfo[] {
  const out: GameInfo[] = [];
  const inst = installedKeys();
  buildIndex().byKey.forEach((e) => { if (!TOOL_NAMES.test(e.name)) out.push({ id: e.key, name: e.name, shortcut: e.shortcut, installed: !inst || e.shortcut || inst.has(e.key) }); });
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

const VERSION = "2.0.1";
const lifeStats = { api: false, events: 0, last: 0, actions: 0 };

// ---------- optional background part (reports, fallback injection, safe-mode file) ----------
// Every call has a timeout: if the Python part is not running, a callable never answers. The 3D effect never waits for it.

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("no answer")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
async function be<T>(fn: () => Promise<T>, ms?: number): Promise<T | null> {
  try { return await withTimeout(fn(), ms || 4000); } catch (e) { return null; }
}
const cPing = callable<[], any>("ping");
const cLoadSettings = callable<[], any>("load_settings");
const cSaveSettings = callable<[string], boolean>("save_settings");
const cGetSafe = callable<[], boolean>("get_safe_mode");
const cSetSafe = callable<[boolean], boolean>("set_safe_mode");
const cSaveReport = callable<[string], any>("save_report");
const cFbStart = callable<[string, string], any>("fallback_start");
const cFbCall = callable<[string, string], any>("fallback_call");
const cFbStop = callable<[], any>("fallback_stop");
const cListTpl = callable<[], any>("list_templates");
const cGetTpl = callable<[string], any>("get_template");

// ---------- shared state ----------

let engine: Engine | null = null;
let current: Settings = sanitize({});
let fileReady = false; // the settings file is never written before it has been read, so defaults cannot replace it
let saveTimer: any = null;
const listeners = new Set<() => void>();
const fb = { active: false, targets: 0, error: "" };
let lastReport = "";
let autoSaved = false;
let timers: any[] = [];
let dataTimer: any = null;
let pushTimer: any = null;
let errBase = 0;
const BOOT_KEY = "sanso-3d-boot";
const REASON_KEY = "sanso-3d-safe-reason";

function notify() { listeners.forEach((f) => f()); }

// "Less motion" on battery: Steam's battery state (and the browser's, as a backup) says whether the charger is in
let onBattery = false;
let batteryHandle: any = null;
function forEngine(s: Settings): Settings { return withLessMotion(s, onBattery); }
function setOnBattery(v: boolean): void {
  if (v === onBattery) return;
  onBattery = v;
  if (current.lessMotion !== "battery") return;
  if (engine) engine.update(forEngine(current));
  if (fb.active) schedulePush();
  notify();
}
function watchBattery(): void {
  try {
    const sc: any = (window as any).SteamClient;
    const reg = sc && sc.System && sc.System.RegisterForBatteryStateChanges;
    if (reg) {
      // eACState: 1 = not plugged in, 2 = charging, 3 = plugged in (slow charger); no battery = always plugged in
      batteryHandle = reg.call(sc.System, (st: any) => {
        try { if (st && typeof st.eACState === "number") setOnBattery(!!st.bHasBattery && st.eACState === 1); } catch (e) { /* ignore */ }
      });
      return;
    }
  } catch (e) { /* not available */ }
  try {
    const nav: any = navigator;
    if (nav && typeof nav.getBattery === "function") {
      nav.getBattery().then((b: any) => {
        const upd = () => setOnBattery(!b.charging);
        upd(); b.addEventListener("chargingchange", upd);
      }).catch(() => { /* ignore */ });
    }
  } catch (e) { /* ignore */ }
}

async function writeSettings(s: Settings): Promise<boolean> {
  return (await be(() => cSaveSettings(JSON.stringify(s)), 5000)) === true;
}
function flushSave(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer); saveTimer = null;
  void writeSettings(current);
}
function queueSave(): void {
  if (!fileReady) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 250); // sliders change many times a second
}
async function readStored(): Promise<boolean> {
  const r = await be(() => cLoadSettings(), 5000);
  if (!r || !r.ok) return false;
  if (r.text) {
    try { current = sanitize(JSON.parse(r.text)); } catch (e) { return false; }
  } else {
    current = loadSettings(); // first run with the file: move over what browser storage still has
    if (await writeSettings(current)) dropBrowserSettings();
  }
  fileReady = true;
  return true;
}

function commit(next: Settings) {
  current = next;
  queueSave();
  if (engine) engine.update(forEngine(next));
  if (fb.active) schedulePush();
  notify();
}

function usingFallback(): boolean {
  return fb.active && !(engine && engine.libraryReachable());
}

function buildData() {
  const ix = buildIndex(true);
  const apps: any[] = [];
  ix.byKey.forEach((e) => {
    if (apps.length >= 5000) return;
    const p = provider.playInfo(e.key);
    apps.push({ k: e.key, n: e.name, sc: e.shortcut ? 1 : 0, m: p ? p.minutes : 0, l: p ? p.last : 0 });
  });
  const colls = collections(true).list.map((c) => ({ id: c.id, n: c.name, a: c.apps }));
  return { apps, colls };
}

async function fallbackCall(name: string, arg: string): Promise<any> {
  return be(() => cFbCall(name, arg), 9000);
}

function schedulePush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { void fallbackCall("update", JSON.stringify(forEngine(current))); }, 400);
}

async function startFallback(): Promise<void> {
  if (fb.active || current.safeMode || current.fallback === "off") return;
  const r = await be(() => cFbStart(JSON.stringify(forEngine(current)), JSON.stringify(buildData())), 30000);
  if (r && r.ok) {
    fb.active = true; fb.targets = r.targets; fb.error = "";
    if (tpl.raw.length) void fallbackCall("setTemplates", JSON.stringify(tpl.raw));
    clearInterval(dataTimer);
    dataTimer = setInterval(() => { void fallbackCall("setData", JSON.stringify(buildData())); }, 60000);
  } else {
    fb.error = r ? (r.error || "no library window found") : "the background part is not answering";
    if (!autoSaved) { autoSaved = true; void saveReport("Fallback injection failed: " + fb.error); }
  }
  notify();
}

async function stopFallback(): Promise<void> {
  clearInterval(dataTimer); clearTimeout(pushTimer);
  const was = fb.active;
  fb.active = false; fb.targets = 0;
  if (was) await be(() => cFbStop(), 6000);
  notify();
}

// ---------- template pictures (frames) from ~/homebrew/settings/3d-game-cases/templates ----------
const tpl = { folder: "", found: 0, loaded: 0, loading: false, raw: [] as TemplateIn[], error: "" };

async function loadTemplatesNow(): Promise<void> {
  if (tpl.loading || current.safeMode) return;
  tpl.loading = true; tpl.error = ""; notify();
  try {
    const l = await be(() => cListTpl(), 6000);
    if (!l) { tpl.error = "the background part is not answering"; return; }
    tpl.folder = l.folder || ""; tpl.found = (l.names || []).length;
    const raw: TemplateIn[] = [];
    for (const name of (l.names || []) as string[]) {
      const t = await be(() => cGetTpl(name), 10000);
      if (t && t.url) raw.push({ name: t.name, url: t.url, win: t.win });
    }
    const list = await loadTemplates(document, raw);
    tpl.raw = raw; tpl.loaded = list.length;
    if (engine) engine.setTemplates(list); else registerTemplates(list);
    if (fb.active) void fallbackCall("setTemplates", JSON.stringify(raw));
  } catch (e) {
    tpl.error = String((e as any) && (e as any).message ? (e as any).message : e);
  } finally {
    tpl.loading = false; notify();
  }
}

function startEngine() {
  if (engine || current.safeMode || current.fallback === "always") return;
  engine = new Engine(forEngine(current), provider, { selfDoc: document });
  // a sealed game's wrap was torn off on its first launch: its own "Sealed" wear is done
  engine.onTear = (key: string) => {
    const o = current.gameOv[key];
    if (!o || o.wear !== "sealed") return;
    const gameOv = { ...current.gameOv }; const n: ItemOv = { ...o }; delete n.wear;
    if (Object.keys(n).length) gameOv[key] = n; else delete gameOv[key];
    commit({ ...current, gameOv });
  };
  engine.start();
  if (runningGames.size) engine.setSleeping(true);
  errBase = 0;
}
function stopEngine() {
  if (engine) { engine.stop(); engine = null; }
}

function scheduleFallbackChecks() {
  const maybe = () => {
    if (current.safeMode || current.fallback === "off" || fb.active) return;
    if (current.fallback === "always" || (engine && !engine.libraryReachable())) void startFallback();
  };
  timers.push(setTimeout(maybe, current.fallback === "always" ? 800 : 8000));
  timers.push(setTimeout(maybe, 25000));
}

function enterSafe(reason: string) {
  try { window.localStorage.setItem(REASON_KEY, reason); } catch (e) { /* ignore */ }
  stopEngine();
  void stopFallback();
  void be(() => cSetSafe(true));
  commit({ ...current, safeMode: true });
}
function leaveSafe() {
  try { window.localStorage.removeItem(REASON_KEY); window.localStorage.setItem(BOOT_KEY, JSON.stringify({ running: false, n: 0, t: Date.now() })); } catch (e) { /* ignore */ }
  void be(() => cSetSafe(false));
  commit({ ...current, safeMode: false });
  startEngine();
  scheduleFallbackChecks();
}

// If the plugin keeps failing to survive its first seconds (for example the library breaks and Steam restarts),
// it switches itself off after three tries in a row.
function bootGuard(): boolean {
  try {
    const raw = window.localStorage.getItem(BOOT_KEY);
    const prev = raw ? JSON.parse(raw) : null;
    const n = prev && prev.running ? (prev.n || 0) + 1 : 0;
    window.localStorage.setItem(BOOT_KEY, JSON.stringify({ running: true, n, t: Date.now() }));
    timers.push(setTimeout(() => { try { window.localStorage.setItem(BOOT_KEY, JSON.stringify({ running: false, n: 0, t: Date.now() })); } catch (e) { /* ignore */ } }, 25000));
    return n >= 3;
  } catch (e) { return false; }
}

// ---------- game launch / exit notifications (experimental animation + wear refresh) ----------

let lifeHandle: any = null;
let actionHandle: any = null;
let taskHandle: any = null;
let endHandle: any = null;
let lastKey = ""; // the game of the latest Play
const gate = new LaunchGate(); // one animation per launch, however often Steam reports it
// games running right now: while any runs, the plugin sleeps (no page watching, timers or animations)
const runningGames = new Set<string>();
function updateSleep(): void { if (engine) engine.setSleeping(runningGames.size > 0); }
let pending: { key: string; timer: any } | null = null;
const AFTER_LOGO_MS = 1700; // Steam's logo zooms in and settles in about this time
function firePending(): void {
  if (!pending) return;
  const k = pending.key; clearTimeout(pending.timer); pending = null;
  void playInsertAny(k);
}
function schedulePending(key: string): void {
  if (pending) clearTimeout(pending.timer);
  pending = { key, timer: setTimeout(firePending, AFTER_LOGO_MS) };
}

// whether it plays is decided per game by the engine (the global switch, or the game's own or its collection's); "preview" plays it anyway
async function playInsertAny(key: string | null, eject = false, preview = false, inset = 0): Promise<boolean> {
  // the game page may hold no covers at all, so do not require tagged covers here
  if (engine && (engine.libraryReachable() || !fb.active)) return engine.playInsert(key, { eject, force: preview, inset });
  if (fb.active) { const r = await fallbackCall(preview ? (eject ? "previewEject" : "previewInsert") : (eject ? "playEject" : "playInsert"), JSON.stringify(preview ? { key, inset } : key)); return !!(r && r.ok && (r.values || []).some((v: any) => v === true)); }
  return false;
}
// Preview from the panel. The Quick Access menu stays open, so the animation is laid out in the room left of it,
// and on a game's page it plays that game's own case.
function previewAnim(panel: HTMLElement | null, eject: boolean): void {
  let key: string | null = null, inset = 0;
  try {
    const R: any = Router, main = R?.WindowStore?.GamepadUIMainWindowInstance?.BrowserWindow;
    if (main) {
      key = gamePageKey(main.document, provider) || null;
      // the menu's width: from the button to the right edge of its window, plus the menu's tab column and padding
      const view = panel?.ownerDocument.defaultView, W = main.innerWidth;
      const est = view && panel ? view.innerWidth - panel.getBoundingClientRect().left + 64 : W * 0.4;
      inset = Math.round(Math.max(W * 0.3, Math.min(W * 0.48, est)));
    }
  } catch (e) { /* plays full width, with any cover on screen */ }
  void playInsertAny(key, eject, true, inset);
}
// quitting a game: Steam's library comes back a moment later, so wait until a Steam window is visible again
let ejectTimer: any = null;
function scheduleEject(key: string): void {
  clearTimeout(ejectTimer);
  const started = Date.now();
  const tryNow = async () => {
    ejectTimer = null;
    if (current.safeMode) return;
    if (await playInsertAny(key, true)) return;
    if (Date.now() - started < 8000) ejectTimer = setTimeout(() => { void tryNow(); }, 400);
  };
  ejectTimer = setTimeout(() => { void tryNow(); }, 700);
}
async function refreshAny(): Promise<void> {
  if (engine && engine.libraryReachable()) engine.refreshWear();
  else if (fb.active) await fallbackCall("setData", JSON.stringify(buildData()));
}

function startInsert(key: string): void {
  if (lookForIds(current, key, provider.collectionsOf(key)).when === "after") schedulePending(key);
  else void playInsertAny(key);
}

// Launch Manager holds a launch for its prompt before Steam starts it, so no game action reports it yet
function onHeldLaunch(e: Event): void {
  try {
    if (current.safeMode) return;
    const key = normId((e as CustomEvent).detail?.gameId);
    if (!key) return;
    lastKey = key;
    gate.onHeld(key, Date.now());
    startInsert(key);
  } catch (err) { /* never let a notification break Steam */ }
}

function hookLifetime(): void {
  window.addEventListener("launch-manager:held", onHeldLaunch);
  try {
    const sc: any = (window as any).SteamClient;
    const reg = sc && sc.GameSessions && sc.GameSessions.RegisterForAppLifetimeNotifications;
    if (!reg) return;
    lifeStats.api = true;
    lifeHandle = reg.call(sc.GameSessions, (n: any) => {
      try {
        if (!n) return;
        lifeStats.events++; lifeStats.last = Date.now();
        if (current.safeMode) return;
        const key = normId(n.unAppID !== undefined ? n.unAppID : n.appid);
        // the Play-button hook usually got here first; this is the backup for launches it did not see
        if (n.bRunning) {
          if (key) runningGames.add(key);
          if (key && gate.onRunning(key, Date.now())) void playInsertAny(key);
          // after the insert animation has had its time (it draws in its own overlay, unaffected by sleeping)
          setTimeout(updateSleep, 3500);
        }
        else {
          if (key) { runningGames.delete(key); updateSleep(); if (gate.onExit(key, Date.now())) scheduleEject(key); }
          void refreshAny();
        }
      } catch (e) { /* never let a notification break Steam */ }
    });
  } catch (e) { /* not available */ }
  // Play pressed anywhere (library, game page, Home): Steam starts a "LaunchApp" game action right away,
  // seconds before the game process exists, so the animation can play while Steam is still loading.
  try {
    const sc: any = (window as any).SteamClient;
    const reg = sc && sc.Apps && sc.Apps.RegisterForGameActionStart;
    if (reg) {
      actionHandle = reg.call(sc.Apps, (actionId: any, gameId: any, action: any) => {
        try {
          lifeStats.actions++;
          if (current.safeMode) return;
          if (typeof action === "string" && action.indexOf("Launch") < 0) return; // installs, uninstalls...
          const key = normId(gameId);
          if (!key) return;
          lastKey = key;
          if (!gate.onAction(key, actionId, Date.now())) return; // this launch already had its animation
          startInsert(key);
        } catch (e) { /* never let a notification break Steam */ }
      });
    }
    const regEnd = sc && sc.Apps && sc.Apps.RegisterForGameActionEnd;
    if (regEnd) endHandle = regEnd.call(sc.Apps, (actionId: any) => {
      try { if (gate.onEnd(actionId, Date.now()) && lastKey) startInsert(lastKey); } catch (e) { /* ignore */ }
    });
    // "after the logo": Steam shows the game logo first; the animation follows once the logo has had its moment,
    // and at the latest when Steam starts waiting for the game window (the little Steam loading animation comes next).
    const regTask = sc && sc.Apps && sc.Apps.RegisterForGameActionTaskChange;
    if (regTask) {
      taskHandle = regTask.call(sc.Apps, (_id: any, gameId: any, _action: any, task: any) => {
        try {
          if (!pending) return;
          const key = normId(gameId);
          if (key && key === pending.key && (task === "WaitingGameWindow" || task === "Completed")) firePending();
        } catch (e) { /* ignore */ }
      });
    }
  } catch (e) { /* not available */ }
}
function unhookLifetime(): void {
  window.removeEventListener("launch-manager:held", onHeldLaunch);
  try { if (lifeHandle && typeof lifeHandle.unregister === "function") lifeHandle.unregister(); } catch (e) { /* ignore */ }
  try { if (actionHandle && typeof actionHandle.unregister === "function") actionHandle.unregister(); } catch (e) { /* ignore */ }
  try { if (taskHandle && typeof taskHandle.unregister === "function") taskHandle.unregister(); } catch (e) { /* ignore */ }
  try { if (endHandle && typeof endHandle.unregister === "function") endHandle.unregister(); } catch (e) { /* ignore */ }
  endHandle = null;
  if (pending) { clearTimeout(pending.timer); pending = null; }
  clearTimeout(ejectTimer); ejectTimer = null;
  try { if (batteryHandle && typeof batteryHandle.unregister === "function") batteryHandle.unregister(); } catch (e) { /* ignore */ }
  batteryHandle = null;
  lifeHandle = null; actionHandle = null; taskHandle = null;
}

// ---------- self-check and saved reports ----------

const TAG: Record<string, string> = { ok: "OK", fail: "FAIL", warn: "WARN", skip: "--" };

async function runSelfCheck(): Promise<{ lines: string[]; failed: boolean }> {
  const out: string[] = [];
  let failed = false;
  const add = (st: string, label: string, detail: string) => {
    out.push(`[${TAG[st]}] ${label}${detail ? " - " + detail : ""}`);
    if (st === "fail") failed = true;
  };
  if (current.safeMode) { add("warn", "Safe mode", "the plugin is switched off on purpose"); return { lines: out, failed: false }; }
  const pong = await be(() => cPing(), 2500);
  add(pong ? "ok" : "warn", "Background part", pong ? "answering (reports and fallback available)" : "not answering; the 3D effect still works, reports and fallback do not");
  add(fileReady ? "ok" : "fail", "Settings file", fileReady ? "read; changes are saved to it" : "could not be read; changes are not being saved");
  const ix = buildIndex(true);
  let sc = 0; ix.byKey.forEach((e) => { if (e.shortcut) sc++; });
  add(ix.byKey.size > 0 ? "ok" : "fail", "Game list read", `${ix.byKey.size} games, ${sc} non-Steam`);
  const cl = collections(true).list;
  add(cl.length > 0 ? "ok" : "warn", "Collections read", `${cl.length} collections`);
  let lines: CheckLine[] = [];
  if (usingFallback()) {
    add("ok", "Library reached through", `fallback injection (${fb.targets} window)`);
    const r = await fallbackCall("selfCheck", "");
    lines = r && r.ok && r.values && r.values[0] ? r.values[0] : [];
    if (!lines.length) add("fail", "Fallback answers", "no reply from the injected part");
  } else if (engine) {
    lines = engine.selfCheck();
  } else if (current.fallback === "always") {
    add("warn", "Fallback", fb.active ? "active" : `not running${fb.error ? " (" + fb.error + ")" : ""}`);
  }
  lines.forEach((l) => add(l.status, l.label, l.detail));
  if (current.fallback !== "off" && !fb.active && fb.error) add("warn", "Fallback injection", `could not start: ${fb.error}`);
  add(lifeStats.api ? "ok" : "fail", "Launch notifications", lifeStats.api ? "Steam's launch notification is available" : "not available; the insert animation and automatic wear refresh cannot work");
  add(lifeStats.events > 0 ? "ok" : "skip", "Launch notification received", lifeStats.events > 0 ? `${lifeStats.events} event(s) since the plugin started` : "none yet; start a game to test it");
  add(lifeStats.actions > 0 ? "ok" : "skip", "Play button seen", lifeStats.actions > 0 ? `${lifeStats.actions} launch action(s) since the plugin started` : "none yet; press Play on a game to test the insert animation");
  return { lines: out, failed };
}

async function saveReport(reason: string): Promise<string | null> {
  try {
    const chk = await runSelfCheck();
    let snap = "";
    if (usingFallback()) {
      const r = await fallbackCall("snapshot", "");
      snap = r && r.ok && r.values && r.values[0] ? String(r.values[0]) : "(no snapshot from the fallback)";
    } else if (engine) snap = engine.snapshot();
    const text = [
      `3D Game Cases report`, `reason: ${reason}`, `plugin version: ${VERSION}`, "",
      "SELF-CHECK", ...chk.lines, "", "SETTINGS", JSON.stringify(current), "", "WHAT THE PLUGIN SEES", snap,
    ].join("\n");
    const r = await be(() => cSaveReport(text), 8000);
    if (r && r.ok) { lastReport = r.path; notify(); return r.path; }
  } catch (e) { /* ignore */ }
  return null;
}

// slow, cheap watchdog: too many internal errors -> safe mode; many unmatched covers -> save a report once
function guardTick() {
  if (!engine || current.safeMode) return;
  if (engine.errors - errBase > 20) { enterSafe("The plugin hit too many internal errors and switched itself off."); return; }
  if (!autoSaved) {
    const t = engine.coverTotals();
    if (t.covers >= 8 && t.unmatched / t.covers > 0.25) { autoSaved = true; void saveReport("Many covers could not be matched to games"); }
  }
}

const CSS = `
/* Groups of buttons are built by NavGrid: a column of rows, each row a Focusable that flows left/right, so the d-pad moves sideways inside a row and up/down between rows. */
.c3d-seg, .c3d-seg3, .c3d-tabs3, .c3d-grid { display: flex !important; flex-direction: column; width: 100%; box-sizing: border-box; }
.c3d-seg, .c3d-seg3 { gap: 6px !important; }
.c3d-tabs3, .c3d-grid { gap: 8px !important; }
.c3d-nr { display: grid !important; grid-template-columns: repeat(var(--c3d-cols, 3), minmax(0, 1fr)); gap: 6px; width: 100%; box-sizing: border-box; }
.c3d-tabs3 .c3d-nr, .c3d-grid .c3d-nr { gap: 8px; }
.c3d-seg .c3d-nr > * { margin: 0 !important; min-width: 0 !important; width: 100% !important; height: 36px !important;
  min-height: 36px !important; padding: 0 4px !important; font-size: 12.5px !important; line-height: 1 !important;
  display: flex !important; align-items: center !important; justify-content: center !important; box-sizing: border-box !important; }
.c3d-seg .on { background: #1a9fff !important; color: #fff !important; font-weight: bold; }
.c3d-note { font-size: 12px; line-height: 1.4; opacity: .8; padding: 6px 0; white-space: pre-wrap; }
/* The page stops above Steam's footer (the button hints), so the last row can be scrolled all the way into view with the d-pad;
   scroll-padding keeps a focused row clear of both edges. */
.c3d-page { margin-top: 40px; height: calc(100% - 40px - 84px); overflow-y: auto; padding: 0 28px 48px 28px; box-sizing: border-box; scroll-padding: 56px 0 72px 0; }
.c3d-label { font-size: 14px; padding: 6px 0 2px 0; }
.c3d-sep { margin: 14px 0 6px 0; padding-top: 8px; border-top: 1px solid rgba(255,255,255,.22); font-size: 14px; opacity: .9; }
/* a divider line of our own, with room above it (the default wear buttons) and below it */
.c3d-rule { height: 0; margin: 16px 0 4px 0; border-top: 1px solid rgba(255,255,255,.22); }
/* the line above the wear choices: as much room under it as there is above the line below them */
.c3d-rule-roomy { margin-bottom: 16px; }
/* the block that tells the settings below it are overrides: set apart from the preset lists above and from the first override below */
.c3d-overrides { margin: 30px 0 14px 0; padding: 14px 0 12px 0; border-top: 2px solid rgba(255,255,255,.28); border-bottom: 2px solid rgba(255,255,255,.28); }
.c3d-overrides h2 { margin-top: 0 !important; }
.c3d-overrides .c3d-hint { margin-bottom: 0; }
.c3d-page h2 { margin: 10px 0 6px 0; font-size: 20px; }
/* with Steam's own tabs (left and right bumpers switch tabs): the tab bar, then the scrolling content */
.c3d-tabswrap { margin-top: 40px; height: calc(100% - 40px - 84px); box-sizing: border-box; }
.c3d-tabbody { padding: 12px 28px 48px 28px; box-sizing: border-box; scroll-padding: 56px 0 72px 0; }
.c3d-tabbody h2 { margin: 10px 0 6px 0; font-size: 20px; }
/* the still preview of the case and of the disc or cartridge: it stays in view while you scroll the settings below it */
.c3d-preview { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 10px; margin: 6px 0 10px 0; padding: 6px 12px; border-radius: 8px;
  background: rgba(14,20,27,.96); box-shadow: 0 2px 10px rgba(0,0,0,.45); white-space: pre-wrap; }
.c3d-tabs { display: grid !important; grid-template-columns: 1fr 1fr; gap: 8px !important; margin: 8px 0 12px 0; }
.c3d-tabs > * { margin: 0 !important; height: 40px !important; min-height: 40px !important; }
.c3d-tabs .on { background: #1a9fff !important; color: #fff !important; font-weight: bold; }
.c3d-row { position: relative !important; display: flex !important; align-items: center; gap: 12px; width: 100% !important; height: 46px !important;
  min-height: 46px !important; margin: 0 0 6px 0 !important; padding: 0 12px !important; box-sizing: border-box !important; text-align: left; justify-content: flex-start !important; }
/* The title sits in the exact middle of the row, whatever the status on the right says; the swatch stays on the left and the status on the right. */
.c3d-row .nm { position: absolute; left: 50%; top: 0; transform: translateX(-50%); height: 46px; line-height: 46px; max-width: 34%; box-sizing: border-box;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; font-size: 15px; }
.c3d-row .st { margin-left: auto; max-width: 32%; font-size: 13px; line-height: 1.2; opacity: .9; text-align: right; white-space: normal; overflow: hidden;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.c3d-sw { width: 14px; height: 26px; border-radius: 2px; flex: none; box-shadow: inset 0 0 0 1px rgba(255,255,255,.3); }
.c3d-tabs3 { margin: 8px 0 12px 0; }
.c3d-tabs3 .c3d-nr > * { margin: 0 !important; height: 40px !important; min-height: 40px !important; }
.c3d-tabs3 .on { background: #1a9fff !important; color: #fff !important; font-weight: bold; }
.c3d-grid { margin-bottom: 14px; }
.c3d-grid .c3d-nr > * { margin: 0 !important; height: 46px !important; min-height: 46px !important; display: flex !important; align-items: center !important;
  justify-content: flex-start !important; gap: 10px; padding: 0 10px !important; font-size: 13px !important; box-sizing: border-box !important; min-width: 0 !important; }
.c3d-grid .on { outline: 2px solid #1a9fff; }
.c3d-grid .c3d-off { opacity: .4; }
.c3d-top4 .c3d-nr > * { justify-content: center !important; padding: 0 4px !important; font-size: 12.5px !important; line-height: 1.15 !important; text-align: center; }
.c3d-banner { font-size: 17px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; padding: 10px 0 6px 0; border-bottom: 3px solid #1a9fff; }
.c3d-sub { font-size: 13px; font-weight: 700; text-transform: uppercase; opacity: .75; padding-top: 8px; }
.c3d-card { border: 1px solid rgba(255,255,255,.15); border-radius: 6px; padding: 8px 12px; margin-bottom: 12px; }
.c3d-seg3 .c3d-nr > * { margin: 0 !important; min-width: 0 !important; width: 100% !important; height: 36px !important; min-height: 36px !important; padding: 0 4px !important; font-size: 12px !important; line-height: 1.1 !important; display: flex !important; align-items: center !important; justify-content: center !important; box-sizing: border-box !important; }
.c3d-seg3 .on { background: #1a9fff !important; color: #fff !important; font-weight: bold; }
.c3d-chk { width: 18px; height: 18px; border: 2px solid rgba(255,255,255,.6); border-radius: 3px; flex: none; box-sizing: border-box; }
.c3d-chk.on { background: #1a9fff; border-color: #1a9fff; }
.c3d-hint { font-size: 13px; opacity: .75; margin: 4px 0 10px 0; line-height: 1.4; }
/* a setting that can be folded away: a row with the name, what it is set to (and its color) and a triangle; the settings sit under it while it is open */
.c3d-coll { margin: 8px 0 6px 0; }
.c3d-colhead { position: relative !important; display: flex !important; align-items: center !important; justify-content: flex-start !important; gap: 10px; width: 100% !important; height: 44px !important;
  min-height: 44px !important; margin: 0 !important; padding: 0 12px !important; box-sizing: border-box !important; text-align: left; font-size: 15px !important; }
/* The name sits in the exact middle of the row, whatever the setting on the right says; the triangle stays on the left and the setting (with its color) on the right. */
.c3d-colhead .ttl { position: absolute; left: 50%; top: 0; transform: translateX(-50%); height: 44px; line-height: 44px; max-width: 44%; box-sizing: border-box; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; text-align: center; font-weight: bold; }
.c3d-colhead .rt { margin-left: auto; display: flex; align-items: center; gap: 8px; max-width: 28%; min-width: 0; }
.c3d-colhead .sum { min-width: 0; font-size: 13px; opacity: .85; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.c3d-colhead .chev { width: 0; height: 0; border-style: solid; border-width: 5px 0 5px 8px; border-color: transparent transparent transparent currentColor; flex: none; }
.c3d-colhead.open .chev { transform: rotate(90deg); }
.c3d-colhead .sw2 { width: 16px; height: 16px; border-radius: 3px; flex: none; box-shadow: inset 0 0 0 1px rgba(255,255,255,.4); }
.c3d-colbody { margin: 4px 0 10px 6px; padding: 2px 0 0 12px; border-left: 2px solid rgba(255,255,255,.18); }
.c3d-colbody > div > h2:first-child { display: none; }
`;

const GRID_COLS: Record<string, number> = { "c3d-seg": 4, "c3d-seg3": 3, "c3d-tabs3": 3, "c3d-grid": 3 };
function flatKids(x: any, out: any[]): any[] {
  if (Array.isArray(x)) x.forEach((y) => flatKids(y, out));
  else if (x !== null && x !== undefined && x !== false && x !== true) out.push(x);
  return out;
}

// A group of buttons the controller can move through in every direction. Steam's d-pad only moves along the direction
// its container "flows" (down, by default), so a plain grid of buttons made "right" do nothing. Each row here is its own
// Focusable that flows left and right; the rows follow each other, so up and down move between rows.
function NavGrid(props: { cls: "c3d-seg" | "c3d-seg3" | "c3d-tabs3" | "c3d-grid"; cols?: number; style?: any; children?: any }) {
  const cols = props.cols || GRID_COLS[props.cls];
  const items = flatKids(props.children, []);
  const rows: any[][] = [];
  for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols));
  return (
    <div className={props.cls} style={props.style}>
      {rows.map((row, r) => (
        <Focusable key={r} className="c3d-nr" noFocusRing={true} flow-children="row" style={{ "--c3d-cols": cols } as any}>
          {row.map((it, i) => <Fragment key={it && typeof it === "object" && it.key !== null && it.key !== undefined ? it.key : i}>{it}</Fragment>)}
        </Focusable>
      ))}
    </div>
  );
}

function Swatch(props: { s: Settings; id: StyleId; def?: boolean /* what follows the Default Preset, its settings included */ }) {
  const look = props.def ? lookForIds(props.s, null, []) : null;
  const p = look ? look.pal : paletteFor(props.s, props.id);
  const t = TEMPLATES[look ? look.style : resolvePreset(props.s, props.id).base];
  if (t) return <div className="c3d-sw" style={{ background: `url(${JSON.stringify(t.url)}) center / cover no-repeat, ${p.b}`, border: "1px solid rgba(255,255,255,.25)" }} />;
  return <div className="c3d-sw" style={{ background: `linear-gradient(90deg, ${p.a}, ${p.b})`, border: "1px solid rgba(255,255,255,.25)" }} />;
}

function useSettings(): Settings {
  const [, setN] = useState(0);
  useEffect(() => {
    const f = () => setN((n: number) => n + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  return current;
}

type Target = { kind: "game" | "coll" | "default" | "bulk" | "preset"; id: string; name: string; ids?: string[] };

const hslCss = (c: HslColor) => `hsl(${c.h}, ${c.s}%, ${c.l}%)`;

// presets and sliders for one color (the disc or cartridge, the band, the frame); no value = automatic.
// With no color set, the sliders start on the color that is in use now (props.fallback), so a small change starts from what you see.
function ColorSection(props: { title: string; hint?: string; value: HslColor | undefined; autoLabel?: string; noAuto?: boolean; fallback: HslColor; extra?: { label: string; on: boolean; onClick: () => void }; coll?: boolean; onChange: (c: HslColor | null) => void }) {
  const v = props.value;
  const base = v || props.fallback;
  const body = (
    <div>
      <h2>{props.title}</h2>
      {props.hint && <div className="c3d-hint">{props.hint}</div>}
      <NavGrid cls="c3d-grid">
        {!props.noAuto && <DialogButton className={!v && !(props.extra && props.extra.on) ? "on" : ""} onClick={() => props.onChange(null)}>{props.autoLabel || "Automatic"}</DialogButton>}
        {props.extra && <DialogButton className={props.extra.on ? "on" : ""} onClick={props.extra.onClick}>{props.extra.label}</DialogButton>}
        {COLOR_PRESETS.map((p) => (
          <DialogButton key={p.name} className={v && v.h === p.c.h && v.s === p.c.s && v.l === p.c.l ? "on" : ""} onClick={() => props.onChange(p.c)}>
            <span style={{ display: "inline-block", width: 14, height: 14, borderRadius: 3, marginRight: 6, background: hslCss(p.c), border: "1px solid rgba(255,255,255,.4)" }} />
            <span className="nm">{p.name}</span>
          </DialogButton>
        ))}
      </NavGrid>
      <div className="c3d-card">
        <div style={{ height: 14, borderRadius: 4, background: hslCss(base), border: "1px solid rgba(255,255,255,.3)", marginBottom: 6, opacity: v ? 1 : 0.55 }} />
        <SliderField label="Hue" value={base.h} min={0} max={360} step={1} showValue onChange={(x: number) => props.onChange({ ...base, h: x })} />
        <SliderField label="Saturation" value={base.s} min={0} max={100} step={1} showValue onChange={(x: number) => props.onChange({ ...base, s: x })} />
        <SliderField label="Lightness" value={base.l} min={4} max={94} step={1} showValue onChange={(x: number) => props.onChange({ ...base, l: x })} />
      </div>
    </div>
  );
  if (!props.coll) return body;
  const hit = !v ? null : COLOR_PRESETS.filter((p) => p.c.h === v.h && p.c.s === v.s && p.c.l === v.l)[0];
  const sum = v ? (hit ? hit.name : "Custom") : props.extra && props.extra.on ? props.extra.label : props.autoLabel || "Automatic";
  return <Coll title={props.title} summary={sum} swatch={hslCss(base)}>{body}</Coll>;
}

// ---------- still previews (the case, and the disc or cartridge), so they can be looked at without moving ----------

const PREVIEW_ART = "linear-gradient(160deg,#f08a3c,#7a2fd0)";
// a stand-in cover and logo for the previews of the print (the real ones are the game's own)
const svgUrl = (svg: string) => "data:image/svg+xml;utf8," + encodeURIComponent(svg);
const PREVIEW_COVER_URL = svgUrl('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300" viewBox="0 0 200 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f08a3c"/><stop offset="1" stop-color="#7a2fd0"/></linearGradient></defs><rect width="200" height="300" fill="url(#g)"/></svg>');
const PREVIEW_LOGO_URL = svgUrl('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="90" viewBox="0 0 240 90"><text x="120" y="62" font-family="Arial Black,Arial,sans-serif" font-size="46" font-weight="900" fill="#ffffff" stroke="#000000" stroke-opacity=".55" stroke-width="3" paint-order="stroke" text-anchor="middle">LOGO</text></svg>');
// what is printed on the disc or cartridge; Logo first
const PRINT_OPTIONS: [InsertArt, string][] = [["logo", "Logo"], ["cover", "Cover (Fill)"], ["fit", "Cover (Fit)"], ["none", "None"]];
const PRINT_LABELS: Record<string, string> = { logo: "Logo", cover: "Cover (Fill)", fit: "Cover (Fit)", none: "None" };

// the 3D case, drawn the way the library draws it: front with band and frame, spine, top, bottom, thickness and wear
function BoxPreview(props: { s: Settings; look: Look; art?: string }) {
  const { s, look } = props;
  const artBg = props.art ? `url(${JSON.stringify(props.art)}) center / cover no-repeat` : PREVIEW_ART;
  const pal = look.pal;
  const W = 84, H = 126;
  const d = Math.max(3, Math.min(64, Math.round(W * 0.0075 * s.depth * look.dfac * look.thick)));
  const r = look.shape.radius * 0.6;
  const tpl = TEMPLATES[look.style];
  const frameOn = look.frame && !tpl;
  const abs = (x: any) => ({ position: "absolute" as const, boxSizing: "border-box" as const, ...x });
  return (
    <div style={{ width: W + 48, height: H + 24, perspective: 650, perspectiveOrigin: "50% 40%", display: "flex", alignItems: "center", justifyContent: "center", flex: "none" }}>
      <div style={{ position: "relative", width: W, height: H, transformStyle: "preserve-3d", transform: `rotateY(32deg) rotateX(-6deg) translateZ(${-Math.round(d / 2)}px)` }}>
        <div style={abs({ top: r, bottom: r, left: 0, width: d, transformOrigin: "left center", transform: "rotateY(90deg)", background: `linear-gradient(90deg, ${pal.spineA || pal.a}, ${pal.spineB || pal.b})` })} />
        <div style={abs({ top: r, bottom: r, right: 0, width: d, transformOrigin: "right center", transform: "rotateY(-90deg)", background: `linear-gradient(270deg, ${pal.b}, ${pal.a})` })} />
        <div style={abs({ top: 0, left: r, right: r, height: d, transformOrigin: "center top", transform: "rotateX(-90deg)", background: `linear-gradient(0deg, ${pal.b}, ${pal.a})` })} />
        <div style={abs({ bottom: 0, left: r, right: r, height: d, transformOrigin: "center bottom", transform: "rotateX(90deg)", background: `linear-gradient(180deg, ${pal.b}, #000)` })} />
        {r > 0 && [[r, r, 180], [W - r, r, 270], [W - r, H - r, 0], [r, H - r, 90]].map(([x, y, from], c) => [0, 1, 2].map((i) => {
          const at = ((from + 30 * i + 15) * Math.PI) / 180, len = 2 * r * Math.sin(Math.PI / 12), reach = r * Math.cos(Math.PI / 12);
          const left = c === 0 || c === 3;
          return <div key={`${c}-${i}`} style={abs({ left: x + reach * Math.cos(at) - len / 2, top: y + reach * Math.sin(at), width: len + 0.3, height: d, transformOrigin: "50% 0", transform: `rotateZ(${at + Math.PI / 2}rad) rotateX(-90deg)`,
            background: `linear-gradient(180deg, ${(left && pal.spineA) || pal.a}, ${(left && pal.spineB) || pal.b})` })} />;
        }))}
        <div style={abs({ inset: 0, borderRadius: r, overflow: "hidden", transform: "translateZ(1px)", background: tpl ? `url(${JSON.stringify(tpl.url)}) center / cover no-repeat, ${pal.b}` : frameOn ? (pal.frame || pal.band) : "#1b1e24", boxShadow: `inset 0 0 0 1px ${pal.line}` })}>
          {!tpl && <div style={abs({ left: frameOn ? "2.6%" : 0, right: frameOn ? "2.6%" : 0, top: frameOn ? (look.band ? "7.8%" : "2.6%") : 0, bottom: frameOn && !look.band ? "2.6%" : 0, background: artBg })} />}
          {!tpl && look.band && <div style={abs({ left: frameOn ? "2.6%" : 0, right: frameOn ? "2.6%" : 0, top: frameOn ? "2.6%" : 0, height: "5.2%", background: pal.band, borderBottom: "1px solid rgba(0,0,0,.35)" })} />}
          <div style={abs({ inset: 0, background: wearCss(look.wear) })} />
          <div style={abs({ inset: 0, background: "linear-gradient(112deg, rgba(255,255,255,.30), rgba(255,255,255,0) 32%)" })} />
        </div>
      </div>
    </div>
  );
}

// the disc or cartridge that goes into the slot, drawn by the same code as the insert animation
// the inside of the case, open and empty (the same case as in the insert animation, without the disc or cartridge: that is the picture beside it)
function InteriorPreview(props: { look: Look; art?: string }) {
  const { look } = props;
  const art = props.art ? `url(${JSON.stringify(props.art)})` : undefined;
  const cw = 78, w = Math.round(cw * 2.05) + Math.round(cw * 0.1), h = Math.round(cw * 1.5) + 2 * Math.round(cw * 0.1);
  return (
    <div style={{ position: "relative", left: -12, width: w, height: h, flex: "none" }} /* nudged left, so the gaps to the pictures on both sides come out even */
      ref={(el: any) => {
        if (!el) return;
        try {
          while (el.firstChild) el.removeChild(el.firstChild);
          el.appendChild(buildInteriorPreview(el.ownerDocument, look, cw, art));
        } catch (e) { /* a preview is never worth an error */ }
      }} />
  );
}

function MediaPreview(props: { s: Settings; look: Look; game?: { art: string; logo: string } }) {
  const { look, game } = props;
  // a game's own art when it has loaded; otherwise a stand-in. A game with no logo gets its whole cover, as in the animation.
  const artUrl = game && game.art ? game.art : PREVIEW_COVER_URL;
  const artCss = game && game.art ? `url(${JSON.stringify(game.art)})` : PREVIEW_ART;
  const logoUrl = game ? game.logo : PREVIEW_LOGO_URL;
  const mode: InsertArt = look.art === "logo" && !logoUrl ? "fit" : look.art;
  const g = mediaGeom(look.shapeId);
  const base = 150;
  const w = Math.round(base * g.wf), h = Math.round(w * g.ratio);
  return (
    <div style={{ width: base * 0.76 + 8, height: Math.max(h, 40) + 8, display: "flex", alignItems: "center", justifyContent: "center", flex: "none" }}>
      <div style={{ position: "relative", width: w, height: h, flex: "none" }}
        ref={(el: any) => {
          if (!el) return;
          try {
            while (el.firstChild) el.removeChild(el.firstChild);
            el.appendChild(buildMedia(el.ownerDocument, { shapeId: look.shapeId, pal: look.pal, media: look.media, window: look.window, artCss, artUrl, logo: logoUrl, artMode: mode, logoPos: look.logoPos, artY: look.artY, logoAdj: look.logoAdj, artX: look.artX, artZoom: look.artZoom }).el);
          } catch (e) { /* a preview is never worth an error */ }
        }} />
    </div>
  );
}

// a game's own cover and logo, the way Steam has them (custom art first); "" until found. They are looked up and loaded the same way the insert animation does it: art and logo are stills (first frame) for the disc or cartridge,
// live is the cover as it is (moving if animated) for the front of the case.
function useGameImages(key: string | null): { art: string; live: string; logo: string } {
  const [res, setRes] = useState({ art: "", live: "", logo: "", key: "" });
  useEffect(() => {
    if (!key) return;
    let dead = false;
    const art: string[] = [], logo: string[] = [];
    const add = (l: string[], u: any) => { if (typeof u === "string" && u && l.indexOf(u) < 0) l.push(u); };
    try { (provider.artUrls ? provider.artUrls(key) : []).forEach((u) => add(art, u)); } catch (e) { /* ignore */ }
    if (/^\d+$/.test(key)) {
      ["png", "jpg", "webp"].forEach((x) => { add(art, `/customimages/${key}p.${x}`); add(logo, `/customimages/${key}_logo.${x}`); });
      add(art, `/assets/${key}/library_600x900.jpg`); add(art, `/assets/${key}/library_600x900_2x.jpg`);
      add(logo, `/assets/${key}/logo.png`); add(logo, `/assets/${key}/logo_2x.png`);
    }
    // loaded the way the insert animation does it: an animated cover or logo comes back as a still of its first frame, so nothing moves here
    loadBest(window, art, (w, h) => w > 10 && h > w, 5000, (u, from) => { if (!dead) setRes((r) => ({ ...(r.key === key ? r : { logo: "" }), key, art: u, live: from || "" })); });
    loadBest(window, logo, (w, h) => w > 10 && h > 5, 5000, (u) => { if (!dead) setRes((r) => ({ ...(r.key === key ? r : { art: "", live: "" }), key, logo: u })); });
    return () => { dead = true; };
  }, [key]);
  return key && res.key === key ? { art: res.art, live: res.live, logo: res.logo } : { art: "", live: "", logo: "" };
}

// every word starts with a capital letter, except "and" (words already in capitals, like NES, stay as they are)
const titleCase = (s: string) => s.replace(/(^|[\s(\/-])([a-z])([a-z]*)/g, (m, pre, c, rest) => (c + rest === "and" ? m : pre + c.toUpperCase() + rest));

function LookPreview(props: { s: Settings; look: Look; note?: string; game?: { art: string; live: string; logo: string }; ov?: ItemOv }) {
  const { s, look, ov } = props;
  const size = thicknessName(look.dfac) + (Math.abs(look.thick - 1) > 0.004 ? ` (${Math.round(look.thick * 100)}%)` : ""); // a percentage only when adjusted by hand: the change from that size
  // what this game or collection sets for itself, worded like the rows of the Games and Collections lists
  const own = [...(ov && ov.preset ? ["Preset: " + styleLabel(s, ov.preset)] : []), ...ovBits(ov).map((t) => (ov && ov.shape && t === SHAPE_LABELS[ov.shape] ? "Case: " + t : t))].map(titleCase);
  const long = own.length > 7; // two smaller columns, so the preview (which stays on screen) doesn't cover the settings below it
  return (
    <div className="c3d-preview">
      <BoxPreview s={s} look={look} art={props.game && props.game.live} />
      <InteriorPreview look={look} art={props.game && props.game.live} />
      <MediaPreview s={s} look={look} game={props.game} />
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flex: 1, minWidth: 0 }}>
        <div className="c3d-hint" style={{ margin: 0, flex: 1, minWidth: 0 }}>
          <b>{titleCase(styleLabel(s, look.chosen))}</b>{"\n"}
          {titleCase(`${SHAPE_LABELS[look.shapeId]} case and ${mediaGeom(look.shapeId).card ? "cartridge" : "disc"}`)}{"\n"}
          {titleCase(`Thickness: ${size}`)}{"\n"}
          {titleCase(`${look.band ? "band" : "no band"}, ${look.frame ? "frame" : "no frame"}, ${WEAR_LABELS[look.wear]}`)}{"\n"}
          {titleCase(`print: ${PRINT_LABELS[look.art]}`)}
          {props.note ? "\n" + titleCase(props.note) : ""}
        </div>
        {own.length > 0 && (
          <div className="c3d-hint" style={{ margin: 0, flex: long ? 1.7 : 1, minWidth: 0 }}>
            <b>Overrides</b>
            <div style={long ? { columnCount: 2, columnGap: 8, fontSize: 11, lineHeight: 1.25 } : undefined}>
              {own.map((t) => <div key={t} style={{ breakInside: "avoid" }}>{t}</div>)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- one collection's or one game's settings ----------

type OvPatch = { [K in keyof ItemOv]?: ItemOv[K] | null };

function applyPatch(o: ItemOv | undefined, patch: OvPatch): ItemOv | null {
  const n: any = { ...(o || {}) };
  Object.keys(patch).forEach((k) => { const v = (patch as any)[k]; if (v === null || v === undefined) delete n[k]; else n[k] = v; });
  return Object.keys(n).length ? n : null;
}

// the same change for a collection, a game, all selected games, the Default Preset or a custom preset
function patchSettings(s: Settings, target: Target, patch: OvPatch): Settings {
  if (target.kind === "default") return { ...s, defOv: applyPatch(s.defOv, patch) || {} };
  if (target.kind === "preset") {
    return { ...s, customs: s.customs.map((c) => (c.id === target.id ? { ...c, ov: applyPatch(c.ov, patch) || {} } : c)) };
  }
  if (target.kind === "coll") {
    const collOv = { ...s.collOv };
    const r = applyPatch(collOv[target.id], patch);
    if (r) collOv[target.id] = r; else delete collOv[target.id];
    return { ...s, collOv };
  }
  const gameOv = { ...s.gameOv };
  const ids = target.kind === "bulk" ? (target.ids || []) : [target.id];
  ids.forEach((g) => { const r = applyPatch(gameOv[g], patch); if (r) gameOv[g] = r; else delete gameOv[g]; });
  return { ...s, gameOv };
}

const clearOv = (preset: StyleId | null): OvPatch => {
  const all: OvPatch = {};
  OV_KEYS.forEach((k) => { (all as any)[k] = null; });
  all.preset = preset;
  return all;
};

// Choosing a preset, Automatic, or the one already set starts over: every other setting goes back to Automatic. (null = Automatic / Reset)
function pickPreset(s: Settings, target: Target, id: StyleId | null): Settings {
  if (target.kind === "default") return { ...s, color: id || DEFAULTS.color, defOv: {} };
  if (target.kind !== "preset") return patchSettings(s, target, clearOv(id));
  // a custom preset starts from a built-in preset or a template; choosing another custom preset copies what that one has
  const from = id && id.indexOf("custom:") === 0 ? s.customs.filter((c) => "custom:" + c.id === id)[0] : undefined;
  const base = from ? from.base : id || undefined;
  return { ...s, customs: s.customs.map((c) => (c.id === target.id ? { id: c.id, name: c.name, base, ov: from ? { ...from.ov } : {} } : c)) };
}

// the game whose settings and art stand for the target: the game itself, or the first of several selected games
const leadGame = (t: Target): string | null => (t.kind === "game" ? t.id : t.kind === "bulk" ? (t.ids || [])[0] || null : null);

// what the controls show. With several games selected they must show (and keep) the first one's values, like the preview: a slider that
// reads nothing back works from the drawn color instead, which is a little darker than the one set, so each step pushed Lightness down.
function ovOfTarget(s: Settings, t: Target): ItemOv | undefined {
  if (t.kind === "default") return s.defOv;
  if (t.kind === "preset") {
    const c = s.customs.filter((x) => x.id === t.id)[0];
    return c && { ...c.ov, preset: c.base };
  }
  if (t.kind === "coll") return s.collOv[t.id];
  const id = leadGame(t);
  return id ? s.gameOv[id] : undefined;
}

const INTERIOR_BLACK: HslColor = { h: 222, s: 13, l: 10 }; // the tray's black (#15171c) in the insert animation
function lookOfTarget(s: Settings, t: Target): Look {
  const one = (id: string | null) => lookForIds(s, id, id ? provider.collectionsOf(id) : []);
  if (t.kind === "coll") return lookForIds(s, null, [t.id]);
  // a custom preset is drawn the way a game that has picked it, and nothing else, would be
  if (t.kind === "preset") return lookForIds({ ...s, gameOv: { "preset-editor": { preset: "custom:" + t.id } }, collOv: {} }, "preset-editor", []);
  return one(leadGame(t));
}

// what a collection's, game's or preset's settings say, short, for the lists
function ovBits(o: ItemOv | undefined): string[] {
  if (!o) return [];
  const a: string[] = [];
  // in the order of the settings in the configurator
  if (o.shape) a.push(SHAPE_LABELS[o.shape]);
  if (o.caseColor) a.push("own case color");
  if (o.media) a.push("own disc/cartridge color");
  if (o.art) a.push("print: " + PRINT_LABELS[o.art].toLowerCase());
  if (o.logoPos) a.push("logo " + LOGO_POS_LABELS[o.logoPos].toLowerCase());
  if (o.logoX !== undefined || o.logoY !== undefined || o.logoSize !== undefined) a.push("logo adjusted");
  if (o.artY !== undefined || o.artX !== undefined) a.push("cover moved");
  if (o.artZoom !== undefined) a.push("cover zoomed");
  if (o.window) a.push("own art window color");
  else if (o.windowMode === "match") a.push("art window matches cartridge");
  if (o.spineColor) a.push("own spine color");
  if (o.frame === true) a.push("frame"); else if (o.frame === false) a.push("no frame");
  if (o.frameColor) a.push("own frame color");
  if (o.band === true) a.push("band"); else if (o.band === false) a.push("no band");
  if (o.bandColor) a.push("own band color");
  if (o.opacity) a.push(o.opacity + " case");
  if (o.corner !== undefined) a.push("own corner rounding");
  if (o.interiorColor) a.push("own interior color");
  if (o.interiorTexture) a.push(o.interiorTexture === "texture" ? "interior texture" : "no interior texture");
  if (o.thickMode) a.push(o.thickMode + " case");
  if (o.thick !== undefined) a.push(`${Math.round(o.thick * 100)}% thick`);
  if (o.wear) a.push(WEAR_LABELS[o.wear]);
  if (o.off === true) a.push("3D off"); else if (o.off === false) a.push("3D on");
  if (o.insert !== undefined) a.push(o.insert ? "insert on" : "insert off");
  if (o.eject !== undefined) a.push(o.eject ? "eject on" : "eject off");
  if (o.when) a.push(o.when === "before" ? "before game logo" : "after game logo");
  if (o.slot) a.push(o.slot === "handheld" ? "bottom slot" : "side slot");
  return a;
}

// A setting that can be folded away. It starts folded, whether it is on Automatic or has something of its own set (the row's summary
// shows which), except where startOpen says otherwise. Once opened it stays open while you change it.
function Coll(props: { title: string; summary: string; swatch?: string; startOpen?: boolean; children?: any }) {
  const [open, setOpen] = useState(!!props.startOpen);
  return (
    <div className="c3d-coll">
      <DialogButton className={"c3d-colhead" + (open ? " open" : "")} onClick={() => setOpen(!open)}>
        <span className="chev" />
        <span className="ttl">{props.title}</span>
        <span className="rt">
          {props.swatch && <span className="sw2" style={{ background: props.swatch }} />}
          <span className="sum">{props.summary}</span>
        </span>
      </DialogButton>
      {open && <div className="c3d-colbody">{props.children}</div>}
    </div>
  );
}

// Automatic, then two choices (true, false), for a setting a game or collection can decide for itself
function TriRow(props: { title: string; hint?: string; value: boolean | undefined; yes: string; no: string; onChange: (v: boolean | null) => void; noYes?: boolean; coll?: boolean }) {
  const v = props.value;
  const body = (
    <div>
      <h2>{props.title}</h2>
      {props.hint && <div className="c3d-hint">{props.hint}</div>}
      <NavGrid cls="c3d-grid">
        <DialogButton className={v === undefined ? "on" : ""} onClick={() => props.onChange(null)}>Automatic</DialogButton>
        {!props.noYes && <DialogButton className={v === true ? "on" : ""} onClick={() => props.onChange(true)}>{props.yes}</DialogButton>}
        <DialogButton className={v === false ? "on" : ""} onClick={() => props.onChange(false)}>{props.no}</DialogButton>
      </NavGrid>
    </div>
  );
  return props.coll ? <Coll title={props.title} summary={v === undefined ? "Automatic" : v ? props.yes : props.no}>{body}</Coll> : body;
}

// Automatic, then any number of choices, for a setting a game or collection can decide for itself
function ChoiceRow<V extends string>(props: { title: string; hint?: string; value: V | undefined; options: [V, string][]; onChange: (v: V | null) => void; coll?: boolean }) {
  const body = (
    <div>
      <h2>{props.title}</h2>
      {props.hint && <div className="c3d-hint">{props.hint}</div>}
      <NavGrid cls="c3d-grid">
        <DialogButton className={props.value === undefined ? "on" : ""} onClick={() => props.onChange(null)}>Automatic</DialogButton>
        {props.options.map(([v, label]) => <DialogButton key={v} className={props.value === v ? "on" : ""} onClick={() => props.onChange(v)}>{label}</DialogButton>)}
      </NavGrid>
    </div>
  );
  const cur = props.options.filter((o) => o[0] === props.value)[0];
  return props.coll ? <Coll title={props.title} summary={cur ? cur[1] : "Automatic"}>{body}</Coll> : body;
}


// how thick the box is. Two separate things: which thickness it starts from (standard, or the preset's own), and a percentage on top of that.
// Nothing selected in either = automatic / no adjustment (exactly one button is highlighted in the first row).
function ThicknessSection(props: { title: string; mode: "thin" | "standard" | "thick" | undefined; value: number | undefined; onMode: (m: "thin" | "standard" | "thick" | null) => void; onChange: (v: number | null) => void; coll?: boolean }) {
  const v = props.value;
  const MODE_NAMES = { standard: "Standard", thin: "Thin", thick: "Thick" };
  const body = (
    <div>
      <h2>{props.title}</h2>
      <NavGrid cls="c3d-grid" cols={4}>
        <DialogButton className={!props.mode ? "on" : ""} onClick={() => props.onMode(null)}>Automatic</DialogButton>
        <DialogButton className={props.mode === "thin" ? "on" : ""} onClick={() => props.onMode("thin")}>Thin</DialogButton>
        <DialogButton className={props.mode === "standard" ? "on" : ""} onClick={() => props.onMode("standard")}>Standard</DialogButton>
        <DialogButton className={props.mode === "thick" ? "on" : ""} onClick={() => props.onMode("thick")}>Thick</DialogButton>
        {v !== undefined && <DialogButton onClick={() => props.onChange(null)}>Remove the adjustment</DialogButton>}
      </NavGrid>
      <div className="c3d-card">
        <SliderField label="Adjust Thickness" value={Math.round((v === undefined ? 1 : v) * 100)} min={Math.round(THICK_MIN * 100)} max={Math.round(THICK_MAX * 100)} step={1} showValue valueSuffix="%"
          onChange={(x: number) => props.onChange(x / 100)} />
      </div>
    </div>
  );
  const sum = [props.mode ? MODE_NAMES[props.mode] : "", v !== undefined ? `${Math.round(v * 100)}%` : ""].filter(Boolean).join(", ") || "Automatic";
  return props.coll ? <Coll title={props.title} summary={sum}>{body}</Coll> : body;
}

function PresetButton(props: { s: Settings; id: StyleId; on: boolean; first?: boolean; onClick: () => void }) {
  return (
    <DialogButton className={(props.first ? "c3d-first " : "") + (props.on ? "on" : "")} onClick={props.onClick}>
      <Swatch s={props.s} id={props.id} /><span className="nm">{styleLabel(props.s, props.id)}</span>
    </DialogButton>
  );
}

function Picker(props: { s: Settings; target: Target; top?: any; bottom?: any; onPick: (id: StyleId | null) => void; onPatch: (p: OvPatch) => void; onReset: () => void; onBack: () => void }) {
  const { s, target } = props;
  const isDefault = target.kind === "default";
  const ov: ItemOv = ovOfTarget(s, target) || {};
  const cur = isDefault ? s.color : ov.preset;
  const look = lookOfTarget(s, target);
  const own = target.kind === "preset" ? "custom:" + target.id : "";
  const custom = s.customs.map((c) => "custom:" + c.id).filter((id) => id !== own);
  // what Automatic in the preset list comes to
  const inherited = target.kind === "game" ? lookParts({ ...s, gameOv: { ...s.gameOv, [target.id]: { ...s.gameOv[target.id], preset: undefined } } }, target.id, provider.collectionsOf(target.id)).chosen : s.color;
  const autoLabel = styleLabel(s, own && inherited === own ? DEFAULT_PRESET : inherited);
  const tpls = templateIds();
  const patch = props.onPatch;
  const H = (base: string) => base; // the titles are plain: whether it is a game or a collection is clear from the page
  const gameImgs = useGameImages(leadGame(target));
  const bandFb = cssToHsl(look.pal.band) || { h: 0, s: 0, l: 50 };
  const frameFb = cssToHsl(look.pal.frame || look.pal.band) || { h: 0, s: 0, l: 50 };
  return (
    <div>
      <h2>Settings for: {target.name}</h2>
      <NavGrid cls="c3d-seg3" cols={2}>
        <DialogButton onClick={props.onBack}>Back</DialogButton>
        <DialogButton onClick={props.onReset}>Reset</DialogButton>
      </NavGrid>
      {props.top}
      <LookPreview s={s} look={look} ov={isDefault ? s.defOv : ovOfTarget(s, target)} game={leadGame(target) ? gameImgs : undefined} note={target.kind === "bulk" ? "(the first selected game)" : undefined} />
      <Coll title="Preset" summary={cur ? styleLabel(s, cur) : `Automatic (${autoLabel})`}>
      {!isDefault && (<div>
        <h2>Preset</h2>
        <NavGrid cls="c3d-grid">
          <DialogButton className={"c3d-first" + (!cur ? " on" : "")} onClick={() => props.onPick(null)}>Automatic</DialogButton>
        </NavGrid>
      </div>)}
      <h2>Disc Presets</h2>
      <NavGrid cls="c3d-grid">
        {DISC_PRESET_IDS.map((id) => <PresetButton key={id} s={s} id={id} on={cur === id} first={isDefault && cur === id} onClick={() => props.onPick(id)} />)}
      </NavGrid>
      <h2>Cartridge Presets</h2>
      <NavGrid cls="c3d-grid">
        {CART_PRESET_IDS.map((id) => <PresetButton key={id} s={s} id={id} on={cur === id} first={isDefault && cur === id} onClick={() => props.onPick(id)} />)}
      </NavGrid>
      {custom.length > 0 && (<div>
        <h2>Custom Presets</h2>
        <NavGrid cls="c3d-grid">{custom.map((id) => <PresetButton key={id} s={s} id={id} on={cur === id} first={isDefault && cur === id} onClick={() => props.onPick(id)} />)}</NavGrid>
      </div>)}
      {tpls.length > 0 && (<div>
        <h2>Templates</h2>
        <NavGrid cls="c3d-grid">{tpls.map((id) => <PresetButton key={id} s={s} id={id} on={cur === id} first={isDefault && cur === id} onClick={() => props.onPick(id)} />)}</NavGrid>
      </div>)}
      </Coll>
      <div>
        <div className="c3d-overrides">
          <h2>Appearance</h2>
          <div className="c3d-hint">Anything set to something other than Automatic, here or under 3D & Animation, overrides the global setting.</div>
        </div>
        <Coll title={H("Case & Disc/Cartridge")} summary={ov.shape ? SHAPE_LABELS[ov.shape] : "Automatic"}>
          <NavGrid cls="c3d-grid">
            <DialogButton className={!ov.shape ? "on" : ""} onClick={() => patch({ shape: null })}>Automatic</DialogButton>
            {SHAPE_IDS.map((sh) => <DialogButton key={sh} className={ov.shape === sh ? "on" : ""} onClick={() => patch({ shape: sh })}>{SHAPE_LABELS[sh]}</DialogButton>)}
          </NavGrid>
        </Coll>
        <ColorSection coll title={H("Case Color")} value={ov.caseColor} fallback={caseColorOf(look)} onChange={(c) => patch({ caseColor: c })} />
        <ColorSection coll title={H("Disc/Cartridge Color")} value={ov.media} fallback={mediaColorOf(look)} onChange={(c) => patch({ media: c })} />
        <ChoiceRow coll title={H("Game Print")} value={ov.art} options={PRINT_OPTIONS} onChange={(v) => patch({ art: v })} />
        {look.art === "logo" && (() => {
          const card = mediaGeom(look.shapeId).card;
          const moved = ov.logoX !== undefined || ov.logoY !== undefined || ov.logoSize !== undefined;
          const auto = !moved && (card || ov.logoPos === undefined);
          const sum = [!card && ov.logoPos ? LOGO_POS_LABELS[ov.logoPos] : "", moved ? "Adjusted" : ""].filter(Boolean).join(", ") || "Automatic";
          return (
            <Coll title={H("Logo Position")} summary={sum}>
              <NavGrid cls="c3d-grid">
                <DialogButton className={auto ? "on" : ""} onClick={() => patch({ logoPos: null, logoX: null, logoY: null, logoSize: null })}>Automatic</DialogButton>
                {!card && LOGO_POS_IDS.map((id) => <DialogButton key={id} className={ov.logoPos === id ? "on" : ""} onClick={() => patch({ logoPos: id })}>{LOGO_POS_LABELS[id]}</DialogButton>)}
              </NavGrid>
              <div className="c3d-card">
                {([["logoX", "Adjust Logo Horizontally", 0], ["logoY", "Adjust Logo Vertically", 0], ["logoSize", "Logo Size", 100]] as const).map(([k, label, def]) => (
                  <SliderField key={k} label={label} value={ov[k] === undefined ? def : (ov[k] as number)} min={ADJUST_RANGE[k][0]} max={ADJUST_RANGE[k][1]} step={1} showValue valueSuffix="%"
                    onChange={(x: number) => patch({ [k]: x })} />
                ))}
              </div>
            </Coll>
          );
        })()}
        {look.art === "cover" && (() => {
          const card = mediaGeom(look.shapeId).card;
          const zoom = card ? ov.artZoom : undefined;
          const x = card ? ov.artX : undefined;
          const auto = ov.artY === undefined && x === undefined && zoom === undefined;
          const sum = [x !== undefined ? `H ${x}%` : "", ov.artY !== undefined ? (card ? `V ${ov.artY}%` : `${ov.artY}%`) : "", zoom !== undefined ? `${zoom}% zoom` : ""].filter(Boolean).join(", ") || "Automatic";
          return (
            <Coll title={H("Cover Art Position")} summary={sum}>
              <NavGrid cls="c3d-grid">
                <DialogButton className={auto ? "on" : ""} onClick={() => patch({ artY: null, artX: null, artZoom: null })}>Automatic</DialogButton>
              </NavGrid>
              <div className="c3d-card">
                {card && <SliderField label="Adjust Art Horizontally" value={ov.artX === undefined ? 0 : ov.artX} min={ADJUST_RANGE.artX[0]} max={ADJUST_RANGE.artX[1]} step={1} showValue valueSuffix="%"
                  onChange={(v: number) => patch({ artX: v })} />}
                <SliderField label="Adjust Art Vertically" value={ov.artY === undefined ? 0 : ov.artY} min={ART_Y_MIN} max={ART_Y_MAX} step={1} showValue valueSuffix="%"
                  onChange={(x: number) => patch({ artY: x })} />
                {card && <SliderField label="Zoom" value={ov.artZoom === undefined ? 100 : ov.artZoom} min={ADJUST_RANGE.artZoom[0]} max={ADJUST_RANGE.artZoom[1]} step={1} showValue valueSuffix="%"
                  onChange={(x: number) => patch({ artZoom: x })} />}
              </div>
            </Coll>
          );
        })()}
        {mediaGeom(look.shapeId).card && (look.art === "logo" || look.art === "none") && (
          <ColorSection coll title={H("Art Window Color")} value={ov.window} autoLabel="Automatic"
            extra={{ label: "Match Cartridge", on: ov.windowMode === "match" && !ov.window, onClick: () => patch({ windowMode: "match", window: null }) }}
            fallback={look.windowMode === "match" ? mediaColorOf(look) : look.windowMode === "white" ? whiteWindowColor() : autoWindowColor()}
            onChange={(c) => patch({ window: c, windowMode: null })} />
        )}
        <ColorSection coll title={H("Spine Color")} value={ov.spineColor} fallback={spineColorOf(look)} onChange={(c) => patch({ spineColor: c })} />
        <TriRow coll title={H("Frame")} value={ov.frame} yes="Frame" no="No Frame" onChange={(v) => patch({ frame: v })} />
        <ColorSection coll title={H("Frame Color")} value={ov.frameColor} fallback={frameFb} onChange={(c) => patch({ frameColor: c })} />
        <TriRow coll title={H("Band")} value={ov.band} yes="Band" no="No Band" onChange={(v) => patch({ band: v })} />
        <ColorSection coll title={H("Band Color")} value={ov.bandColor} fallback={bandFb} onChange={(c) => patch({ bandColor: c })} />
        <ChoiceRow coll title={H("Case Opacity")} value={ov.opacity} options={[["opaque", "Opaque"], ["transparent", "Transparent"]]} onChange={(v) => patch({ opacity: v })} />
        <Coll title={H("Case Corner Rounding")} summary={ov.corner === undefined ? "Automatic" : `${ov.corner > 0 ? "+" : ""}${ov.corner} px`}>
          {ov.corner !== undefined && <NavGrid cls="c3d-grid"><DialogButton onClick={() => patch({ corner: null })}>Automatic</DialogButton></NavGrid>}
          <div className="c3d-card">
            <SliderField label={`Corner Rounding (${look.shape.radius} px)`} // the left end is where the corners reach 0 px; pages covering mixed cases go as far as the roundest one needs
              value={Math.max(-(target.kind === "game" || target.kind === "preset" ? look.cornerBase : s.sleeve ? 10 : 5), ov.corner === undefined ? look.shape.radius - look.cornerBase : ov.corner)}
              min={-(target.kind === "game" || target.kind === "preset" ? look.cornerBase : s.sleeve ? 10 : 5)} max={CORNER_MAX} step={1} onChange={(x: number) => patch({ corner: x })} />
          </div>
        </Coll>
        <ColorSection coll title={H("Case Interior Color")} value={ov.interiorColor} fallback={look.interior || INTERIOR_BLACK} onChange={(c) => patch({ interiorColor: c })} />
        <ChoiceRow coll title={H("Case Interior Texture")} value={ov.interiorTexture} options={[["texture", "Texture"], ["none", "No Texture"]]} onChange={(v) => patch({ interiorTexture: v })} />
        <ThicknessSection coll title={H("Case Thickness")} mode={ov.thickMode} value={ov.thick} onMode={(m) => patch({ thickMode: m })} onChange={(v) => patch({ thick: v })} />
        <Coll title={H("Wear")} summary={ov.wear ? WEAR_LABELS[ov.wear] : "Automatic"}>
          <NavGrid cls="c3d-grid">
            <DialogButton className={!ov.wear ? "on" : ""} onClick={() => patch({ wear: null })}>Automatic</DialogButton>
            {WEAR_SORTED.map((w) => <DialogButton key={w} className={ov.wear === w ? "on" : ""} onClick={() => patch({ wear: w })}>{WEAR_LABELS[w]}</DialogButton>)}
          </NavGrid>
        </Coll>
        <div className="c3d-overrides">
          <h2>3D & Animation</h2>
        </div>
        <TriRow coll title={H("3D Case")} value={ov.off === undefined ? undefined : !ov.off} yes="On" no="Off" noYes={target.kind === "coll" || isDefault} onChange={(v) => patch({ off: v === null ? null : !v })} />
        <TriRow coll title={H("Insert Animation")} value={ov.insert} yes="On" no="Off" onChange={(v) => patch({ insert: v })} />
        <TriRow coll title={H("Eject Animation")} value={ov.eject} yes="On" no="Off" onChange={(v) => patch({ eject: v })} />
        <ChoiceRow coll title={H("Launch Timing")} value={ov.when} options={[["before", "Before Game Logo"], ["after", "After Game Logo"]]} onChange={(v) => patch({ when: v })} />
        <ChoiceRow coll title={H("Slot Position")} value={ov.slot} options={[["handheld", "Bottom Slot"], ["console", "Side Slot"]]} onChange={(v) => patch({ slot: v })} />
      </div>
      {props.bottom}
    </div>
  );
}

// one of your own presets: the same configurator as a game or collection has, plus its name and a way to delete it.
// What is left on Automatic follows the Default Preset. Making one never changes the built-in presets.
function PresetEditor(props: { s: Settings; c: CustomColor; onBack: () => void }) {
  const { s, c } = props;
  const key = "custom:" + c.id;
  const target: Target = { kind: "preset", id: c.id, name: c.name };
  const rename = (name: string) => commit({ ...s, customs: s.customs.map((x) => (x.id === c.id ? { ...x, name } : x)) });
  const del = () => {
    const gameOv = { ...s.gameOv }, collOv = { ...s.collOv };
    [gameOv, collOv].forEach((m) => Object.keys(m).forEach((k) => {
      if (m[k].preset !== key) return;
      const r = applyPatch(m[k], { preset: null });
      if (r) m[k] = r; else delete m[k];
    }));
    commit({ ...s, customs: s.customs.filter((x) => x.id !== c.id), gameOv, collOv, color: s.color === key ? DEFAULTS.color : s.color });
    props.onBack();
  };
  return (
    <Picker s={s} target={target} onBack={props.onBack}
      onPick={(id) => commit(pickPreset(s, target, id))}
      onPatch={(p) => commit(patchSettings(s, target, p))}
      onReset={() => commit(pickPreset(s, target, null))}
      top={<div className="c3d-card"><div className="c3d-first c3d-field"><TextField label="Name" value={c.name} onChange={(e: any) => rename(String(e.target.value).slice(0, 24))} /></div></div>}
      bottom={<DialogButton style={{ marginTop: 14 }} onClick={del}>Delete this preset</DialogButton>} />
  );
}

// ---------- full-screen page ----------

type PageTab = "games" | "collections" | "presets";

// where you were on the page, kept while you are inside a game's, collection's or preset's settings, so Back (or B) returns to the same tab, search and row
const nav: { tab: PageTab; q: string; focus: string | null; uninstalled: boolean; changed: boolean; colls: string[]; direct: Target | null } = { tab: "games", q: "", focus: null, uninstalled: false, changed: false, colls: [], direct: null };
const keyClass = (k: string) => "c3d-key-" + k.replace(/[^A-Za-z0-9_-]/g, "_");

// "Edit Case..." in a game's context menu: the page opens on that game's settings, and Back returns to where the menu was
function editGameCase(appid: number): void {
  const id = normId(appid);
  if (!id) return;
  nav.direct = { kind: "game", id, name: appName(id) || "This game" };
  Navigation.Navigate(PAGE);
}

// ---- focus ----
// Steam starts every page with nothing focused (and a page that was just drawn over another one has lost the focus it had), so the pages
// put the focus where it belongs themselves: the search field when the tabs open, the first choice when a game's, collection's or preset's
// settings open. The page's own document is remembered from its elements (the plugin's window can differ from the one Steam draws in).
let pageDoc: Document | null = null;
const isBody = (d: Document, a: Element | null) => !a || a === d.body || a === d.documentElement;
/** Focus what pick() returns as soon as the page is drawn, and again a few times while nothing has the focus yet (Steam registers a page's buttons a moment after drawing it).
 *  It stops as soon as something on the page has the focus, so it never takes the focus back from someone who has moved on. */
function focusSoon(root: HTMLElement, pick: () => HTMLElement | null): void {
  const doc = root.ownerDocument;
  if (!doc) return;
  pageDoc = doc;
  const attempt = (n: number) => {
    if (!root.isConnected) return;
    const a = doc.activeElement;
    const el = pick();
    if (n === 0 ? (el && a === el) : !isBody(doc, a)) return;
    if (el) { try { el.focus(); } catch (e) { /* ignore */ } }
    if (n < 10) setTimeout(() => attempt(n + 1), n < 3 ? 40 : 120);
  };
  attempt(0);
}
/** The part of a text field that the controller moves to (not the input itself: focusing that would open the on-screen keyboard). */
function fieldFocusable(root: HTMLElement): HTMLElement | null {
  const input = root.querySelector("input, textarea");
  for (let p = input ? input.parentElement : null; p && p !== root.parentElement; p = p.parentElement) if (p.hasAttribute("tabindex")) return p as HTMLElement;
  return null;
}
// Callback refs (module-level, so React runs them once when the element appears, not on every draw).
// The search field of the Games tab (not when a row is about to get the focus back: that is restoreFocus).
const searchRef = (el: HTMLElement | null) => { if (el) focusSoon(el, () => (nav.focus ? null : fieldFocusable(el))); };
// A game's, collection's or preset's settings: the first choice, marked c3d-first (a text field is marked c3d-field as well).
const pageRef = (m: HTMLElement | null) => {
  const root = m && m.parentElement;
  if (!root) return;
  focusSoon(root, () => {
    const t = root.querySelector(".c3d-first") as HTMLElement | null;
    if (!t) return root.querySelector(".c3d-nr > *") as HTMLElement | null;
    return t.classList.contains("c3d-field") ? fieldFocusable(t) : t;
  });
};
/** After Back: the row that was opened gets the focus again (and is scrolled to the middle). */
function restoreFocus(): void {
  const key = nav.focus;
  if (!key) return;
  nav.focus = null;
  const go = (n: number) => {
    const el = (pageDoc || document).querySelector("." + keyClass(key)) as HTMLElement | null;
    if (el) { try { el.scrollIntoView({ block: "center" }); el.focus(); } catch (e) { /* ignore */ } }
    else if (n < 15) setTimeout(() => go(n + 1), 80);
  };
  setTimeout(() => go(0), 60);
}
// B (cancel) inside a game's, a collection's or a preset's settings goes back to the tabs, like the Back button, instead of leaving the whole page
function BackOnB(props: { onBack: () => void; children?: any }) {
  const back = (e: any) => { try { e.stopPropagation(); if (e.preventDefault) e.preventDefault(); } catch (err) { /* ignore */ } props.onBack(); };
  return (
    <Focusable className="c3d-page" onCancel={back} onCancelButton={back} onCancelActionDescription="Back">
      <style>{CSS}</style>
      <span ref={pageRef} style={{ display: "none" }} />
      {props.children}
    </Focusable>
  );
}

function CasesPage() {
  const s = useSettings();
  const [tab, setTabState] = useState<PageTab>(nav.tab);
  const setTab = (x: PageTab) => { nav.tab = x; setTabState(x); };
  const [uninst, setUninstState] = useState(nav.uninstalled);
  const setUninst = (x: boolean) => { nav.uninstalled = x; setUninstState(x); };
  const [onlyChanged, setChangedState] = useState(nav.changed);
  const setOnlyChanged = (x: boolean) => { nav.changed = x; setChangedState(x); };
  const [collFilter, setCollFilterState] = useState<string[]>(nav.colls);
  const setCollFilter = (x: string[]) => { nav.colls = x; setCollFilterState(x); };
  const [collOpen, setCollOpen] = useState(false); // the list of collections to filter the games by
  const [q, setQState] = useState(nav.q);
  const setQ = (x: string) => { nav.q = x; setQState(x); };
  const [target, setTarget] = useState<Target | null>(nav.direct);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const games = tab === "games" ? allGames() : [];
  const colls = tab === "collections" ? collections().list : [];
  const needle = q.trim().toLowerCase();
  // Filter Collections: only the games in any of the chosen collections (a collection that no longer exists is ignored, so it can never hide every game)
  const collInfo = tab === "games" ? collections() : null;
  const collList = collInfo ? collInfo.list : [];
  const activeColls = collFilter.filter((id) => collList.some((c) => c.id === id));
  const inChosenColl = (key: string) => { const of = collInfo && collInfo.byApp.get(key); return !!of && of.some((id) => activeColls.indexOf(id) >= 0); };
  const matches = games.filter((g) => (uninst || g.installed) && (!onlyChanged || !!s.gameOv[g.id]) && (!needle || g.name.toLowerCase().indexOf(needle) >= 0) && (!activeColls.length || inChosenColl(g.id)));
  const toggleColl = (id: string) => setCollFilter(activeColls.indexOf(id) >= 0 ? activeColls.filter((x) => x !== id) : [...activeColls, id]);
  const shown = matches.slice(0, 60);

  // a game or a collection stays open after a change, so several settings can be made one after the other
  const pick = (id: StyleId | null) => { if (target) commit(pickPreset(s, target, id)); };
  const resetAll = () => pick(null);
  const open = (t: Target, key: string) => { nav.focus = key; setTarget(t); };
  const openPreset = (id: string) => { nav.focus = "preset:" + id; setPresetId(id); };
  useEffect(() => { if (!target && !presetId) restoreFocus(); }, [target, presetId]);
  const patch = (p: OvPatch) => { if (target) commit(patchSettings(s, target, p)); };
  const closeTarget = () => { if (nav.direct) { nav.direct = null; Navigation.NavigateBack(); return; } if (target && target.kind === "bulk") { setSel([]); setSelecting(false); } setTarget(null); };
  const addPreset = () => {
    if (s.customs.length >= MAX_PRESETS) return;
    const id = Math.random().toString(36).slice(2, 8);
    commit({ ...s, customs: [...s.customs, { id, name: "My preset " + (s.customs.length + 1), ov: {} }] });
    nav.focus = "preset:" + id; // Back returns to its row
    setPresetId(id); // open it at once, to name it and choose its colors
  };
  const toggleSel = (id: string) => setSel(sel.indexOf(id) >= 0 ? sel.filter((x) => x !== id) : [...sel, id]);

  const editing = presetId ? s.customs.filter((x) => x.id === presetId)[0] : undefined;
  // a preset's or a game's or collection's settings: shown instead of the tabs (the tabs stay where they are, hidden, so Back returns to them as they were)
  const sub = editing ? (
    <BackOnB onBack={() => setPresetId(null)}>
      <PresetEditor s={s} c={editing} onBack={() => setPresetId(null)} />
    </BackOnB>
  ) : target ? (
    <BackOnB onBack={closeTarget}>
      <Picker s={s} target={target} onPick={pick} onPatch={patch} onReset={resetAll} onBack={closeTarget} />
    </BackOnB>
  ) : null;

  const rowText = (id: string | undefined, o: ItemOv | undefined, none: string) => [id ? styleLabel(s, id) : none, ...ovBits(o)].join(" - ");
  const gamesTab = (
    <div>
      <div ref={searchRef}><TextField label="Search games" value={q} onChange={(e: any) => setQ(e.target.value)} /></div>
      <div style={{ height: 8 }} />
      <div className="c3d-top4">
      <NavGrid cls="c3d-grid" cols={4}>
        <DialogButton className={selecting ? "on" : ""} onClick={() => { setSelecting(!selecting); setSel([]); }}>Select Multiple</DialogButton>
        <DialogButton className={collOpen || activeColls.length ? "on" : ""} onClick={() => setCollOpen(!collOpen)}>
          {activeColls.length ? `Filter Collections (${activeColls.length})` : "Filter Collections"}
        </DialogButton>
        <DialogButton className={onlyChanged ? "on" : ""} onClick={() => setOnlyChanged(!onlyChanged)}>Only Changed</DialogButton>
        <DialogButton className={uninst ? "on" : ""} onClick={() => setUninst(!uninst)}>Show Uninstalled</DialogButton>
      </NavGrid>
      </div>
      {selecting && (
      <NavGrid cls="c3d-grid">
        {selecting && <DialogButton onClick={() => setSel(matches.map((g) => g.id))}>Select all {matches.length} shown by search</DialogButton>}
        {sel.length > 0 && (
          <DialogButton onClick={(e: any) => {
            // this button goes away with the selection, so the controller's focus moves to Select all first
            const first = e && e.currentTarget && e.currentTarget.parentElement && e.currentTarget.parentElement.firstElementChild;
            if (first) first.focus();
            setSel([]);
          }}>Deselect all</DialogButton>
        )}
        {sel.length > 0 && (
          <DialogButton className="on" onClick={() => setTarget({ kind: "bulk", id: "", name: `${sel.length} selected games`, ids: sel })}>
            Choose settings for {sel.length}
          </DialogButton>
        )}
      </NavGrid>
      )}
      {collOpen && (
        collList.length === 0 ? <div className="c3d-hint">No collections found. Make some in your Library first.</div> : (
          <div>
            <div className="c3d-hint">Show only the games in the collections you choose.</div>
            <NavGrid cls="c3d-grid">
              {/* always there, so the collections never shift when the first one is chosen; grayed out (but still focusable, so the controller's focus is never lost when it is pressed) while nothing is chosen */}
              <DialogButton key="clear" className={activeColls.length ? "" : "c3d-off"} aria-disabled={!activeColls.length} onClick={() => { if (activeColls.length) setCollFilter([]); }}>Clear Filter</DialogButton>
              {collList.map((c) => {
                const on = activeColls.indexOf(c.id) >= 0;
                return (
                  <DialogButton key={c.id} className={on ? "on" : ""} onClick={() => toggleColl(c.id)}>
                    <div className={"c3d-chk" + (on ? " on" : "")} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name} ({c.apps.length})</span>
                  </DialogButton>
                );
              })}
            </NavGrid>
          </div>
        )
      )}
      {games.length === 0 && <div className="c3d-hint">Couldn't read your game list from Steam.</div>}
      {shown.map((g) => {
        const o = s.gameOv[g.id];
        const on = sel.indexOf(g.id) >= 0;
        return (
          <DialogButton key={g.id} className={"c3d-row " + keyClass("game:" + g.id)}
            onClick={() => (selecting ? toggleSel(g.id) : open({ kind: "game", id: g.id, name: g.name }, "game:" + g.id))}>
            {selecting && <div className={"c3d-chk" + (on ? " on" : "")} />}
            <Swatch s={s} id={(o && o.preset) || s.color} def={!(o && o.preset)} />
            <span className="nm">{g.name}</span>
            <span className="st">{rowText(o && o.preset, o, "Default")}</span>
          </DialogButton>
        );
      })}
      {matches.length > shown.length && <div className="c3d-hint">Showing {shown.length} of {matches.length}. Use search to narrow it down.</div>}
    </div>
  );
  const collectionsTab = (
    <div>
      {colls.length === 0 && <div className="c3d-hint">No collections found. Make some in your Library first.</div>}
      {colls.map((c) => {
        const o = s.collOv[c.id];
        return (
          <DialogButton key={c.id} className={"c3d-row " + keyClass("coll:" + c.id)} onClick={() => open({ kind: "coll", id: c.id, name: c.name }, "coll:" + c.id)}>
            <Swatch s={s} id={(o && o.preset) || s.color} def={!(o && o.preset)} />
            <span className="nm">{c.name} ({c.apps.length})</span>
            <span className="st">{rowText(o && o.preset, o, "Default")}</span>
          </DialogButton>
        );
      })}
    </div>
  );
  const presetsTab = (
    <div>
      <DialogButton className={"c3d-row " + keyClass("default")} onClick={() => open({ kind: "default", id: "", name: "Default (all other games)" }, "default")}>
        <Swatch s={s} id={s.color} def={true} /><span className="nm">Default Preset</span><span className="st">{rowText(s.color, s.defOv, "Default")}</span>
      </DialogButton>
      <h2>Custom Presets</h2>
      {s.customs.map((c) => (
        <DialogButton key={c.id} className={"c3d-row " + keyClass("preset:" + c.id)} onClick={() => openPreset(c.id)}>
          <Swatch s={s} id={"custom:" + c.id} /><span className="nm">{c.name}</span>
          <span className="st">{rowText(c.base, c.ov, "Default")}</span>
        </DialogButton>
      ))}
      {s.customs.length < MAX_PRESETS && <DialogButton onClick={addPreset}>New Preset</DialogButton>}
      <h2>Templates</h2>
      <div className="c3d-hint">
        Want a printed console frame instead of a plain color? Put frame pictures (PNG, WebP or JPG, 2:3, such as the console templates in the SteamGridDB collection "Templates") into the folder below, then press Reload. Each one shows up in the preset lists next to the others; the game's own cover shows through the window of the frame.
        <br />Folder: {tpl.folder || "~/homebrew/settings/3d-game-cases/templates"}
        <br />{tpl.loading ? "Loading..." : tpl.error ? "Problem: " + tpl.error : `${tpl.loaded} loaded${tpl.found > tpl.loaded ? `, ${tpl.found - tpl.loaded} could not be read` : ""}`}
        <br />If a frame's window is not found right, add a file next to it with the same name and .json, for example <code>{`{"window":[0.04,0.11,0.04,0.04]}`}</code> (left, top, right, bottom, as fractions of the frame).
      </div>
      <DialogButton onClick={() => { void loadTemplatesNow(); }}>Reload Templates</DialogButton>
    </div>
  );

  // Steam's own tab component gives the left and right bumpers for free; without it, plain buttons.
  // While a game's, collection's or preset's settings are open the tabs are not drawn at all: a hidden tab bar is still part of Steam's
  // navigation, which is what left the page without focus, sent "up" to a tab nobody could see and made B close the whole page.
  // Where you were (tab, search, row) is kept in `nav`, so Back brings it all back.
  if (Tabs) {
    if (sub) return sub;
    const body = (c: any) => <div className="c3d-tabbody"><style>{CSS}</style>{c}</div>;
    const tabs = [
      { id: "games", title: "Games", content: body(gamesTab) },
      { id: "collections", title: "Collections", content: body(collectionsTab) },
      { id: "presets", title: "Presets", content: body(presetsTab) },
    ];
    return (
      <div className="c3d-tabswrap"><style>{CSS}</style>
        <Tabs tabs={tabs} activeTab={tab} onShowTab={(id: string) => setTab(id as PageTab)} autoFocusContents={true} />
      </div>
    );
  }
  if (sub) return sub;
  return (
    <div className="c3d-page">
      <style>{CSS}</style>
      <h2>3D Game Cases</h2>
      <NavGrid cls="c3d-tabs3">
        <DialogButton className={tab === "games" ? "on" : ""} onClick={() => setTab("games")}>Games</DialogButton>
        <DialogButton className={tab === "collections" ? "on" : ""} onClick={() => setTab("collections")}>Collections</DialogButton>
        <DialogButton className={tab === "presets" ? "on" : ""} onClick={() => setTab("presets")}>Presets</DialogButton>
      </NavGrid>
      {tab === "games" && gamesTab}
      {tab === "collections" && collectionsTab}
      {tab === "presets" && presetsTab}
    </div>
  );
}

// ---------- Quick Access panel ----------

// True when the panel was removed because the menu closed, not because you left the plugin
let keepPlace = false;

/** Puts the panel at the top when it's opened from the plugin list, and holds it
 *  there while it settles. Reopening the menu, or `skip`, leaves it alone. */
function holdPanelAtTop(from: Element | null, skip = false): () => void {
  const parents: HTMLElement[] = [];
  for (let el = from?.parentElement; el; el = el.parentElement) parents.push(el);
  // Decky's wrapper around a plugin's panel: it stays when only the menu closes
  const wrapper = parents.find((el) => el.style.paddingTop === "16px");
  const remember = () => {
    setTimeout(() => (keepPlace = !!wrapper?.isConnected));
  };
  if (skip || keepPlace) return remember;
  const toTop = () => parents.forEach((el) => { if (el.scrollTop > 0) el.scrollTop = 0; });
  const stop = () => parents.forEach((el) => el.removeEventListener("scroll", toTop));
  toTop();
  parents.forEach((el) => el.addEventListener("scroll", toTop));
  const timers = [50, 150, 350].map((ms) => setTimeout(toTop, ms));
  timers.push(setTimeout(stop, 400));
  return () => {
    timers.forEach(clearTimeout);
    stop();
    remember();
  };
}

function Content() {
  const previewIns = useRef(null) as { current: HTMLDivElement | null }, previewEj = useRef(null) as { current: HTMLDivElement | null };
  const s = useSettings();
  // Opened from the plugin list: start at the top. Reopening the menu keeps your place.
  const topRef = useRef(null) as { current: HTMLDivElement | null };
  useLayoutEffect(() => holdPanelAtTop(topRef.current), []);
  const [lines, setLines] = useState<string[]>([]);
  const [info, setInfo] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const change = (patch: Partial<Settings>) => commit({ ...s, ...patch });

  const doCheck = async () => {
    setBusy("Checking...");
    const r = await runSelfCheck();
    setLines(r.lines);
    if (!current.checkedOnce) commit({ ...current, checkedOnce: true });
    if (r.failed) {
      const path = await saveReport("Self-check found a problem");
      if (path) setLines([...r.lines, "", "A report was saved: " + path]);
    }
    setBusy("");
  };
  const doReport = async () => {
    setBusy("Saving...");
    const path = await saveReport("Saved by hand");
    setLines(path ? ["Report saved: " + path] : ["Could not save a report. The background part is not answering, so only the on-screen check works."]);
    setBusy("");
  };
  const setFallback = (m: "auto" | "off" | "always") => {
    commit({ ...current, fallback: m });
    if (m === "always") { stopEngine(); void startFallback(); }
    else if (m === "off") { void stopFallback(); startEngine(); }
    else { startEngine(); scheduleFallbackChecks(); }
  };

  if (s.safeMode) {
    let reason = "";
    try { reason = window.localStorage.getItem(REASON_KEY) || ""; } catch (e) { /* ignore */ }
    return (
      <div ref={topRef}>
        <style>{CSS}</style>
        <PanelSection title="Safe mode is ON">
          <PanelSectionRow>
            <div className="c3d-note">{"Everything is switched off: no 3D cases, no injected styles, no listeners.\n" + (reason ? reason + "\n" : "") + "This stays off after restarts until you turn it back on."}</div>
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={leaveSafe}>Turn the plugin back on</ButtonItem>
          </PanelSectionRow>
          <PanelSectionRow>
            <div className="c3d-note">{"If the library is broken and you cannot open this panel, run this in Konsole, then restart Steam:\ntouch ~/homebrew/settings/3d-game-cases/SAFE_MODE"}</div>
          </PanelSectionRow>
        </PanelSection>
      </div>
    );
  }

  const fbText = fb.active ? `Fallback injection active (${fb.targets} window).` : fb.error ? `Fallback not running: ${fb.error}.` : s.fallback === "off" ? "Fallback is off." : "Fallback standby (starts only if the library window cannot be reached).";

  return (
    <div ref={topRef}>
      <style>{CSS}</style>
      <PanelSection>
        <PanelSectionRow>
          <ToggleField label="Enabled" checked={s.enabled} onChange={(v: boolean) => change({ enabled: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" description={`Default: ${styleLabel(s, s.color)}`} onClick={() => { nav.tab = "games"; nav.q = ""; nav.focus = null; nav.uninstalled = false; nav.changed = false; nav.colls = []; nav.direct = null; Router.CloseSideMenus(); Navigation.Navigate(PAGE); }}>
            Configuration
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Context Menu Option" checked={s.contextMenu} onChange={(v: boolean) => change({ contextMenu: v })} />
        </PanelSectionRow>
      </PanelSection>
      <PanelSection>
        <PanelSectionRow>
          <div className="c3d-banner">Global Settings</div>
        </PanelSectionRow>
      </PanelSection>
      {s.enabled && (
      <PanelSection title="Game Cover">
        <PanelSectionRow>
          <ToggleField label="Frames" description="Shrinks game art slightly and adds a border matching the box's color."
            checked={s.bandFrame} onChange={(v: boolean) => change({ bandFrame: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Bands" description="Adds a colored strip along the top of the cover." checked={s.band} onChange={(v: boolean) => change({ band: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Wear" description="Adds visible wear to game cases that increases with playtime." bottomSeparator={s.playWear ? "none" : "standard"}
            checked={s.playWear} onChange={(v: boolean) => change({ playWear: v })} />
        </PanelSectionRow>
        {s.playWear && (
          <PanelSectionRow>
            <NavGrid cls="c3d-seg3" cols={2}>
              {(["slow", "normal", "fast"] as const).map((w) => (
                <DialogButton key={w} className={!s.wearOverride && s.wearSpeed === w ? "on" : ""} onClick={() => change({ wearSpeed: w, wearOverride: false })}>
                  {w === "slow" ? "Wear Slowly" : w === "fast" ? "Wear Fast" : "Normal"}
                </DialogButton>
              ))}
              <DialogButton className={s.wearOverride ? "on" : ""} onClick={() => change({ wearOverride: true })}>Override</DialogButton>
            </NavGrid>
          </PanelSectionRow>
        )}
        {s.playWear && s.wearOverride && (
          <PanelSectionRow>
            <div className="c3d-rule c3d-rule-roomy" />
          </PanelSectionRow>
        )}
        {s.playWear && s.wearOverride && (
          <PanelSectionRow>
            <NavGrid cls="c3d-seg">
              {WEAR_SORTED.map((w) => <DialogButton key={w} className={s.wear === w ? "on" : ""} onClick={() => change({ wear: w })}>{WEAR_LABELS[w]}</DialogButton>)}
            </NavGrid>
          </PanelSectionRow>
        )}
      </PanelSection>
      )}
      <PanelSection title="Case & Disc/Cartridge">
        <PanelSectionRow>
          <NavGrid cls="c3d-seg">
            {(["auto", ...SHAPE_IDS] as (ShapeId | "auto")[]).map((sh) => (
              <DialogButton key={sh} className={s.shape === sh ? "on" : ""} onClick={() => change({ shape: sh })}>{SHAPE_LABELS[sh]}</DialogButton>
            ))}
          </NavGrid>
        </PanelSectionRow>
        <PanelSectionRow>
          <div className="c3d-label">Case Thickness</div>
        </PanelSectionRow>
        <PanelSectionRow>
          <NavGrid cls="c3d-seg3" cols={4}>
            <DialogButton className={s.varyThickness ? "on" : ""} onClick={() => change({ varyThickness: true, thickness: "standard" })}>Auto</DialogButton>
            {([["thin", "Thin"], ["standard", "Standard"], ["thick", "Thick"]] as ["thin" | "standard" | "thick", string][]).map(([id, label]) => (
              <DialogButton key={id} className={!s.varyThickness && s.thickness === id ? "on" : ""} onClick={() => change({ varyThickness: false, thickness: id })}>{label}</DialogButton>
            ))}
          </NavGrid>
        </PanelSectionRow>
      </PanelSection>
      <PanelSection title="Animations">
        <PanelSectionRow>
          <NavGrid cls="c3d-seg3" cols={2}>
            {([["handheld", "Bottom Slot"], ["console", "Side Slot"]] as ["handheld" | "console", string][]).map(([id, label]) => (
              <DialogButton key={id} className={s.insertTarget === id ? "on" : ""} onClick={() => change({ insertTarget: id })}>{label}</DialogButton>
            ))}
          </NavGrid>
        </PanelSectionRow>
        <PanelSectionRow>
          <NavGrid cls="c3d-seg3" cols={2} style={{ marginTop: 10 }}>
            {(["before", "after"] as const).map((w) => (
              <DialogButton key={w} className={s.insertWhen === w ? "on" : ""} onClick={() => change({ insertWhen: w })}>
                {w === "before" ? "Before Game Logo" : "After Game Logo"}
              </DialogButton>
            ))}
          </NavGrid>
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Sounds" checked={s.insertSound} onChange={(v: boolean) => change({ insertSound: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Enable Insert Animation" checked={s.insertAnim} onChange={(v: boolean) => change({ insertAnim: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label="Insert Speed" value={Math.round(s.insertSpeed * 100)} min={50} max={300} step={25} showValue valueSuffix="%"
            onChange={(v: number) => change({ insertSpeed: v / 100 })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <div ref={previewIns}>
            <ButtonItem layout="below" onClick={() => previewAnim(previewIns.current, false)}>
              Preview Insert Animation
            </ButtonItem>
          </div>
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Enable Eject Animation" checked={s.ejectAnim} onChange={(v: boolean) => change({ ejectAnim: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label="Eject Speed" value={Math.round(s.ejectSpeed * 100)} min={50} max={300} step={25} showValue valueSuffix="%"
            onChange={(v: number) => change({ ejectSpeed: v / 100 })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <div ref={previewEj}>
            <ButtonItem layout="below" onClick={() => previewAnim(previewEj.current, true)}>
              Preview Eject Animation
            </ButtonItem>
          </div>
        </PanelSectionRow>
        <PanelSectionRow>
          <div className="c3d-sub">Game Print</div>
        </PanelSectionRow>
        <PanelSectionRow>
          <div className="c3d-label">Game Cover Style</div>
        </PanelSectionRow>
        <PanelSectionRow>
          <NavGrid cls="c3d-seg">
            {PRINT_OPTIONS.map(([id, label]) => (
              <DialogButton key={id} className={s.insertArt === id ? "on" : ""} onClick={() => change({ insertArt: id })}>{label}</DialogButton>
            ))}
          </NavGrid>
        </PanelSectionRow>
        <PanelSectionRow>
          <div className="c3d-label">Cartridge Art Window Color</div>
        </PanelSectionRow>
        <PanelSectionRow>
          <NavGrid cls="c3d-seg3">
            <DialogButton className={s.windowMode === "black" ? "on" : ""} onClick={() => change({ windowMode: "black" })}>Black</DialogButton>
            <DialogButton className={s.windowMode === "white" ? "on" : ""} onClick={() => change({ windowMode: "white" })}>White</DialogButton>
            <DialogButton className={s.windowMode === "match" ? "on" : ""} onClick={() => change({ windowMode: "match" })}>Match Cartridge</DialogButton>
          </NavGrid>
        </PanelSectionRow>
      </PanelSection>
      <PanelSection>
        <PanelSectionRow>
          <div className="c3d-banner">Effects</div>
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Hover on Focus"
            checked={s.float} onChange={(v: boolean) => change({ float: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Foil Shine on Focus"
            checked={s.shine} onChange={(v: boolean) => change({ shine: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Plastic Sleeve & Rounded Corners"
            checked={s.sleeve} onChange={(v: boolean) => change({ sleeve: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Pick Up on Select"
            checked={s.pickup} onChange={(v: boolean) => change({ pickup: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label="Focused Game Tilt" value={s.angle} min={0} max={40} step={1} showValue valueSuffix="°" onChange={(v: number) => change({ angle: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Neighbors Lean Away" bottomSeparator="none"
            checked={s.neighbors} onChange={(v: boolean) => change({ neighbors: v })} />
        </PanelSectionRow>
        {s.neighbors && (
          <PanelSectionRow>
            <SliderField label="Lean Amount" value={s.neighborLean} min={1} max={30} step={1} showValue valueSuffix="°"
              onChange={(v: number) => change({ neighborLean: v })} />
          </PanelSectionRow>
        )}
        {s.neighbors && (
          <PanelSectionRow>
            <NavGrid cls="c3d-seg3" cols={2}>
              <DialogButton className={!s.nbPause ? "on" : ""} onClick={() => change({ nbPause: false })}>Hide Box at Once</DialogButton>
              <DialogButton className={s.nbPause ? "on" : ""} onClick={() => change({ nbPause: true })}>Settle Flat First</DialogButton>
            </NavGrid>
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <NavGrid cls="c3d-seg3" style={{ marginTop: 10 }}>
            {(["calm", "normal", "snappy"] as const).map((sp) => (
              <DialogButton key={sp} className={s.speed === sp ? "on" : ""} onClick={() => change({ speed: sp })}>
                {sp === "calm" ? "Calm" : sp === "snappy" ? "Snappy" : "Normal"}
              </DialogButton>
            ))}
          </NavGrid>
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Plastic Gloss" checked={s.gloss} onChange={(v: boolean) => change({ gloss: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Shadow" checked={s.shadow} onChange={(v: boolean) => change({ shadow: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <div className="c3d-sub">Motion Amount</div>
        </PanelSectionRow>
        <PanelSectionRow>
          <NavGrid cls="c3d-seg3">
            {(["off", "always", "battery"] as const).map((m) => (
              <DialogButton key={m} className={s.lessMotion === m ? "on" : ""} onClick={() => change({ lessMotion: m })}>
                {m === "off" ? "Full" : m === "battery" ? <span style={{ textAlign: "center", whiteSpace: "nowrap", fontSize: 11 }}>Less<br />(Battery Only)</span> : "Less"}
              </DialogButton>
            ))}
          </NavGrid>
        </PanelSectionRow>
      </PanelSection>
      <PanelSection>
        <PanelSectionRow>
          <div className="c3d-banner">Tools</div>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!!busy} onClick={doCheck}>{busy || "Run Self-Check"}</ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!!busy} description={lastReport ? "Last: " + lastReport : "Saved to the Downloads folder."} onClick={doReport}>Save Report</ButtonItem>
        </PanelSectionRow>
        {lines.length > 0 && <PanelSectionRow><div className="c3d-note">{lines.join("\n")}</div></PanelSectionRow>}
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={async () => {
            if (usingFallback()) { const r = await fallbackCall("report", ""); setInfo(r && r.ok && r.values && r.values[0] ? r.values[0] : ["No answer from the fallback."]); }
            else setInfo(engine ? engine.report() : ["Not running."]);
          }}>View Results</ButtonItem>
        </PanelSectionRow>
        {info.length > 0 && <PanelSectionRow><div className="c3d-note">{info.join("\n")}</div></PanelSectionRow>}
        <PanelSectionRow>
          <NavGrid cls="c3d-seg3">
            {(["auto", "off", "always"] as const).map((m) => (
              <DialogButton key={m} className={s.fallback === m ? "on" : ""} onClick={() => setFallback(m)}>
                <span style={{ textAlign: "center" }}>Fallback:<br />{m === "auto" ? "Auto" : m === "off" ? "Off" : "Always"}</span>
              </DialogButton>
            ))}
          </NavGrid>
        </PanelSectionRow>
        <PanelSectionRow><div className="c3d-note">{fbText}</div></PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" description="Removes everything and stays off after restarts." onClick={() => enterSafe("You switched safe mode on.")}>Safe Mode</ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => {
            // every global setting goes back to its default, the default preset, default wear and the fallback included; what is kept is not a setting:
            // your custom presets, the settings of each game and collection (Clear Overrides), safe mode and whether the first-run check was done
            commit({ ...DEFAULTS, customs: s.customs, gameOv: s.gameOv, collOv: s.collOv, checkedOnce: s.checkedOnce, safeMode: s.safeMode });
            if (s.fallback !== DEFAULTS.fallback) setFallback(DEFAULTS.fallback);
          }}>Restore Global Defaults</ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => commit({ ...s, gameOv: {}, collOv: {} })}>Clear Overrides</ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
}

export default definePlugin(() => {
  let gone = false;
  const start = () => {
    const tripped = bootGuard();
    if (tripped && !current.safeMode) enterSafe("The plugin did not survive three starts in a row, so it switched itself off.");
    if (!current.safeMode) { startEngine(); scheduleFallbackChecks(); }
    hookLifetime();
    watchBattery();
    timers.push(setTimeout(() => { void loadTemplatesNow(); }, 1500));
    void be(() => cGetSafe(), 5000).then((fileSafe) => {
      if (fileSafe === true && !current.safeMode) enterSafe("The safe-mode file was found (SAFE_MODE).");
      else if (fileSafe === false && current.safeMode) void be(() => cSetSafe(true));
    });
    notify();
  };
  routerHook.addRoute(PAGE, CasesPage);
  let unpatchMenu = () => {};
  try { unpatchMenu = patchGameMenu(editGameCase, () => current.contextMenu && !current.safeMode); } catch (e) { console.warn("[3D Game Cases] context menu patch failed", e); }
  void (async () => {
    let started = false;
    // keeps trying; after a few failures the cases start with the defaults, and nothing is written until a read works
    for (let i = 0; !gone; i++) {
      const ok = await readStored();
      if (gone) return;
      if (ok) break;
      if (i === 4) { started = true; start(); }
      await new Promise((res) => setTimeout(res, i < 5 ? 1000 : 10000));
    }
    if (gone) return;
    if (!started) start();
    else { if (engine) engine.update(forEngine(current)); if (fb.active) schedulePush(); notify(); }
  })();
  const guard = setInterval(guardTick, 10000);
  return {
    name: "3D Game Cases",
    titleView: <div className={staticClasses.Title}>3D Game Cases</div>,
    content: <Content />,
    icon: <CubeIcon />,
    onDismount() {
      gone = true;
      flushSave();
      unpatchMenu();
      routerHook.removeRoute(PAGE);
      unhookLifetime();
      clearInterval(guard);
      timers.forEach((x) => clearTimeout(x)); timers = [];
      clearInterval(dataTimer); clearTimeout(pushTimer);
      try { window.localStorage.setItem(BOOT_KEY, JSON.stringify({ running: false, n: 0, t: Date.now() })); } catch (e) { /* ignore */ }
      stopEngine();
      void stopFallback();
      listeners.clear();
    },
  };
});
