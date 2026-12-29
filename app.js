/* مساعد إنتاج CPF2 — نسخة مبنية على تصميم موقع CPF2-welles نفسه.
   البيانات: data.json بتاع الموقع (هيكل المجموعات) + ملفات الآبار من التطبيق الأصلي (معدلات لايف).
   كل الأرقام بتتحسب في المتصفح، ولو الشبكة قطعت بترجع لآخر نسخة محفوظة. */

const HIS_URL = "https://mheragy03-beep.github.io/CPF2-welles/data.json";
const APP_BASE = "https://afahmy13.github.io/Scimitar-App-/";
const SNAP_KEY = "cpf2-assistant-snapshot-v2";
const BBL_PER_M3 = 6.2898;
const M3_PER_BBL = 0.158987;

/* ---------- تعديل محلي على cpf2-app بس (من غير أي لمس لبيانات CPF2-welles) ----------
   محمود طلب IS-121 وIS-125 يظهروا في مجموعة تنكات IS-99. الموقع بيبعت IS-99 بـ7 آبار
   (وفيهم IS-121 في تاب مجموعات التنكات بس)، فبنجمع الاتنين هنا على مستوى التطبيق. */
const IS99_EXTRA = ["IS-121", "IS-125"];
function is99Wells() {
  const base = list("is99");
  const have = new Set(base.map((w) => w.name));
  return [...base, ...IS99_EXTRA.map(W).filter((w) => w && !have.has(w.name))];
}
function patchTankGroups() {
  const groups = ((DATA && DATA.tankGroups && DATA.tankGroups.groups) || []);
  const g = groups.find((x) => x && (x.id === "IS-99" || x.name === "مجموعة IS-99"));
  if (!g) return;
  const names = (g.wells || []).slice();
  IS99_EXTRA.forEach((n) => { if (!names.includes(n)) names.push(n); });
  g.wells = names;
  if (WELLS.get("IS-121") && WELLS.get("IS-125")) g.note = `${names.length} آبار، منهم IS-121 و IS-125.`;
}

/* محمود طلب IS-125 يبقى في IS-99 بس ومش في «الأحواض» (2026-12-29). */
const BASINS_HIDDEN = ["IS-125"];
function basinsWells() {
  return ((DATA.groups && DATA.groups.basins) || []).map(W).filter((w) => w && !BASINS_HIDDEN.includes(w.name));
}
function patchWellGroups() {
  const w = WELLS.get("IS-125");
  if (w) w.groups = ["is99"];
}
function applyLocalPatches() {
  patchTankGroups();
  patchWellGroups();
}

let DATA = null;
let WELLS = new Map();
let LIVE = { date: null, at: null, source: "", wells: 0, total: 0, stale: false };

const $app = () => document.getElementById("app");
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = 1) => (v === null || v === undefined || Number.isNaN(Number(v))) ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const int = (v) => (v === null || v === undefined || Number.isNaN(Number(v))) ? "—" : Math.round(Number(v)).toLocaleString("en-US");
const pct = (v) => (v === null || v === undefined || Number.isNaN(Number(v))) ? "—" : num(v, 1) + "%";
const arDate = (iso) => {
  if (!iso) return "—";
  const months = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y || !m || !d) return String(iso);
  return `${d} ${months[m - 1]} ${y}`;
};
const clock = (d) => {
  const h = d.getHours(), m = d.getMinutes();
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2, "0")} ${h < 12 ? "ص" : "م"}`;
};

async function getJson(url, opts) {
  const res = await fetch(url, opts || { cache: "no-store" });
  if (!res.ok) throw new Error(res.status + " " + url);
  return res.json();
}

function appNames(local) {
  const names = [local];
  if (local.startsWith("CS-")) names.push("CSS-" + local.slice(3));
  if (local.startsWith("IS-")) names.push("ISS-" + local.slice(3));
  if (local.startsWith("ZS-")) names.push("ZSS-" + local.slice(3));
  return names;
}

function buildWells(structure, liveMap) {
  const out = new Map();
  for (const w of structure.wells || []) {
    const live = liveMap.get(w.name) || null;
    const bfpd = live ? live.bfpd : w.bfpd;
    const bopd = live ? live.bopd : w.bopd;
    const wc = live ? live.wc : w.wc;
    const water = (bfpd != null && wc != null) ? bfpd * wc / 100 : w.water;
    const prev = live ? live.prevBopd : w.compared_bopd;
    let comparison = w.comparison || "";
    if (live && prev != null && bopd != null) {
      const d = bopd - prev;
      comparison = Math.abs(d) < 0.05 ? "= 0.0" : d > 0 ? `▲ +${num(d)}` : `▼ ${num(d)}`;
    }
    out.set(w.name, {
      ...w,
      bfpd: bfpd == null ? 0 : Number(bfpd),
      bopd: bopd == null ? 0 : Number(bopd),
      wc: wc == null ? null : Number(wc),
      water: water == null ? null : Number(water),
      comparison,
      live: !!live,
      date: live ? live.date : null,
      history: live && live.history ? live.history : (w.history || []),
    });
  }
  return out;
}

async function loadLive(structure, onProgress) {
  const meta = await getJson(APP_BASE + "data/meta.json");
  const index = new Map((meta.wells || []).map(([name, file]) => [name, file]));
  const targets = (structure.wells || []).map((w) => {
    const file = appNames(w.name).map((n) => index.get(n)).find(Boolean);
    return { name: w.name, url: file ? APP_BASE + "data/wells/" + encodeURIComponent(file) : null };
  }).filter((t) => t.url);
  const liveMap = new Map();
  let done = 0;
  const queue = targets.slice();
  const worker = async () => {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      let raw = null;
      for (let attempt = 0; attempt < 3 && !raw; attempt += 1) {
        try { raw = await getJson(item.url, { cache: "no-cache" }); } catch (e) { raw = null; }
      }
      done += 1;
      if (onProgress && done % 10 === 0) onProgress(done, targets.length);
      if (!raw) continue;
      const today = raw.today || {};
      const yest = raw.yesterday || {};
      const t = Array.isArray(raw.t) ? raw.t : [];
      const g = Array.isArray(raw.g) ? raw.g : [];
      const o = Array.isArray(raw.o) ? raw.o : [];
      const wcv = Array.isArray(raw.wc) ? raw.wc : [];
      const history = t.map((serial, i) => {
        const d = new Date(Date.UTC(1899, 11, 30) + serial * 864e5).toISOString().slice(0, 10);
        return { date: d, bfpd: g[i] == null ? null : g[i], bopd: o[i] == null ? null : o[i], wc: wcv[i] == null ? null : wcv[i] * 100 };
      });
      liveMap.set(item.name, {
        bfpd: today.bfpd == null ? null : Number(today.bfpd),
        bopd: today.bopd == null ? null : Number(today.bopd),
        wc: today.wc == null ? null : Number(today.wc) * 100,
        prevBopd: yest.bopd == null ? null : Number(yest.bopd),
        date: today.date || meta.todayDate || null,
        history,
      });
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return { liveMap, meta, total: targets.length };
}

async function load() {
  const app = $app();
  app.innerHTML = `<p class="loading">جارٍ تحميل البيانات…</p>`;
  let structure = null;
  try {
    structure = await getJson(HIS_URL + "?t=" + Date.now());
  } catch (e) {
    structure = null;
  }
  if (structure) {
    try {
      const { liveMap, meta, total } = await loadLive(structure, (d, t) => {
        app.innerHTML = `<p class="loading">بيجيب بيانات ${int(d)} من ${int(t)} بئر من التطبيق…</p>`;
      });
      DATA = structure;
      WELLS = buildWells(structure, liveMap);
      LIVE = { date: meta.todayDate || meta.lastUpdate || null, at: new Date(), source: "التطبيق الأصلي", wells: liveMap.size, total, stale: false };
      try { localStorage.setItem(SNAP_KEY, JSON.stringify({ at: Date.now(), live: { ...LIVE, at: LIVE.at.toISOString() }, structure, wells: Array.from(WELLS.entries()) })); } catch (e) {}
      return true;
    } catch (e) {
      /* فشل جلب المعدلات اللايف — نكمل بالهيكل نفسه */
      DATA = structure;
      WELLS = buildWells(structure, new Map());
      LIVE = { date: structure.meta && structure.meta.data_date, at: new Date(), source: "ملف البيانات", wells: 0, total: 0, stale: true };
      return true;
    }
  }
  try {
    const snap = JSON.parse(localStorage.getItem(SNAP_KEY) || "null");
    if (snap && snap.structure) {
      DATA = snap.structure;
      WELLS = new Map(snap.wells || []);
      LIVE = { ...(snap.live || {}), at: new Date(snap.at), stale: true };
      return true;
    }
  } catch (e) {}
  return false;
}

/* ---------- حسابات ---------- */
const W = (name) => WELLS.get(name);
const list = (key) => (DATA.groups[key] || []).map(W).filter(Boolean);
const LOCAL_T_KEY = "cpf2-local-transfer-v2";
const ALARM_KEY = "cpf2-alarm-v2";
function localTransfer() {
  try { return JSON.parse(localStorage.getItem(LOCAL_T_KEY) || "{}") || {}; } catch (e) { return {}; }
}
function setLocalTransfer(name, moved) {
  const map = localTransfer();
  map[name] = moved ? 1 : 0;
  try { localStorage.setItem(LOCAL_T_KEY, JSON.stringify(map)); } catch (e) {}
}
function alarmOn() {
  try { return localStorage.getItem(ALARM_KEY) !== "0"; } catch (e) { return true; }
}
function setAlarm(on) {
  try { localStorage.setItem(ALARM_KEY, on ? "1" : "0"); } catch (e) {}
}
function alarmSwitchHtml() {
  const on = alarmOn();
  return `<div class="alarm-switch" role="group" aria-label="الألارم تشغيل أو إيقاف">
    <span>الألارم</span>
    <button type="button" class="alarm-btn alarm-on${on ? " active" : ""}" data-alarm="1" aria-pressed="${on}">تشغيل</button>
    <button type="button" class="alarm-btn alarm-off${on ? "" : " active"}" data-alarm="0" aria-pressed="${!on}">إيقاف</button>
  </div>`;
}
const transferredSet = () => {
  const set = new Set(((DATA.transfer && DATA.transfer.transferred) || []).filter((t) => !t.returned_at).map((t) => t.name));
  const local = localTransfer();
  Object.keys(local).forEach((name) => { if (local[name]) set.add(name); else set.delete(name); });
  return set;
};
const isTransferred = (name) => transferredSet().has(name);
const producing = (w) => (w.bfpd || 0) > 0;

function totals(wells) {
  const prod = wells.filter(producing);
  const bfpd = prod.reduce((s, w) => s + (w.bfpd || 0), 0);
  const bopd = prod.reduce((s, w) => s + (w.bopd || 0), 0);
  const water = prod.reduce((s, w) => s + (w.water || 0), 0);
  return { all: wells.length, count: prod.length, stopped: wells.length - prod.length, bfpd, bopd, water, wc: bfpd ? (water / bfpd) * 100 : null };
}

const stationWells = () => list("station").filter((w) => !isTransferred(w.name));
const westWells = () => list("west").filter((w) => !isTransferred(w.name));
const eastAll = () => list("east");
const eastOnStation = () => eastAll().filter((w) => !isTransferred(w.name));
const onStation = () => [...stationWells(), ...westWells(), ...eastOnStation()];
const power = () => totals(onStation());
const allWells = () => list("all66");
const allTotals = () => totals(allWells());
const stoppedNames = () => onStation().filter((w) => !producing(w)).map((w) => w.name);
const rates = (t) => `جروس ${num(t.bfpd)} BFPD · صافي زيت ${num(t.bopd)} BOPD`;

/* ---------- واجهات مشتركة ---------- */
function wellBadge(w) {
  if (w.station === "CPF-3") return `<span class="badge badge-cpf3-gold">آبار 3</span>`;
  return `<span class="badge badge-cpf2">محطة 2</span>`;
}
function cmpClass(c) {
  if (!c) return "";
  if (c.includes("▲")) return "cmp-up";
  if (c.includes("▼")) return "cmp-down";
  return "cmp-flat";
}
function wellsTable(wells, opts) {
  opts = opts || {};
  if (!wells.length) return `<p class="empty">لا توجد آبار للعرض.</p>`;
  const rows = wells.map((w, i) => `<tr class="clickable${w.station === "CPF-3" ? " station-cpf3" : " station-cpf2"}" data-well="${esc(w.name)}">
      <td>${i + 1}</td>
      <td class="well">${esc(w.name)}${isTransferred(w.name) ? ' <span class="badge badge-transferred">متحول</span>' : ""}${!producing(w) ? ` <span class="stopped-lamp${alarmOn() ? " is-lit" : " is-off"}" role="status"><i aria-hidden="true"></i>واقف</span>` : ""}</td>
      ${opts.station ? `<td>${wellBadge(w)}</td>` : ""}
      <td class="num">${num(w.bfpd)}</td>
      <td class="num"><b>${num(w.bopd)}</b></td>
      <td class="num col-water">${num(w.water)}</td>
      <td class="num">${w.wc == null ? "—" : num(w.wc) + "%"}</td>
      <td class="col-cmp ${cmpClass(w.comparison)}">${esc(w.comparison || "—")}</td>
    </tr>`).join("");
  return `<div class="table-wrap"><table>
    <thead><tr><th>م</th><th>البئر</th>${opts.station ? "<th>المحطة</th>" : ""}
      <th class="num">الجروس BFPD</th><th class="num">صافي الزيت BOPD</th>
      <th class="num col-water">المياه</th><th class="num">الواتر كات</th><th class="col-cmp">المقارنة</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}
function totalsTable(rows) {
  return `<div class="table-wrap"><table>
    <thead><tr><th>البند</th><th class="num">الآبار</th><th class="num">الجروس BFPD</th><th class="num">صافي الزيت BOPD</th><th class="num">الواتر كات</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td class="well">${esc(r.label)}</td><td class="num">${int(r.t.count)} من ${int(r.t.all)}</td>
      <td class="num">${num(r.t.bfpd)}</td><td class="num"><b>${num(r.t.bopd)}</b></td><td class="num">${pct(r.t.wc)}</td></tr>`).join("")}</tbody></table></div>`;
}
function sectionCard(href, tone, title, sub, value, unit) {
  return `<a class="section-card tone-${tone}" href="${href}">
    <b>${esc(title)}</b><small>${esc(sub)}</small>
    ${value ? `<span class="section-card-val">${esc(value)} <i>${esc(unit || "")}</i></span>` : ""}</a>`;
}
function folderCard(route, tone, title, sub, count, unit) {
  return `<a class="folder-card tone-${tone}" href="#/${route}">
    <span class="folder-card-ico" aria-hidden="true">📁</span>
    <b>${esc(title)}</b><small>${esc(sub)}</small>
    <span class="folder-card-val">${esc(count)} <i>${esc(unit)}</i></span></a>`;
}
function folderHead(title, sub) {
  return `<p><a class="back" href="#/overview">← رجوع للرئيسية والفولدرات</a></p>
  <h2 class="section">📁 ${esc(title)}</h2>
  <p class="page-sub">${esc(sub)} · بيانات ${esc((DATA.meta && DATA.meta.data_date_ar) || "")} · التحديث من التطبيق الأصلي.</p>`;
}

/* ---------- الرئيسية ---------- */
function powerBlock() {
  const t = power();
  const full = allTotals();
  const st = totals(stationWells());
  const west = totals(westWells());
  const eastT = totals(eastAll());
  const stopped = stoppedNames();
  const deducted = full.count - t.count;
  const retained = full.bopd ? (t.bopd / full.bopd) * 100 : 100;
  const grossM3h = t.bfpd * M3_PER_BBL / 24;
  const oilM3h = t.bopd * M3_PER_BBL / 24;
  const row = (label, value, cls) => `<div class="power-row ${cls || ""}">
      <span class="power-row-label">${esc(label)}</span>
      <span class="power-row-rates">${esc(value)}</span></div>`;
  return `<section class="current-power is-after">
    <div class="alarm-bar">${alarmSwitchHtml()}</div>
    <div class="power-top">
      <div>
        <p class="current-power-kicker">القوة الحالية للمحطة</p>
        <h2>المحطة شغالة بعد التحويلات</h2>
      </div>
      <span class="power-deducted-badge">${int(deducted)} بئر مخصومة</span>
    </div>
    <div class="power-count"><b>${int(t.count)}</b><span>بئر شغالة</span></div>
    <div class="power-hourly">
      <div class="power-hourly-tile"><span>جروس المحطة في الساعة</span>
        <b>${num(grossM3h, 2)} م³/ساعة</b><small>${num(t.bfpd / 24)} برميل/ساعة</small></div>
      <div class="power-hourly-tile"><span>صافي الزيت في الساعة</span>
        <b>${num(oilM3h, 2)} م³/ساعة</b><small>${num(t.bopd / 24)} برميل/ساعة</small></div>
    </div>
    <div class="power-breakdown">
      ${row(`آبار محطة 2 الشغالة = ${int(st.count)} بئر`, rates(st), "power-row-station")}
      ${row(`آبار محطة 3 الشغالة الظاهرة على CPF2 = ${int(west.count)} بئر`, rates(west), "power-row-cpf3-head")}
      ${row(`West الشغالة على محطة 2 = ${int(west.count)} من ${int(west.all)} بئر`, rates(west), "power-row-west")}
      ${row(`East الـ${int(eastT.all)} متحولة على CPF3 — بياناتها مخفية`, `${int(eastT.all)} بئر · مفيش معدلات معروضة`, "power-row-east")}
      ${row(`قوة المحطة الشغالة = ${int(t.count)} بئر`, `${rates(t)} · ${num(t.bopd * BBL_PER_M3, 1)} م³ في 24 ساعة`, "power-row-total")}
    </div>
    <p class="power-stopped-line">الآبار الواقفة الظاهرة المخصومة من القوة (${int(stopped.length)}): ${stopped.length ? stopped.map(esc).join(" و") : "مفيش"} — جروسها وزيتها برّه القوة.</p>
    <p class="power-compact-line">East ${int(eastT.all)} على 3 · الواقفة الظاهرة ${int(stopped.length)} مخصومة من القوة · كامل القوة الشغالة ${int(full.count)} بئر · الحالي ${num(retained)}% من زيت كامل القوة</p>
    <p class="power-compact-line"><b>كل الآبار (محطة + CPF-3) = ${int(allTotals().all)} بئر</b> · الشغالة ${int(allTotals().count)} · جروس ${num(allTotals().bfpd)} BFPD · صافي زيت ${num(allTotals().bopd)} BOPD</p>
    <p class="power-compact-line">آخر تحديث من التطبيق: ${LIVE.at ? clock(LIVE.at) : "—"} · بيانات ${esc(arDate(LIVE.date))}${LIVE.stale ? " · نسخة محفوظة (الشبكة واقفة)" : ""}</p>
  </section>`;
}
function destinationCards() {
  const mk = (route, tone, title, wells, hidden) => {
    const t = totals(wells);
    const lit = wells.length > 0;
    const parts = [];
    if (hidden) parts.push(`${int(hidden)} بئر East متحولة على CPF3 — بياناتهم مخفية`);
    if (wells.length) parts.push(`${int(wells.length)} بئر متحولة ظاهرة · الشغالة ${int(t.count)} · زيت ${num(t.bopd)} BOPD · جروس ${num(t.bfpd)} BFPD`);
    return `<a class="destination-card ${tone} ${lit ? "is-lit" : "is-dim"}${lit && alarmOn() ? " alarm-lit" : ""}" href="#/${route}">
      <span class="destination-lamp" aria-hidden="true"></span>
      <span class="destination-text"><b>${esc(title)}</b>
      <small>${lit ? esc(parts.join(" · ")) : "فاضية — مفيش تحويل"}</small></span>
      <span class="destination-open" aria-hidden="true">افتح ‹</span></a>`;
  };
  const basins = basinsWells();
  return `<h3 class="sub home-sub">وجهات التحويل</h3>
  <div class="destination-grid" aria-label="صفحات وجهات التحويل">
    ${mk("station3", "dest-station3", "صفحة محطة 3", eastAll().filter((w) => isTransferred(w.name)), 0)}
    ${mk("tank-is140", "dest-tank", "صفحة تنكات IS-140", [], 0)}
    ${mk("tank-zs35", "dest-tank", "صفحة تنكات ZS-35", [], 0)}
    ${mk("basins", "dest-basins", "برتشن الأحواض", basins, 0)}
  </div>`;
}
function folderGrid() {
  const t = power();
  const is99 = totals(is99Wells());
  const fieldBlocks = (DATA.blocks && DATA.blocks.wells) || [];
  const fieldProd = fieldBlocks.filter((w) => (w.bfpd || 0) > 0).length;
  return `<h3 class="sub home-sub">فولدرات التطبيق</h3>
  <div class="folder-grid">
    ${folderCard("folder-station", "green", "شغل المحطة", "جميع الآبار وCPF2 ومحطة 3 وEast/West والتحميل وحساب الاحتياطي", int(t.count), "بئر شغالة")}
    ${folderCard("folder-tanks", "teal", "التنكات والأحواض", "IS-99 وIS-7 ومعدلات ومجموعات التنكات والأحواض وIS-140 وZS-35", int(is99.count), "على التنك")}
    ${folderCard("folder-field", "gold", "الحقل", "البلوكات ومعدلات انتاج الحقل وأفضل 30 وتوتال المتابعة", int(fieldProd), "بئر شغالة")}
  </div>`;
}
function viewOverview() {
  const t = power();
  const top = [...onStation()].filter(producing).sort((a, b) => (b.bopd || 0) - (a.bopd || 0)).slice(0, 8);
  const changes = onStation().filter(producing).map((w) => {
    const m = String(w.comparison || "").match(/-?[\d.]+/);
    return { w, d: m ? Math.abs(parseFloat(m[0])) : null };
  }).filter((x) => x.d !== null && x.d > 0).sort((a, b) => b.d - a.d).slice(0, 8);
  return `${powerBlock()}
  ${destinationCards()}
  ${window.LAYOUT === "b" ? "" : folderGrid()}
  <p class="note home-note">الدوس على أي فولدر يفتح اللي جواه. الأرقام بتتحدث لوحدها من التطبيق الأصلي كل مرة تفتح الصفحة أو تدوس تحديث.</p>
  <h3 class="sub">أعلى الآبار صافي زيت</h3>
  ${wellsTable(top, { station: true })}
  <h3 class="sub">أكبر التغيرات في صافي الزيت</h3>
  ${changes.length ? wellsTable(changes.map((x) => x.w), { station: true }) : `<p class="empty">لا تغيرات مسجلة.</p>`}`;
}

function directionState(dir) {
  const wells = dir === "east" ? eastAll() : list("west");
  const moved = wells.filter((w) => isTransferred(w.name)).length;
  return { dir, label: dir === "east" ? "East" : "West", total: wells.length, moved, active: wells.length - moved };
}
function transferButtons() {
  const card = (dir) => {
    const st = directionState(dir);
    const cls = st.moved === 0 ? "is-on" : st.active === 0 ? "is-moved" : "is-partial";
    const badge = st.moved === 0 ? `<span class="badge badge-onstation">على المحطة</span>`
      : st.active === 0 ? `<span class="badge badge-transferred">متحول كله</span>`
      : `<span class="badge badge-partial">جزء متحول</span>`;
    const status = `${int(st.active)} على المحطة من ${int(st.total)} — ${int(st.moved)} متحول برّه الجدول والحساب`;
    return `<div class="transfer-dir ${cls}" data-direction="${dir}">
      <div class="transfer-dir-head"><b>${st.label}</b>${badge}</div>
      <p class="transfer-dir-status">${status}</p>
      <div class="transfer-dir-actions">
        <button type="button" class="is-transfer" data-transfer-all="${dir}" data-to="1" ${st.active === 0 ? "disabled" : ""}>تحويل ${st.label} على 3</button>
        <button type="button" class="is-return" data-transfer-all="${dir}" data-to="0" ${st.moved === 0 ? "disabled" : ""}>رجوع ${st.label} على 2</button>
      </div></div>`;
  };
  return `<section class="all-transfer" aria-label="أزرار تحويل من 2 الى 3">
    <div class="all-transfer-head"><h3>تحويل من 2 الى 3</h3>
      <span>دوس «تحويل» الاتجاه يختفي من الجدول والحساب، و«رجوع» يرجّعه.</span></div>
    <div class="all-transfer-grid">${card("east")}${card("west")}</div>
    <p class="all-transfer-note">الأزرار دي بتغيّر على جهاز اللي داس بس (بتتحفظ في متصفحه) — مش بتكتب في الشيت ولا في البيانات.</p>
  </section>`;
}

/* ---------- جميع الآبار ---------- */
function viewAll() {
  const st = stationWells();
  const west = westWells();
  const east = eastAll();
  const hiddenEast = east.filter((w) => isTransferred(w.name));
  const t = power();
  return `<h2 class="section">جميع الآبار</h2>
  <p class="page-sub">قوة المحطة ${int(t.count)} بئر · جروس ${num(t.bfpd)} BFPD · صافي زيت ${num(t.bopd)} BOPD · بيانات ${esc(arDate(LIVE.date))}</p>
  ${totalsTable([
    { label: "آبار المحطة كلها (CPF2)", t: totals(st) },
    { label: "آبار CPF-3 على CPF2 (West)", t: totals(west) },
    { label: "East المتحولة على CPF3", t: totals(hiddenEast) },
    { label: "قوة المحطة الشغالة", t },
    { label: "كل الآبار (محطة + CPF-3)", t: allTotals() },
  ])}
  ${transferButtons()}
  <h3 class="sub">آبار محطة 2 (${int(st.length)})</h3>
  ${wellsTable([...st].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <h3 class="sub">آبار CPF-3 West على محطة 2 (${int(west.length)})</h3>
  ${wellsTable([...west].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <h3 class="sub">East المتحولة على CPF3 (${int(hiddenEast.length)}) — بياناتهم مخفية</h3>
  <p class="note">${hiddenEast.map((w) => esc(w.name)).join(" · ") || "مفيش"}</p>`;
}

/* ---------- آبار CPF2 ---------- */
function viewCpf2() {
  const st = stationWells();
  const srp = list("srp_panel");
  const is99 = is99Wells();
  const basins = basinsWells();
  return `<h2 class="section">آبار CPF2</h2>
  <p class="page-sub">المحطة ${int(st.length)} بئر · لوح SRP ${int(srp.length)} · تنكات IS-99 ${int(is99.length)} · الأحواض ${int(basins.length)} · بيانات ${esc(arDate(LIVE.date))}</p>
  <div class="unified-chips">
    <a class="unified-chip" href="#/cpf2">المحطة ${int(st.length)}</a>
    <a class="unified-chip" href="#/cpf2-srp">لوح SRP ${int(srp.length)}</a>
    <a class="unified-chip" href="#/tank-is99">تنكات IS-99 ${int(is99.length)}</a>
    <a class="unified-chip" href="#/basins">الأحواض ${int(basins.length)}</a>
  </div>
  ${totalsTable([{ label: "آبار المحطة الشغالة", t: totals(st) }, { label: "لوح SRP", t: totals(srp) }, { label: "تنكات IS-99", t: totals(is99) }, { label: "الأحواض", t: totals(basins) }])}
  <h3 class="sub">آبار المحطة (${int(st.length)})</h3>
  ${wellsTable([...st].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)), { station: true })}
  <h3 class="sub">لوح SRP (${int(srp.length)})</h3>
  ${wellsTable([...srp].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <h3 class="sub">تنكات IS-99 (${int(is99.length)})</h3>
  ${wellsTable([...is99].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <h3 class="sub">آبار على أحواض (${int(basins.length)})</h3>
  ${wellsTable([...basins].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}`;
}

/* ---------- محطة 3 ---------- */
function viewStation3() {
  const east = eastAll();
  const west = westWells();
  const moved = east.filter((w) => isTransferred(w.name));
  const stayed = east.filter((w) => !isTransferred(w.name));
  const log = (DATA.transfer && DATA.transfer.log) || [];
  return `<h2 class="section">صفحة محطة 3</h2>
  <p class="page-sub">East ${int(moved.length)} على CPF3 و${int(stayed.length)} على CPF2 · West ${int(west.length)} على CPF2 · بيانات ${esc(arDate(LIVE.date))}</p>
  ${transferButtons()}
  ${totalsTable([{ label: "East المتحولة على CPF3", t: totals(moved) }, { label: "East اللي على CPF2", t: totals(stayed) }, { label: "West على CPF2", t: totals(west) }])}
  <h3 class="sub">East على CPF3 (${int(moved.length)}) — ${int(totals(moved).count)} شغالة · زيت ${num(totals(moved).bopd)} BOPD · جروس ${num(totals(moved).bfpd)} BFPD</h3>
  ${wellsTable([...moved].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <h3 class="sub">East اللي لسه على CPF2 (${int(stayed.length)})</h3>
  ${wellsTable([...stayed].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <h3 class="sub">West على CPF2 (${int(west.length)})</h3>
  ${wellsTable([...west].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <h3 class="sub">سجل التحويل</h3>
  ${log.length ? `<div class="table-wrap"><table><thead><tr><th>البئر</th><th>الاتجاه</th><th>وقت التحويل</th><th>وقت الرجوع</th></tr></thead><tbody>
    ${log.slice(0, 60).map((l) => `<tr><td class="well">${esc(l.name || l.well || "")}</td><td>${esc(l.direction || "")}</td><td>${esc(l.transferred_at || "")}</td><td>${esc(l.returned_at || "—")}</td></tr>`).join("")}
  </tbody></table></div>` : `<p class="empty">مفيش سجل.</p>`}`;
}
function viewTransfer() {
  return `<h2 class="section">تحويل من 2 الى 3</h2>
  <p class="page-sub">حالة التحويل الافتراضية من الشيت · بيانات ${esc(arDate(LIVE.date))}</p>
  ${viewStation3()}`;
}

/* ---------- التنكات والأحواض ---------- */
function tankCalcHtml(title, wells, note) {
  const t = totals(wells);
  return `<h3 class="sub">${esc(title)}</h3>
  ${note ? `<p class="note">${esc(note)}</p>` : ""}
  ${totalsTable([{ label: title, t }])}
  ${wellsTable([...wells].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <form class="loading-form" data-tank-rate>
    <label class="loading-field"><span>معدل التنك M³</span>
      <input type="number" inputmode="decimal" min="0" step="any" data-m3 placeholder="اكتب المعدل" autocomplete="off">
      <small>متر مكعب — الحساب: BBL = (M³ × 24 × 6.2898 × Factor) ÷ الساعات</small></label>
    <label class="loading-field"><span>Factor</span>
      <input type="number" inputmode="decimal" min="0" step="any" data-factor value="1" autocomplete="off"><small>معامل التنك</small></label>
    <label class="loading-field"><span>الساعات</span>
      <input type="number" inputmode="decimal" min="0" step="any" data-hours value="24" autocomplete="off"><small>عدد الساعات</small></label>
    <output class="loading-barrels-output" data-tank-out aria-live="polite">— BBL</output>
  </form>`;
}
function viewTanks() {
  return `${folderHead("التنكات والأحواض", "IS-99 وIS-7 ومعدلات ومجموعات التنكات والأحواض وIS-140 وZS-35")}
  <div class="section-grid">
    ${sectionCard("#/tank-is99", "teal", `تنكات IS-99 (${int(is99Wells().length)})`, "آبار مجموعة IS-99 ومعدلاتها", num(totals(is99Wells()).bopd), "BOPD")}
    ${sectionCard("#/tank-is7", "teal", "تنكات IS-7", "آبار مجموعة IS-7 ومعدلاتها", "", "")}
    ${sectionCard("#/basins", "green", `آبار على أحواض (${int(basinsWells().length)})`, "الآبار اللي على حوض ومعدلاتها", num(totals(basinsWells()).bopd), "BOPD")}
    ${sectionCard("#/tank-groups", "teal", "معدلات التنكات (3)", "Group-7 وGroup-102 وGroup-zs-35", "", "")}
    ${sectionCard("#/named-tank-groups", "teal", `مجموعات التنكات (${int(((DATA.tankGroups || {}).groups || []).length)})`, "كل مجموعات التنكات بأسمائها", "", "")}
    ${sectionCard("#/tank-is140", "gold", "صفحة تنكات IS-140", "معدلات التنك وحسابه", "", "")}
    ${sectionCard("#/tank-zs35", "gold", "صفحة تنكات ZS-35", "معدلات التنك وحسابه", "", "")}
  </div>`;
}
function viewTankIs99() {
  return `${folderHead("تنكات IS-99", "آبار مجموعة IS-99")}
  ${tankCalcHtml("مجموعة تنكات IS-99", is99Wells(), "المجموعة من بيانات الموقع، والمعدلات من التطبيق الأصلي. IS-121 و IS-125 مضافين على المجموعة في التطبيق.")}`;
}
function viewTankIs7() {
  const wells = WELLS.get("IS-7") ? [WELLS.get("IS-7")] : [];
  return `${folderHead("تنكات IS-7", "آبار مجموعة IS-7")}
  ${wells.length ? tankCalcHtml("مجموعة تنكات IS-7", wells, "") : `<p class="empty">مفيش قائمة آبار للمجموعة دي في البيانات — صفحة حساب المعدل بس.</p>${tankCalcHtml("حساب معدل IS-7", [], "")}`}`;
}
function viewTank140() {
  return `${folderHead("صفحة تنكات IS-140", "حساب معدل تنك IS-140")}
  <p class="note">مجموعة IS-140 فاضية في البيانات (مفيش قائمة آبار) — الصفحة دي لحساب المعدل.</p>
  ${tankCalcHtml("حساب معدل IS-140", [], "")}`;
}
function viewTankZs35() {
  return `${folderHead("صفحة تنكات ZS-35", "حساب معدل تنك ZS-35")}
  <p class="note">مجموعة ZS-35 فاضية في البيانات (مفيش قائمة آبار) — الصفحة دي لحساب المعدل.</p>
  ${tankCalcHtml("حساب معدل ZS-35", [], "")}`;
}
function viewTankGroups() {
  const groups = [{ id: "group-7", name: "Group-7" }, { id: "group-102", name: "Group-102" }, { id: "group-zs-35", name: "Group-zs-35" }];
  return `${folderHead("معدلات التنكات (3)", "نفس صيغة تقرير المحطة: BBL = (M³ × 24 × 6.2898 × Factor) ÷ الساعات")}
  ${groups.map((g) => `<h3 class="sub">${esc(g.name)}</h3>${tankCalcHtml(g.name, [], "")}`).join("")}`;
}
function viewNamedTankGroups() {
  patchTankGroups();
  const groups = ((DATA.tankGroups || {}).groups || []);
  if (!groups.length) return `${folderHead("مجموعات التنكات", "")}<p class="empty">مفيش مجموعات في البيانات.</p>`;
  return `${folderHead(`مجموعات التنكات (${groups.length})`, "كل مجموعة بأسمائها وآبارها")}
  ${groups.map((g) => {
    const wells = (g.wells || []).map(W).filter(Boolean);
    return `<h3 class="sub">${esc(g.name || g.id)} (${int((g.wells || []).length)})</h3>
      ${g.note ? `<p class="note">${esc(g.note)}</p>` : ""}
      ${wells.length ? wellsTable([...wells].sort((a, b) => (b.bopd || 0) - (a.bopd || 0))) : `<p class="empty">مفيش قائمة آبار — صفحة حساب المعدل بس.</p>`}`;
  }).join("")}`;
}
function viewBasins() {
  const basins = basinsWells();
  return `${folderHead(`آبار على أحواض (${basins.length})`, "الآبار اللي بتشتغل على حوض — برّه قوة المحطة")}
  ${totalsTable([{ label: "آبار الأحواض", t: totals(basins) }])}
  ${wellsTable([...basins].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}`;
}

/* ---------- الحقل ---------- */
function viewFieldFolder() {
  const blocks = ((DATA.blocks || {}).wells || []);
  const prod = blocks.filter((w) => (w.bfpd || 0) > 0).length;
  return `${folderHead("الحقل", "البلوكات ومعدلات انتاج الحقل وأفضل 30 وتوتال المتابعة")}
  <div class="section-grid">
    ${sectionCard("#/blocks", "gold", `برتشن البلوكات (${int(new Set(blocks.map((b) => b.block)).size)})`, `${int(prod)} بئر شغالة في البلوكات`, num(blocks.reduce((s, w) => s + (w.bopd || 0), 0)), "BOPD")}
    ${sectionCard("#/top30", "green", "أفضل 30", "من التطبيق الأصلي", "", "")}
    ${sectionCard("#/follow", "teal", `توتال آبار المتابعة (${int(list("follow").length)})`, "آبار متابعة برّه قوة المحطة", num(totals(list("follow")).bopd), "BOPD")}
  </div>`;
}
function viewBlocks() {
  const blocks = ((DATA.blocks || {}).wells || []);
  if (!blocks.length) return `${folderHead("البلوكات", "")}<p class="empty">مفيش بيانات بلوكات.</p>`;
  const byBlock = new Map();
  blocks.forEach((w) => { const k = w.block || "—"; if (!byBlock.has(k)) byBlock.set(k, []); byBlock.get(k).push(w); });
  return `${folderHead(`برتشن البلوكات (${byBlock.size})`, `${int(blocks.length)} بئر في البلوكات · ${esc((DATA.blocks || {}).date_ar || "")}`)}
  ${[...byBlock.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([block, ws]) => {
    const prod = ws.filter((w) => (w.bfpd || 0) > 0);
    const bopd = prod.reduce((s, w) => s + (w.bopd || 0), 0);
    const bfpd = prod.reduce((s, w) => s + (w.bfpd || 0), 0);
    return `<h3 class="sub">بلوك ${esc(block)} — ${int(prod.length)} شغالة من ${int(ws.length)} · زيت ${num(bopd)} BOPD · جروس ${num(bfpd)} BFPD</h3>
    <div class="table-wrap"><table><thead><tr><th>البئر</th><th>الحالة</th><th class="num">الجروس</th><th class="num">الزيت</th><th class="num">الواتر كات</th></tr></thead><tbody>
    ${ws.map((w) => `<tr><td class="well">${esc(w.name)}</td><td>${esc(w.status || "—")}</td><td class="num">${num(w.bfpd)}</td><td class="num"><b>${num(w.bopd)}</b></td><td class="num">${w.wc == null ? "—" : num(w.wc) + "%"}</td></tr>`).join("")}
    </tbody></table></div>`;
  }).join("")}`;
}
function viewTop30() {
  const rows = DATA.top30 || [];
  return `${folderHead(`أفضل 30 (${rows.length})`, `من التطبيق الأصلي · ${esc((DATA.meta || {}).top30_date ? arDate(DATA.meta.top30_date) : "")}`)}
  <div class="table-wrap"><table><thead><tr><th>م</th><th>البئر</th><th>المحطة</th><th class="num">الجروس</th><th class="num">الزيت</th><th class="num">الواتر كات</th></tr></thead><tbody>
  ${rows.map((r) => `<tr class="clickable" data-well="${esc(r.local_name || r.name)}"><td>${int(r.rank)}</td><td class="well">${esc(r.local_name || r.name)}</td>
    <td>${esc(r.station || "")}</td><td class="num">${num(r.bfpd)}</td><td class="num"><b>${num(r.bopd)}</b></td><td class="num">${r.wc == null ? "—" : num(r.wc) + "%"}</td></tr>`).join("")}
  </tbody></table></div>`;
}
const FOLLOW_NAMES = ["IS-155","CS-18","CS-25","CS-24","CS-30","CS-34","CS-35","CS-50","CS-52","CS-53","IS-164","IS-56","IS-131","IS-7","IS-22","IS-404","IS-406","IS-407","IS-240","IS-241","IS-242","IS-243","IS-244","IS-413","IS-414","IS-415","ZS-45","IS-412","IS-121","IS-120","IS-99","IS-293","IS-152","IS-369","IS-373","IS-125","IS-102","IS-292","IS-401","IS-295","IS-375"];
const FOLLOW_CLOSED_NAMES = ["CS-22","CS-20","CS-21","CS-17","CS-19","CS-317","CS-318","CS-31","CS-27","CS-23","CS-28","CS-26","CS-29","CS-32","CS-33","CS-37","CS-38","CS-40","CS-41","CS-39","CS-54","CS-60","CS-58","CS-56","CS-57","CS-59","CS-55","CS-51","CS-346","CS-347","CS-348","CS-349","CS-350","CS-355","CS-351","CS-353","CS-357","CS-359","IS-130","IS-94","IS-11","IS-250","IS-158","IS-133","IS-84","IS-57","IS-85","IS-55","ZS-43","ZS-47","ZS-34","ZS-32","ZS-33","ZS-36"];
function followListWells() {
  return FOLLOW_NAMES.map((n) => W(n) || { name: n, station: "CPF2", bfpd: 0, bopd: 0, water: 0, wc: null, comparison: "—", status: "—", groups: [] });
}
function followClosedExtra() {
  const have = new Set(followListWells().map((w) => w.name));
  return FOLLOW_CLOSED_NAMES.filter((n) => !have.has(n)).map((n) => W(n) || { name: n, station: "CPF2", bfpd: 0, bopd: 0, water: 0, wc: null, comparison: "—", status: "مغلق", groups: [] });
}
function followRunning(w) {
  if (FOLLOW_CLOSED_NAMES.includes(w.name) && !(w.bfpd > 0)) return false;
  return w.status === "Producer" && Number(w.bfpd || 0) > 0;
}
function followTable(wells) {
  if (!wells.length) return `<p class="empty">مفيش آبار في القسم ده.</p>`;
  return `<div class="table-wrap"><table><thead><tr><th>م</th><th>البئر</th><th>الحالة</th><th class="num">الجروس</th><th class="num">الزيت</th></tr></thead><tbody>
    ${wells.map((w, i) => `<tr class="clickable" data-well="${esc(w.name)}"><td>${i + 1}</td>
      <td class="well">${esc(w.name)}</td>
      <td>${followRunning(w) ? '<span class="badge badge-running">شغال</span>' : '<span class="stopped-lamp is-lit"><i aria-hidden="true"></i>واقف</span>'}</td>
      <td class="num">${num(w.bfpd)}</td><td class="num"><b>${num(w.bopd)}</b></td></tr>`).join("")}
  </tbody></table></div>`;
}
function viewFollow() {
  const list = followListWells();
  const closed = followClosedExtra();
  const all = [...list, ...closed];
  const running = all.filter(followRunning);
  const stopped = all.filter((w) => !followRunning(w));
  const tRun = totals(running);
  const tAll = totals(all);
  return `${folderHead(`توتال آبار المتابعة (${int(list.length)})`, "قائمة واحدة من غير تصنيف تنكات ولا أحواض · آبار المتابعة برّه قوة المحطة")}
  ${totalsTable([
    { label: "آبار المتابعة الشغالة", t: tRun },
    { label: "آبار المتابعة كلها (مع المغلقة)", t: tAll },
  ])}
  <p class="note">آبار المتابعة ${int(list.length)} في القائمة، ${int(running.filter((w) => list.some((x) => x.name === w.name)).length)} شغالة، و${int(stopped.length)} واقفة/مغلقة (منهم ${int(closed.length)} بئر مغلق مش في بيانات المعدلات الحالية). IS-7 وIS-121 ضمن القائمة زي موقعه.</p>
  <h3 class="sub">آبار المتابعة (${int(list.length)})</h3>
  ${followTable([...list].sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}
  <h3 class="sub">الآبار المغلقة — ${int(closed.length)} بئر</h3>
  ${followTable(closed)}`;
}

/* ---------- البحث ---------- */
function viewSearch() {
  return `${folderHead("بحث عن بئر", "اكتب اسم البئر أو رقمه — CS-25 أو CSS-25 أو 25")}
  <form class="loading-form" id="search-form">
    <label class="loading-field"><span>اسم أو رقم البئر</span>
      <input id="search-input" type="search" placeholder="مثال: CS-25 أو 25" autocomplete="off" autofocus>
      <small>البحث بيشتغل على كل الآبار: المحطة وCPF-3 والمتابعة</small></label>
  </form>
  <div id="search-results"></div>`;
}
function runSearch(q) {
  const box = document.getElementById("search-results");
  if (!box) return;
  const term = String(q || "").trim().toUpperCase();
  if (!term) { box.innerHTML = `<p class="empty">اكتب حاجة الأول.</p>`; return; }
  const all = Array.from(WELLS.values());
  const hits = all.filter((w) => {
    const n = w.name.toUpperCase();
    const digits = n.replace(/[^0-9]/g, "");
    return n.includes(term) || (term.replace(/[^0-9]/g, "") && digits === term.replace(/[^0-9]/g, "")) || appNames(w.name).some((a) => a.toUpperCase().includes(term));
  });
  box.innerHTML = hits.length
    ? `<p class="page-sub">${hits.length} نتيجة</p>${wellsTable(hits.sort((a, b) => (b.bopd || 0) - (a.bopd || 0)), { station: true })}`
    : `<p class="empty">مفيش بئر بالاسم أو الرقم ده.</p>`;
}

/* ---------- صفحة البئر ---------- */
function sparkline(history) {
  const pts = (history || []).filter((h) => h.bopd != null).slice(-30);
  if (pts.length < 2) return "";
  const max = Math.max(...pts.map((p) => p.bopd), 1);
  const w = 320, h = 90;
  const step = w / (pts.length - 1);
  const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(h - (p.bopd / max) * (h - 8) - 4).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="تاريخ صافي الزيت">
    <path d="${d}" fill="none" stroke="#0b6b3a" stroke-width="2.5" stroke-linejoin="round"/>
  </svg>
  <p class="note">آخر ${pts.length} قراءة · أعلى قيمة ${num(max)} BOPD</p>`;
}
function viewWell(name) {
  const w = WELLS.get(name) || WELLS.get(appNames(name).find((n) => WELLS.has(n)) || "");
  if (!w) return `${folderHead("بئر", "")}<p class="empty">مفيش بئر بالاسم ده.</p>`;
  const tile = (label, value, unit) => `<div class="stat-tile"><span>${esc(label)}</span><b>${esc(value)}</b><small>${esc(unit || "")}</small></div>`;
  return `<p><a class="back" href="#/all">← رجوع للآبار</a></p>
  <section class="well-hero">
    <div class="well-hero-top">
      <span class="badge badge-cpf2">${esc(w.station || "")}</span>
      ${w.status ? `<span class="badge badge-running">${esc(w.status)}</span>` : ""}
      ${isTransferred(w.name) ? `<span class="badge badge-transferred">متحول</span>` : ""}
      <h2>${esc(w.name)}</h2>
    </div>
    <p class="well-hero-sub">بيانات ${esc(arDate(w.date || LIVE.date))} — ${esc(w.groups && w.groups.length ? w.groups.join(" · ") : "آبار المحطة")}</p>
    <div class="well-hero-num"><b>${num(w.bopd)}</b> <i>BOPD</i> <span>صافي زيت</span></div>
  </section>
  <div class="stat-grid">
    ${tile("صافي الزيت", num(w.bopd), "BOPD")}
    ${tile("الجروس", num(w.bfpd), "BFPD")}
    ${tile("الواتر كات", w.wc == null ? "—" : num(w.wc) + "%", "")}
    ${tile("المياه", num(w.water), "برميل/يوم")}
    ${tile("سيكل البخار", num(w.steam, 0), "برميل")}
    ${tile("الحرارة", num(w.temp, 0), "°C")}
  </div>
  <div class="table-wrap"><table><tbody>
    <tr><td class="well">المقارنة بصافي الزيت</td><td class="${cmpClass(w.comparison)}">${esc(w.comparison || "—")}</td></tr>
    <tr><td class="well">DFL</td><td class="num">${num(w.dfl)}</td></tr>
    <tr><td class="well">المصدر</td><td>${w.live ? "التطبيق الأصلي (لايف)" : "ملف البيانات"}</td></tr>
  </tbody></table></div>
  <h3 class="sub">تاريخ صافي الزيت</h3>
  ${sparkline(w.history)}`;
}

/* ---------- التحميل ---------- */
const LOAD_KEY = "cpf2-loading-inputs-v1";
function loadInputs() {
  try { return JSON.parse(localStorage.getItem(LOAD_KEY) || "{}") || {}; } catch (e) { return {}; }
}
function saveInputs(v) {
  try { localStorage.setItem(LOAD_KEY, JSON.stringify(v)); } catch (e) {}
}
function fullPowerTotals() {
  return totals([...list("station"), ...list("west"), ...list("east")]);
}
function oilM3PerDay(t) { return (t.bopd || 0) * M3_PER_BBL; }
function gaugeHtml(full, after, loaded) {
  const power = oilM3PerDay(after);
  const has = loaded !== null && !Number.isNaN(loaded);
  const diff = has ? loaded - power : 0;
  const state = !has ? "waiting" : Math.abs(diff) < 0.05 ? "equal" : diff > 0 ? "over" : "under";
  const color = state === "over" ? "#b42318" : state === "equal" ? "#c98a1b" : state === "under" ? "#1a9e6b" : "#63755f";
  const label = state === "waiting" ? "فاضي" : state === "equal" ? "مساوي" : state === "over" ? "زيادة" : "نقص";
  const remain = power - (has ? loaded : 0);
  const hours = has && loaded > 0 && power > 0 ? loaded / (power / 24) : null;
  const bbl = has ? loaded * BBL_PER_M3 : null;
  return `<section class="load-digital" aria-label="مؤشر التحميل">
    <div class="load-digital-head">
      <span>إجمالي التحميل</span>
      <span class="load-state is-${state}" style="background:${color}1a;color:${color};border-color:${color}55">${label}</span>
    </div>
    <div class="load-big"><b>${has ? num(loaded) : "—"}</b><i>م³</i></div>
    <div class="load-big-sub">${bbl === null ? "—" : num(bbl) + " برميل"} · بيتحسب ×6.2898</div>
    <div class="load-digital-grid">
      <div class="load-cell"><span>قوة المحطة الحالية</span><b>${num(power, 2)} م³</b><small>${int(after.count)} بئر شغالة · 24 ساعة</small></div>
      <div class="load-cell"><span>${diff >= 0 ? "المتبقي" : "الزيادة"}</span>
        <b style="color:${color}">${has ? num(Math.abs(diff), 2) + " م³" : "—"}</b>
        <small>${has ? num(Math.abs(diff) * BBL_PER_M3) + " برميل" : "اكتب التحميل"}</small></div>
      <div class="load-cell"><span>زمن التحميل</span><b>${hours === null ? "—" : num(hours)}</b><small>ساعة على القوة الحالية</small></div>
      <div class="load-cell"><span>بكامل القوة</span><b>${num(oilM3PerDay(full), 2)} م³</b><small>${int(full.count)} بئر شغالة</small></div>
    </div>
    <p class="load-status" style="color:${color}">${state === "waiting" ? "اكتب إجمالي التحميل عشان المؤشر يتحرك"
      : state === "equal" ? "التحميل مساوي لقوة المحطة الحالية والمتبقي صفر"
      : state === "over" ? `تنبيه: التحميل أعلى من قوة المحطة الحالية بـ${num(diff)} م³`
      : `قوة المحطة الحالية أعلى من التحميل، المتبقي ${num(remain)} م³`}</p>
  </section>`;
}
function trucksHtml(full, after) {
  const row = (label, t) => {
    const oil = oilM3PerDay(t);
    return `<div class="trucks-row"><b>${esc(label)}</b>
      <span>عربية 60 م³: <b>${num(oil / 60, 1)}</b></span>
      <span>عربية 55 م³: <b>${num(oil / 55, 1)}</b></span></div>`;
  };
  return `<section class="trucks-box" aria-label="قوة المحطة كام عربية">
    <div class="load-scenario-head"><h3>قوة المحطة كام عربية؟</h3>
      <span>من صافي الزيت — عربية 60 متر وعربية 55 متر</span></div>
    ${row("الوضع الحالي", after)}
    ${row("بكامل قوتها", full)}
    <p class="tank-meta">الحساب من صافي الزيت في 24 ساعة، وبيتغير مع معدلات صافي الزيت والتحويلات.</p>
  </section>`;
}
function viewLoading() {
  const inputs = loadInputs();
  const loaded = inputs.loaded_m3 === "" || inputs.loaded_m3 === undefined ? null : parseFloat(inputs.loaded_m3);
  const full = fullPowerTotals();
  const after = power();
  return `${folderHead("صفحة التحميل", "إجمالي التحميل بالمتر والمتبقي")}
  <div id="loading-gauge">${gaugeHtml(full, after, loaded)}</div>
  ${trucksHtml(full, after)}
  <form class="loading-form" id="loading-form">
    <label class="loading-field"><span>إجمالي التحميل بالمتر</span>
      <input id="loading-m3" type="number" inputmode="decimal" min="0" step="any" placeholder="اكتب المتر" value="${inputs.loaded_m3 ? esc(inputs.loaded_m3) : ""}" autocomplete="off">
      <small>متر مكعب م³ — فاضية افتراضيًا وقابلة للتعديل</small></label>
    <label class="loading-field loading-barrels-field"><span>إجمالي التحميل بالبراميل</span>
      <output id="loading-barrels" class="loading-barrels-output" aria-live="polite">${loaded ? num(loaded * BBL_PER_M3) : "—"}</output>
      <small>برميل — بيتحسب لوحده ×6.2898</small></label>
    <label class="loading-field"><span>العينة قبل التحميل</span>
      <input id="sample-before-loading" type="number" inputmode="decimal" min="0" step="any" placeholder="مثال: 2٪" value="${inputs.sample_before_loading ? esc(inputs.sample_before_loading) : ""}" autocomplete="off">
      <small>بالنسبة المئوية ٪ — فاضية افتراضيًا</small></label>
    <button type="button" class="loading-clear" id="loading-clear">مسح الإدخال</button>
  </form>
  <div id="loading-results">${loadingResultsHtml(full, after, inputs, loaded)}</div>
  ${powerBlock()}
  <p class="note">إجمالي التحميل بالمتر فاضي افتراضيًا واكتبه بنفسك، وخانة البراميل بتتحسب ×6.2898 فورًا، والعينة بالنسبة المئوية فاضية افتراضيًا. الحسابين بيتحسبوا من بيانات ${esc(arDate(LIVE.date))} وبيتحدثوا مع كل تحديث: الأول المحطة بكامل قوة آبارها، والتاني بعد التحويلات الحالية. الإدخالات محلية على الجهاز بس.</p>`;
}
function loadingResultsHtml(full, after, inputs, loaded) {
  const power = oilM3PerDay(after);
  const has = loaded !== null && !Number.isNaN(loaded);
  const diff = has ? loaded - power : 0;
  const alerts = [];
  if (has && Math.abs(diff) >= 0.05) {
    alerts.push(diff > 0
      ? `<p class="load-alert is-over">التحميل أعلى من قوة المحطة الحالية بـ${num(diff)} م³ (${num(diff * BBL_PER_M3)} برميل).</p>`
      : `<p class="load-alert is-under">المتبقي على قوة المحطة الحالية ${num(-diff)} م³ (${num(-diff * BBL_PER_M3)} برميل).</p>`);
  }
  const scenario = (label, t, cls) => {
    const oil = oilM3PerDay(t);
    const remain = has ? oil - loaded : null;
    const hours = has && loaded > 0 && oil > 0 ? loaded / (oil / 24) : null;
    return `<section class="load-scenario-block ${cls}">
      <h3>${esc(label)}</h3>
      <div class="stat-grid">
        <div class="stat-tile"><span>الآبار الشغالة</span><b>${int(t.count)}</b><small>بئر</small></div>
        <div class="stat-tile"><span>صافي الزيت في 24 ساعة</span><b>${num(oil, 2)}</b><small>م³ · ${num(t.bopd)} BOPD</small></div>
        <div class="stat-tile"><span>المتبقي</span><b>${remain === null ? "—" : num(remain)}</b><small>م³</small></div>
        <div class="stat-tile"><span>زمن التحميل</span><b>${hours === null ? "—" : num(hours)}</b><small>ساعة</small></div>
      </div></section>`;
  };
  const sample = String(inputs.sample_before_loading || "").trim();
  return `${alerts.join("")}
    ${scenario("المحطة بكامل قوتها", full, "is-full")}
    ${scenario("المحطة بعد التحويلات", after, "is-after")}
    <section class="load-sample"><h3>العينة قبل التحميل</h3>
      <p class="note">${sample ? `العينة المسجلة: ${esc(sample)}٪` : "مفيش عينة مسجلة — الخانة فوق فاضية."}</p></section>`;
}
function loadingCalc() {
  const input = document.getElementById("loading-m3");
  const sampleEl = document.getElementById("sample-before-loading");
  const out = document.getElementById("loading-barrels");
  if (!input || !out) return;
  const loaded = input.value === "" ? null : parseFloat(input.value);
  saveInputs({ loaded_m3: input.value, sample_before_loading: sampleEl ? sampleEl.value : "" });
  out.textContent = loaded !== null && !Number.isNaN(loaded) ? num(loaded * BBL_PER_M3) : "—";
  const full = fullPowerTotals();
  const after = power();
  const g = document.getElementById("loading-gauge");
  if (g) g.innerHTML = gaugeHtml(full, after, loaded);
  const res = document.getElementById("loading-results");
  if (res) res.innerHTML = loadingResultsHtml(full, after, loadInputs(), loaded);
}

/* ---------- حساب الاحتياطي ---------- */
function viewReserve() {
  const t = power();
  const gross = t.bfpd * M3_PER_BBL / 24;
  const net = t.bopd * M3_PER_BBL / 24;
  const f = (id, label, unit, value) => `<label class="loading-field"><span>${esc(label)}</span>
    <input id="reserve-${id}" data-reserve-field="${id}" type="number" inputmode="decimal" min="0" step="any" autocomplete="off" value="${value == null ? "" : value}">
    <small>${esc(unit)}</small></label>`;
  return `${folderHead("حساب الاحتياطي", "مقاسات الاستورج وبلوف التريتينج والمأخوذ من الاحتياطي")}
  <p class="note">الجروس وصافي الزيت جايين من قوة محطة CPF2 الحالية (${int(t.count)} بئر شغالة: جروس ${num(gross, 2)} م³/ساعة وصافي زيت ${num(net, 2)} م³/ساعة)، وبيتغيروا مع كل تحديث.</p>
  <form class="reserve-form" id="reserve-form">
    ${f("before", "مقاس الاستورج قبل التحميل", "متر مكعب م³")}
    ${f("afterLoading", "مقاس الاستورج بعد التحميل", "متر مكعب م³")}
    ${f("afterRaise", "مقاس الاستورج بعد الرفع", "متر مكعب م³")}
    ${f("hours", "عدد ساعات الرفع / الرمي", "ساعة")}
    ${f("gross", "الجروس في الساعة بالمتر المكعب", "م³/ساعة — من CPF2", num(gross, 2))}
    ${f("net", "صافي الزيت في الساعة بالمتر المكعب", "م³/ساعة — من CPF2", num(net, 2))}
    ${f("valveBefore", "بلف زيت التريتينج قبل", "مستوى البلف")}
    ${f("valveAfter", "بلف زيت التريتينج بعد", "مستوى البلف")}
    <div class="reserve-actions"><button type="button" class="reserve-btn reserve-btn-cpf2" id="reserve-cpf2">حدّث من CPF2</button>
      <button type="button" class="reserve-btn reserve-btn-clear" id="reserve-clear">مسح / تصفير</button></div>
  </form>
  <div id="reserve-results"></div>
  <p class="note">الحساب: التحميل = مقاس قبل − مقاس بعد التحميل، ورفع الاستورج = مقاس بعد الرفع − مقاس بعد التحميل، وإنتاج الجروس = الجروس × ساعات الرفع، والمأخوذ من الاحتياطي = رفع الاستورج − إنتاج الجروس.</p>`;
}
function reserveCalc() {
  const box = document.getElementById("reserve-results");
  if (!box) return;
  const v = (id) => { const el = document.getElementById("reserve-" + id); return el && el.value !== "" ? parseFloat(el.value) : null; };
  const before = v("before"), afterLoading = v("afterLoading"), afterRaise = v("afterRaise"), hours = v("hours"), gross = v("gross"), net = v("net");
  if ([before, afterLoading, afterRaise, hours, gross].some((x) => x === null)) { box.innerHTML = `<p class="empty">كمّل الخانات المطلوبة (قبل، بعد التحميل، بعد الرفع، الساعات، الجروس).</p>`; return; }
  const loading = before - afterLoading;
  const raised = afterRaise - afterLoading;
  const grossProduced = gross * hours;
  const taken = raised - grossProduced;
  const netHours = net ? taken / net : null;
  const hh = netHours == null ? "—" : `${Math.floor(Math.abs(netHours))}:${String(Math.round((Math.abs(netHours) % 1) * 60)).padStart(2, "0")}`;
  box.innerHTML = `<div class="stat-grid">
    <div class="stat-tile"><span>التحميل</span><b>${num(loading)}</b><small>م³</small></div>
    <div class="stat-tile"><span>رفع الاستورج</span><b>${num(raised)}</b><small>م³</small></div>
    <div class="stat-tile"><span>إنتاج الجروس</span><b>${num(grossProduced)}</b><small>م³</small></div>
    <div class="stat-tile"><span>المأخوذ من الاحتياطي</span><b>${num(taken)}</b><small>م³</small></div>
    <div class="stat-tile"><span>زمن تعويض المأخوذ</span><b>${hh}</b><small>ساعة:دقيقة</small></div>
  </div>`;
}

/* ---------- فولدر شغل المحطة ---------- */
function viewFolderStation() {
  const t = power();
  return `${folderHead("شغل المحطة", "آبار المحطة والتحويلات والتحميل وحساب الاحتياطي")}
  <div class="section-grid">
    ${sectionCard("#/all", "green", `جميع الآبار (${int(allTotals().count)})`, `${int(allTotals().count)} شغالة · ${int(allTotals().all)} كل الآبار · قوة المحطة ${int(t.count)} بئر`, num(t.bopd), "BOPD")}
    ${sectionCard("#/cpf2", "green", "آبار CPF2", "المحطة ولوح SRP وتنكات IS-99 والأحواض", num(totals(stationWells()).bopd), "BOPD")}
    ${sectionCard("#/station3", "gold", `محطة 3 (${int(eastAll().length)})`, `East ${int(eastAll().length - eastOnStation().length)} على CPF3 و${int(eastOnStation().length)} على CPF2`, num(totals(eastAll()).bopd), "BOPD")}
    ${sectionCard("#/transfer", "gold", "تحويل من 2 الى 3", "حالة التحويل وسجلها", "", "")}
    ${sectionCard("#/loading", "green", "التحميل", "إجمالي التحميل بالمتر والمتبقي", num(t.bopd * M3_PER_BBL / 24, 2), "م³/ساعة")}
    ${sectionCard("#/reserve", "teal", "حساب الاحتياطي", "الاستورج وبلوف التريتينج", "", "")}
  </div>`;
}

/* ---------- الراوتر ---------- */
const ROUTES = {
  overview: viewOverview,
  all: viewAll,
  cpf2: viewCpf2,
  "cpf2-srp": () => `${folderHead("لوح SRP", "")}${wellsTable(list("srp_panel").sort((a, b) => (b.bopd || 0) - (a.bopd || 0)))}`,
  station3: viewStation3,
  transfer: viewTransfer,
  tanks: viewTanks,
  "folder-station": viewFolderStation,
  "folder-tanks": viewTanks,
  "folder-field": viewFieldFolder,
  "tank-is99": viewTankIs99,
  "tank-is7": viewTankIs7,
  "tank-is140": viewTank140,
  "tank-zs35": viewTankZs35,
  "tank-groups": viewTankGroups,
  "named-tank-groups": viewNamedTankGroups,
  basins: viewBasins,
  blocks: viewBlocks,
  top30: viewTop30,
  follow: viewFollow,
  loading: viewLoading,
  reserve: viewReserve,
  search: viewSearch,
};

function closeMore() {
  const sheet = document.getElementById("more-sheet");
  const btn = document.getElementById("more-btn");
  if (sheet) sheet.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function bind() {
  document.querySelectorAll("#app tr[data-well]").forEach((tr) => {
    tr.addEventListener("click", () => { location.hash = "#/well/" + encodeURIComponent(tr.dataset.well); });
  });
  document.querySelectorAll("[data-transfer-all]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dir = btn.dataset.transferAll;
      const to = btn.dataset.to === "1";
      const wells = dir === "east" ? eastAll() : list("west");
      wells.forEach((w) => setLocalTransfer(w.name, to));
      render();
    });
  });
  document.querySelectorAll("[data-alarm]").forEach((btn) => {
    btn.addEventListener("click", () => { setAlarm(btn.dataset.alarm === "1"); render(); });
  });
  const sform = document.getElementById("search-form");
  if (sform) {
    const input = document.getElementById("search-input");
    sform.addEventListener("submit", (e) => e.preventDefault());
    input.addEventListener("input", () => runSearch(input.value));
    runSearch(input.value);
  }
  const lform = document.getElementById("loading-form");
  if (lform) {
    document.getElementById("loading-m3").addEventListener("input", loadingCalc);
    const sampleEl = document.getElementById("sample-before-loading");
    if (sampleEl) sampleEl.addEventListener("input", loadingCalc);
    document.getElementById("loading-clear").addEventListener("click", () => {
      document.getElementById("loading-m3").value = "";
      const sEl = document.getElementById("sample-before-loading"); if (sEl) sEl.value = "";
      loadingCalc();
    });
    loadingCalc();
  }
  const rform = document.getElementById("reserve-form");
  if (rform) {
    rform.addEventListener("input", reserveCalc);
    document.getElementById("reserve-cpf2").addEventListener("click", () => {
      const t = power();
      document.getElementById("reserve-gross").value = (t.bfpd * M3_PER_BBL / 24).toFixed(2);
      document.getElementById("reserve-net").value = (t.bopd * M3_PER_BBL / 24).toFixed(2);
      reserveCalc();
    });
    document.getElementById("reserve-clear").addEventListener("click", () => {
      rform.querySelectorAll("input").forEach((i) => { i.value = ""; });
      reserveCalc();
    });
    reserveCalc();
  }
  document.querySelectorAll("[data-tank-rate]").forEach((form) => {
    const calc = () => {
      const m3 = parseFloat(form.querySelector("[data-m3]").value);
      const factor = parseFloat(form.querySelector("[data-factor]").value) || 1;
      const hours = parseFloat(form.querySelector("[data-hours]").value) || 24;
      const out = form.querySelector("[data-tank-out]");
      if (!m3 || m3 <= 0) { out.textContent = "— BBL"; return; }
      out.textContent = `${num((m3 * 24 * BBL_PER_M3 * factor) / hours)} BBL`;
    };
    form.addEventListener("input", calc);
    calc();
  });
}

function render() {
  if (!DATA) return;
  applyLocalPatches();
  const hash = location.hash.replace(/^#\/?/, "") || "overview";
  const [route, arg] = hash.split("/");
  document.querySelectorAll("#tabs a, #bottom-nav a, .more-grid a[data-route]").forEach((a) => {
    a.classList.toggle("active", a.dataset.route === route);
  });
  const moreBtn = document.getElementById("more-btn");
  if (moreBtn) moreBtn.classList.toggle("active", ["folder-station", "folder-tanks", "folder-field", "top30", "cpf2", "cpf2-srp", "station3", "tank-is140", "tank-zs35", "tank-is99", "tank-is7", "basins", "loading", "reserve", "tank-groups", "blocks", "named-tank-groups", "follow", "transfer", "tanks"].includes(route));
  const backBtn = document.getElementById("back-btn");
  if (backBtn) backBtn.hidden = route === "overview";
  closeMore();
  $app().innerHTML = route === "well"
    ? viewWell(decodeURIComponent(arg || ""))
    : (ROUTES[route] || viewOverview)();
  bind();
  window.scrollTo({ top: 0 });
}

function headerInfo() {
  const d = document.getElementById("data-date");
  if (d) d.textContent = `📅 تاريخ البيانات: ${arDate(LIVE.date)}`;
  const s = document.getElementById("source-note");
  if (s) s.textContent = LIVE.stale
    ? `نسخة محفوظة — آخر تحديث ${LIVE.at ? clock(LIVE.at) : "—"}. افتح الصفحة تاني لما الشبكة ترجع.`
    : `المعدلات لايف من التطبيق الأصلي · ${int(LIVE.wells)} بئر اتقرأ · آخر تحديث ${LIVE.at ? clock(LIVE.at) : "—"}`;
  const c = document.getElementById("counting-note");
  if (c) c.textContent = "قوة المحطة = آبار المحطة الشغالة + آبار CPF-3 West الشغالة على CPF2، بعد خصم الواقفة واستبعاد East المتحولة. «كل الآبار» = المحطة + CPF-3 (68 بئر) ومش قوة المحطة.";
}

async function boot() {
  const ok = await load();
  if (!ok) {
    $app().innerHTML = `<p class="empty">مش قادر أجيب البيانات ولا فيه نسخة محفوظة. جرّب تحديث لما الشبكة ترجع.</p>`;
    return;
  }
  headerInfo();
  render();
}

document.addEventListener("DOMContentLoaded", () => {
  boot();
  document.getElementById("refresh").addEventListener("click", async () => {
    try {
      if ("caches" in window) { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); }
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    } catch (e) {}
    await boot();
  });
  document.getElementById("back-btn").addEventListener("click", () => history.back());
  const moreBtn = document.getElementById("more-btn");
  const sheet = document.getElementById("more-sheet");
  if (moreBtn && sheet) {
    moreBtn.addEventListener("click", () => {
      sheet.hidden = !sheet.hidden;
      moreBtn.setAttribute("aria-expanded", String(!sheet.hidden));
    });
    document.getElementById("more-close").addEventListener("click", closeMore);
    document.getElementById("more-backdrop").addEventListener("click", closeMore);
  }
  window.addEventListener("hashchange", render);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
});

