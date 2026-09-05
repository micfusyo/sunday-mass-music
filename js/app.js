'use strict';

/* =====================================================================
 * 主日彌撒歌曲播放程式
 * - 資料來源：主教團禮儀及聖事委員會聖樂組 甲/乙/丙年主日彌撒選曲參考曲目
 * - 曲目檔案：由使用者上傳 PDF（預覽）與 MusicXML（播放），存於 library/uploads/<id>/
 * ===================================================================== */

const $ = (id) => document.getElementById(id);
// 純函式（esc／degreeOf／fifthsToPc／ocrTokensToJianpu）由 js/utils.js 提供（Node 測試共用）
const { esc, degreeOf, fifthsToPc, ocrTokensToJianpu, bi, sundayNameEn, cycleEn } = MusicUtils;

const INSTRUMENTS = [
  { id: 'auto',  name: '依譜面指示（無則用管風琴） Follow score (organ if unspecified)', program: null },
  { id: 'organ', name: '管風琴（教堂） Church Organ',  program: 19 },
  { id: 'piano', name: '鋼琴 Piano',            program: 0 },
  { id: 'flute', name: '長笛 Flute',            program: 73 },
  { id: 'violin',name: '小提琴 Violin',          program: 40 },
  { id: 'cello', name: '大提琴 Cello',          program: 42 },
  { id: 'harp',  name: '豎琴 Harp',            program: 46 },
  { id: 'trumpet',name: '小號 Trumpet',           program: 56 },
  { id: 'voice', name: '人聲（合唱） Voice (Choir)',     program: 52 },
  { id: 'marimba',name: '木琴 Marimba',           program: 12 },
];
const instrumentById = (id) => INSTRUMENTS.find((i) => i.id === id) || INSTRUMENTS[0];

/* ---------- 狀態 ---------- */
const state = {
  lib: null,
  idx: null,
  year: null,      // 甲年 / 乙年 / 丙年 / 所有主日彌撒曲目
  sunday: null,    // sunday object
  song: null,      // {title, pdf, years}
  songId: null,    // sha1(pdf) 12 hex
  uploads: {},     // songId -> { pdf: {name,size}?, musicxml: {name,size}? }
  settings: null,
  detectedProgram: null, // 從 MusicXML 讀到的 midi-program
  convXml: null,   // 轉譜工具最近產生的 MusicXML 文字
  previewXml: null,// 轉譜工具產生的、尚未儲存的 MusicXML（播放頁預覽用）
  playlistSel: {}, // songId -> {song, id, year, sundayName}（播放清單勾選）
  playlistAuto: false, // 播放清單模式下自動續播下一首
  playMetaSunday: null, // 播放清單曲目顯示用（不覆寫 state.sunday）
  playMetaYear: null,
  stack: [],       // navigation stack of view names
  messages: [],    // 留言板
  themePref: 'auto', // 主題偏好：'auto' 或 '甲年'/'乙年'/'丙年'
};

/* ---------- 工具 ---------- */
async function sha1Hex(s) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}
function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
function uploadOf(songId) {
  return state.uploads[songId] || {};
}
function uploadUrl(songId, kind) {
  return `uploads/${songId}/${kind === 'pdf' ? 'preview.pdf' : 'play.musicxml'}`;
}
// 此曲的 MusicXML 來源：已上傳優先，其次 index.json 的內建 seed／OMR 匯入（library/musicxml/）
function musicXmlSource(songId) {
  if (uploadOf(songId).musicxml) {
    return { type: 'upload', url: uploadUrl(songId, 'musicxml') };
  }
  const m = state.idx && state.idx[songId] && state.idx[songId].musicxml;
  return m ? { type: 'seed', url: m } : null;
}
function statusBadges(songId) {
  const u = uploadOf(songId);
  const mx = musicXmlSource(songId);
  const pv = u.pdf ? 'st-ok' : 'st-no';
  const pl = mx ? 'st-ok' : 'st-no';
  const mxText = mx ? (mx.type === 'seed' ? '可播放（內建） Playable (built-in)' : '可播放 Playable') : '不可播放 Not playable';
  return `
    <span class="status ${pv}" title="${u.pdf ? '已上傳樂譜 PDF，可預覽 Uploaded score PDF, preview available' : '尚未上傳樂譜 PDF No score PDF uploaded'}">📄 ${u.pdf ? '可預覽 Preview' : '不可預覽 No preview'}</span>
    <span class="status ${pl}" title="${mx ? (mx.type === 'seed' ? 'MusicXML 來自內建資料庫（seed／OMR 匯入），按「🎚 參數」可上傳覆蓋 MusicXML from the built-in library (seed / OMR import); upload in “Params” to override' : '已上傳 MusicXML，可播放 Uploaded MusicXML, playable') : '尚未上傳 MusicXML No MusicXML uploaded'}">🎵 ${mxText}</span>`;
}
async function loadUploadStatus() {
  try {
    const r = await fetch('api/uploads');
    if (r.ok) state.uploads = await r.json();
  } catch (e) { state.uploads = {}; }
}

/* =====================================================================
 * 資料載入
 * ===================================================================== */
async function loadData() {
  const [lib, idx] = await Promise.all([
    fetch('data/library.json').then((r) => r.json()),
    fetch('library/index.json').then((r) => r.json()),
  ]);
  state.lib = lib;
  state.idx = idx;
  // 建立 pdf url → songId 快取（id 即 sha1(pdf)[:12]，與 index.json 的 key 一致），
  // 避免 renderSongs 每次進入列表都重算全部曲目的 SHA-1
  state.pdfToId = {};
  for (const [id, v] of Object.entries(idx)) {
    if (v && v.pdf) state.pdfToId[v.pdf] = id;
  }
}

/* =====================================================================
 * 導覽
 * ===================================================================== */
function showView(name, opts = {}) {
  document.querySelectorAll('.view').forEach((v) => { v.hidden = true; });
  $('view-' + name).hidden = false;
  $('btn-back').hidden = state.stack.length === 0;
  window.scrollTo(0, 0);
  if (name === 'play') $('view-play').scrollTop = 0;
  if (opts.title) $('topbar-title').textContent = opts.title;
}
function pushView(name) { state.stack.push(name); }
function goBack() {
  state.stack.pop();
  if (state.stack.length === 0) { showView('home'); $('topbar-title').textContent = bi('主日彌撒歌曲播放程式', 'Sunday Mass Music Player'); return; }
  const to = state.stack[state.stack.length - 1];
  switch (to) {
    case 'sundays': renderSundays(); break;
    case 'songs': renderSongs(); break;
    case 'params': break; // params 由 songs 進入，返回時直接回 songs
    case 'converter': renderConverter(); break;
    case 'playlist': renderPlaylist(); break;
    case 'play': renderPlay(); break;
    default: showView('home');
  }
}
$('btn-back').addEventListener('click', goBack);

/* =====================================================================
 * 主題偏好（全站禮儀年配色：root data-cycle 驅動）
 * ===================================================================== */
// 版本號單一來源為 index.html <head> 的 inline 常數（window.APP_VERSION），
// 供標題列徽章與 CSS/JS cache-busting（?v=）共用——改版只需改 index.html 一處。
const APP_VERSION = window.APP_VERSION || '';
const THEME_KEY = 'massmusic.theme';
function loadThemePref() {
  const v = localStorage.getItem(THEME_KEY);
  return (v === '甲年' || v === '乙年' || v === '丙年') ? v : 'auto';
}
// 依偏好算出有效禮儀年並掛到 <body>（全站同步換色）：
// 固定某一年 → 該年；自動 → 今天的禮儀年。
function applySiteTheme() {
  let cycle = '';
  if (state.themePref && state.themePref !== 'auto') {
    cycle = state.themePref;
  } else {
    try {
      const t = MusicUtils.todaySundayInfo(new Date(), state.lib);
      if (t && t.cycle) cycle = t.cycle;
    } catch (e) { /* 資料未載入時保持無主題 */ }
  }
  if (cycle) document.body.dataset.cycle = cycle;
  else delete document.body.dataset.cycle;
}
function  saveThemePref(pref) {
  state.themePref = pref === 'auto' ? 'auto' : pref;
  localStorage.setItem(THEME_KEY, state.themePref);
  applySiteTheme();
  toast(state.themePref === 'auto' ? bi('主題：自動跟隨禮儀年 🎯', 'Theme: auto-follow the liturgical year 🎯') : `主題：固定 ${state.themePref} 配色 🎨 ${'Theme: fixed ' + cycleEn(state.themePref) + ' colors 🎨'}`);
  renderHome();
}

/* =====================================================================
 * 主頁
 * ===================================================================== */
function renderHome() {
  const yearEnMap = { 甲年: 'Year A', 乙年: 'Year B', 丙年: 'Year C' };
  const cards = [
    { key: '甲年', title: '甲年主日彌撒曲目', en: 'Year A Sunday Mass Repertoire', sub: () => yearStats('甲年') },
    { key: '乙年', title: '乙年主日彌撒曲目', en: 'Year B Sunday Mass Repertoire', sub: () => yearStats('乙年') },
    { key: '丙年', title: '丙年主日彌撒曲目', en: 'Year C Sunday Mass Repertoire', sub: () => yearStats('丙年') },
    { key: '所有主日彌撒曲目', title: '所有主日彌撒曲目', en: 'All Sundays: Complete Repertoire', sub: () => `全部 ${Object.keys(state.idx).length} 首曲目 ${Object.keys(state.idx).length} songs in total` },
  ];
  // 今天的主日/節日推薦（置於年度卡片之前）
  let todayCard = '';
  const today = new Date();
  const tInfo = MusicUtils.todaySundayInfo(today, state.lib);
  if (tInfo && tInfo.main) {
    const wd = ['日', '一', '二', '三', '四', '五', '六'][today.getDay()];
    const wdEn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][today.getDay()];
    const cycEn = cycleEn(tInfo.cycle);
    todayCard = `
    <button class="card main-card today-card" id="card-today">
      <span class="card-title">📅 今天的主日/節日推薦 <span class="card-en">Today's Sunday / Feast Day</span></span>
      <span class="card-sub">${esc(MusicUtils.fmtDateCn(today))}（星期${wd} ${wdEn}）・${esc(tInfo.cycle)}${cycEn ? ' ' + esc(cycEn) : ''}</span>
      <span class="today-name">${esc(tInfo.main)}<span class="card-en">${esc(sundayNameEn(tInfo.main))}</span></span>
      ${tInfo.note ? `<span class="today-note">${esc(tInfo.note)}</span>` : ''}
    </button>`;
  }
  $('home-cards').innerHTML = todayCard + cards.map((c) => `
    <button class="card main-card" data-key="${esc(c.key)}"${['甲年', '乙年', '丙年'].includes(c.key) ? ` data-cycle="${esc(c.key)}"` : ''}>
      <span class="card-title">${esc(c.title)} <span class="card-en">${esc(c.en)}</span></span>
      <span class="card-sub">${esc(c.sub())}</span>
    </button>`).join('');
  $('home-cards').querySelectorAll('.card').forEach((el) => {
    if (el.id === 'card-today') return;
    el.addEventListener('click', () => openYear(el.dataset.key));
  });
  if (todayCard) {
    $('card-today').addEventListener('click', () => {
      if (tInfo.entry) {
        // 直接跳到該主日/節日的選曲參考曲目
        state.year = tInfo.cycle;
        state.sunday = tInfo.entry;
        state.stack = ['home'];
        pushView('songs');
        renderSongs();
      } else {
        openYear(tInfo.cycle);
      }
    });
  }
  const up = state.uploads || {};
  const pdfCount = Object.values(up).filter((u) => u && u.pdf).length;
  let mxCount = 0, mxSeed = 0;
  // 計入 index 全部曲目＋自訂曲目（uploads）的上傳 MusicXML
  const allIds = new Set([...Object.keys(state.idx), ...Object.keys(up)]);
  for (const id of allIds) {
    const src = musicXmlSource(id);
    if (src) { mxCount++; if (src.type === 'seed') mxSeed++; }
  }
  const seedNote = mxSeed > 0 ? `（內建 ${mxSeed}） (built-in ${mxSeed})` : '';
  const libN = Object.keys(state.idx).length;
  $('home-stats').textContent =
    `音樂庫：${libN} 首曲目 Library: ${libN} songs｜` +
    `可播放 MusicXML：${mxCount} 首${seedNote} Playable MusicXML: ${mxCount}｜` +
    `已上傳樂譜 PDF：${pdfCount} 張 Uploaded score PDFs: ${pdfCount}｜` +
    bi('（來源：台灣主教團禮儀及聖樂委員會聖樂組 主日彌撒選曲參考曲目）', '(Source: Sacred Music Section, Chinese Regional Bishops\' Conference — Sunday Mass Suggested Repertoire)');
  // 主題偏好：自動跟隨禮儀年或固定某一年（root data-cycle 全站同步）
  const themeOpts = [
    { key: 'auto', label: '🎯 自動跟隨今天 Auto (Today)' },
    { key: '甲年', label: '甲年 Year A' },
    { key: '乙年', label: '乙年 Year B' },
    { key: '丙年', label: '丙年 Year C' },
  ];
  $('home-theme').innerHTML = '<span class="theme-label">🎨 主題配色 Theme:</span>' +
    themeOpts.map((o) => `<button class="theme-btn${state.themePref === o.key ? ' active' : ''}" data-theme="${o.key}">${o.label}</button>`).join('');
  $('home-theme').querySelectorAll('[data-theme]').forEach((b) => {
    b.addEventListener('click', () => saveThemePref(b.dataset.theme));
  });
  // 清除所有本機資料（改名／刪除／自訂曲目／每曲參數／轉譜暫存／面板位置）
  $('home-clean').innerHTML = '<button id="btn-clean-local" class="btn mini">🧹 清除所有本機資料 Clear Local Data</button>';
  $('btn-clean-local').addEventListener('click', () => {
    confirmDialog(
      bi('確定要清除所有本機資料嗎？\n（將刪除：曲名修改、刪除／還原記錄、自訂曲目、每曲播放參數、轉譜暫存與控制面板位置）', 'Clear all local data?\n(Deletes: renamed titles, delete / restore history, custom songs, per-song playback settings, converter drafts, and control-panel position)'),
      () => {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf('massmusic.') === 0) keys.push(k);
        }
        keys.forEach((k) => localStorage.removeItem(k));
        state.playlistSel = {};
        updatePlaylistBar();
        renderHome();
        toast(bi('已清除所有本機資料 ✅', 'All local data cleared ✅'));
      },
      '🧹 清除 Clear');
  });
}
function yearStats(year) {
  const sun = state.lib[year] && state.lib[year].sundays;
  if (!sun) return '';
  const n = sun.reduce((a, s) => a + s.songs.length, 0);
  return `${sun.length} 個主日 / 節日，${n} 條選曲 ${sun.length} Sundays / Feasts · ${n} selections`;
}
function openYear(year) {
  state.year = year;
  state.sunday = null;
  state.stack = ['home'];
  pushView('sundays');
  renderSundays();
}

/* =====================================================================
 * 留言板
 * ===================================================================== */
const catEmoji = { '操作問題': '🛠', '功能建議': '💡', '侵權處理': '⚖' };
function fmtTs(ts) {
  if (!ts) return '';
  try { return new Date(ts * 1000).toLocaleString('zh-TW', { hour12: false }); }
  catch (e) { return ''; }
}
async function loadMessages() {
  try {
    const r = await fetch('api/messages');
    if (!r.ok) throw new Error('bad status');
    state.messages = await r.json();
  } catch (e) {
    state.messages = [];
    $('board-list').innerHTML = '<p class="board-empty">留言載入失敗（伺服器未啟動？） Failed to load messages (is the server running?)</p>';
    return;
  }
  renderMessages();
}
const catEn = { '操作問題': 'Usage Issue', '功能建議': 'Feature Suggestion', '侵權處理': 'Copyright' };
function renderMessages() {
  const list = $('board-list');
  const msgs = state.messages || [];
  if (!msgs.length) {
    list.innerHTML = '<p class="board-empty">尚無留言，歡迎留下第一則！ No messages yet — be the first!</p>';
    return;
  }
  list.innerHTML = msgs.map((m) => `
    <div class="board-msg">
      <div class="board-msg-head">
        <span class="board-cat">${catEmoji[m.category] || '📝'} ${esc(m.category || '')} ${esc(catEn[m.category] || '')}</span>
        <span class="board-msg-name">${esc(m.name || '匿名 Anonymous')}</span>
        <span class="board-msg-time">${esc(fmtTs(m.ts))}</span>
        <button class="btn mini danger" data-del="${esc(m.id || '')}" title="刪除留言 Delete Message">🗑</button>
      </div>
      <div class="board-msg-body">${esc(m.content || '').replace(/\n/g, '<br>')}</div>
    </div>`).join('');
  list.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      confirmDialog(bi('確定要刪除這則留言嗎？', 'Delete this message?'), async () => {
        try {
          const r = await fetch('api/messages?id=' + encodeURIComponent(btn.dataset.del), { method: 'DELETE' });
          if (!r.ok) throw new Error('bad status');
          toast(bi('留言已刪除', 'Message deleted'));
          loadMessages();
        } catch (e) { toast(bi('刪除失敗', 'Delete failed')); }
      }, '🗑 刪除 Delete');
    });
  });
}
function submitMessage() {
  const content = $('board-content').value.trim();
  if (!content) { toast(bi('請填寫留言內容', 'Please enter a message')); return; }
  fetch('api/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: $('board-cat').value,
      name: $('board-name').value.trim(),
      content,
    }),
  }).then((r) => r.json()).then((j) => {
    if (!j.ok) { toast(j.error || bi('送出失敗', 'Send failed')); return; }
    $('board-content').value = '';
    toast(bi('留言已送出，感謝回饋 🙏', 'Message sent, thank you 🙏'));
    loadMessages();
  }).catch(() => toast(bi('送出失敗（伺服器未啟動？）', 'Send failed (is the server running?)')));
}

/* =====================================================================
 * 主日 / 節日 選卡
 * ===================================================================== */
function sundayList() {
  if (state.year === '所有主日彌撒曲目') {
    const out = [];
    for (const y of ['甲年', '乙年', '丙年']) {
      for (const s of state.lib[y].sundays) out.push({ year: y, sunday: s });
    }
    return out;
  }
  return state.lib[state.year].sundays.map((s) => ({ year: state.year, sunday: s }));
}
function renderSundays() {
  const list = sundayList();
  const allYear = state.year === '所有主日彌撒曲目';
  const title = allYear ? bi('所有主日 / 節日名稱', 'All Sundays / Feasts') : `${state.year} 主日 / 節日名稱 ${cycleEn(state.year)}: Sundays / Feasts`;
  $('sundays-title').textContent = title;
  const box = $('sundays-cards');
  box.innerHTML = `
    <div class="search-row"><input id="sunday-search" type="search" placeholder="搜尋主日 / 節日名稱… Search Sundays / Feasts…"></div>
    <div id="sunday-grid" class="card-grid"></div>`;
  renderSundayGrid(list);
  $('sunday-search').addEventListener('input', (e) => {
    renderSundayGrid(list.filter((x) => x.sunday.name.includes(e.target.value.trim())));
  });
  showView('sundays', { title });
}
function renderSundayGrid(list) {
  const grid = $('sunday-grid');
  grid.innerHTML = list.map((x) => {
    const n = x.sunday.songs.length;
    const en = sundayNameEn(x.sunday.name);
    return `
    <button class="card" data-year="${esc(x.year)}" data-idx="${esc(x.sunday.name)}">
      <span class="card-title">${esc(x.sunday.name)}${en ? ` <span class="card-en">${esc(en)}</span>` : ''}</span>
      <span class="card-sub">${n} 條選曲 ${n} selections</span>
    </button>`;
  }).join('');
  grid.querySelectorAll('.card').forEach((el) => {
    el.addEventListener('click', () => {
      const name = el.dataset.idx;
      const y = el.dataset.year;
      state.sunday = state.lib[y].sundays.find((s) => s.name === name);
      state.year = y;
      pushView('songs');
      renderSongs();
    });
  });
}

/* =====================================================================
 * 選曲參考曲目 選卡（條列式 + 播放清單勾選）
 * ===================================================================== */
const RENAMES_KEY = 'massmusic.renames';
const DELETED_KEY = 'massmusic.deleted';
const CUSTOMS_KEY = 'massmusic.customs'; // sundayKey -> [{id, after}]（自訂空白曲目，曲名用 renames 機制）
const PLAYLIST_KEY = 'massmusic.playlist'; // 播放清單 [{id, year, sundayName}]（boot 時還原勾選）
function randomHex12() {
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function sundayKey() {
  return `${state.year}|${state.sunday ? state.sunday.name : ''}`;
}
function loadCustoms() {
  try { return JSON.parse(localStorage.getItem(CUSTOMS_KEY)) || {}; } catch (e) { return {}; }
}
function customSongsOf() {
  return loadCustoms()[sundayKey()] || [];
}
function saveCustomSongs(list) {
  const c = loadCustoms();
  c[sundayKey()] = list;
  try { localStorage.setItem(CUSTOMS_KEY, JSON.stringify(c)); } catch (e) { /* ignore */ }
}
function loadRenames() {
  try { return JSON.parse(localStorage.getItem(RENAMES_KEY)) || {}; } catch (e) { return {}; }
}
function setRename(songId, name) {
  const r = loadRenames();
  if (name) r[songId] = name; else delete r[songId];
  try { localStorage.setItem(RENAMES_KEY, JSON.stringify(r)); } catch (e) { /* ignore */ }
}
function songDisplayName(song) {
  if (!song) return '';
  const renamed = loadRenames()[song.id];
  if (renamed) return renamed;
  // 優先 index.json 的策展標題（convert_to_musicxml.py 的 TITLE_OVERRIDES 修正過），否則用原始爬取標題
  const curated = song.id && state.idx && state.idx[song.id] && state.idx[song.id].title;
  return curated || song.title;
}
function loadDeletedSet() {
  try { return new Set(JSON.parse(localStorage.getItem(DELETED_KEY)) || []); } catch (e) { return new Set(); }
}
function addDeleted(songId) {
  const d = new Set(loadDeletedSet());
  d.add(songId);
  try { localStorage.setItem(DELETED_KEY, JSON.stringify([...d])); } catch (e) { /* ignore */ }
}
function updatePlaylistBar() {
  const n = Object.keys(state.playlistSel).length;
  $('playlist-bar').hidden = n === 0;
  $('playlist-count').textContent = `播放清單（${n} 首） Playlist (${n} songs)`;
  savePlaylist(); // 勾選／移除／清空／刪除都以這個單一入口觸發持久化
}

/* ---------- 播放清單持久化（localStorage，重新整理不遺失） ---------- */
// 只存 {id, year, sundayName}：曲目本體每次由資料庫重新解析，避免存到過期快照
function savePlaylist() {
  const list = Object.values(state.playlistSel).map((it) => ({
    id: it.id, year: it.year, sundayName: it.sundayName,
  }));
  try { localStorage.setItem(PLAYLIST_KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
}

// boot 時還原：官方曲目依 id 從 library 找回 song；自訂曲目從 massmusic.customs 找回
function loadPlaylist() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(PLAYLIST_KEY)) || []; } catch (e) { saved = []; }
  if (!Array.isArray(saved) || !saved.length) return;
  // id -> song（官方曲目；同一 pdf 出現多次只記第一次）
  const songById = {};
  for (const y of ['甲年', '乙年', '丙年']) {
    const year = state.lib && state.lib[y];
    if (!year) continue;
    for (const s of year.sundays) {
      for (const song of s.songs) {
        const id = state.pdfToId[song.pdf];
        if (id && !songById[id]) songById[id] = song;
      }
    }
  }
  const customs = loadCustoms();
  for (const it of saved) {
    let song = songById[it.id];
    if (!song) {
      // 自訂空白曲目（id 為隨機 hex，不在 library 內）
      for (const list of Object.values(customs)) {
        const c = (list || []).find((x) => x.id === it.id);
        if (c) { song = { id: c.id, title: '', pdf: '', custom: true }; break; }
      }
    }
    if (!song) continue; // 已不存在（資料重建或自訂曲目被清除）→ 略過
    state.playlistSel[it.id] = { song, id: it.id, year: it.year, sundayName: it.sundayName };
  }
}

async function renderSongs() {
  const s = state.sunday;
  $('songs-title').textContent = `${state.year}・${s.name} — 選曲參考曲目 Suggested Repertoire`;
  $('songs-notes').textContent = s.notes ? s.notes : '';
  // 每首曲目的 id（sha1(pdf)[:12]，由載入時建立的 pdfToId 快取取得；自訂曲目另有 id）
  const official = await Promise.all(s.songs.map(async (song, i) => ({
    ...song, i, id: state.pdfToId[song.pdf] || await sha1Hex(song.pdf),
  })));
  // 自訂空白曲目：after=建立時所在列的位置（merged 索引）。
  // 依序放入官方曲目，每放一個就遞迴補上「接在該位置下方」的自訂曲目。
  const customs = customSongsOf().map((c) => ({
    after: c.after == null ? Number.MAX_SAFE_INTEGER : c.after,
    song: { id: c.id, title: '', pdf: '', custom: true },
  }));
  const byAfter = new Map();
  customs.forEach((c) => {
    if (!byAfter.has(c.after)) byAfter.set(c.after, []);
    byAfter.get(c.after).push(c.song);
  });
  const songs = [];
  const flush = (pos) => {
    const arr = byAfter.get(pos);
    if (!arr) return;
    while (arr.length) {
      songs.push(arr.shift());
      flush(songs.length - 1);
    }
  };
  official.forEach((song) => { songs.push(song); flush(songs.length - 1); });
  // 未定位到的自訂曲目（如位置超出範圍）排在最後
  for (const key of [...byAfter.keys()].sort((a, b) => a - b)) {
    (byAfter.get(key) || []).forEach((s) => songs.push(s));
  }
  songs.forEach((song, i) => { song.i = i; });
  // 過濾已刪除曲目
  const deleted = loadDeletedSet();
  const visible = songs.filter((x) => !deleted.has(x.id));
  $('songs-cards').innerHTML = visible.map((song) => {
    const u = uploadOf(song.id);
    const canPick = !!(u.pdf || musicXmlSource(song.id)); // 可預覽或可播放才可加入播放清單
    const title = songDisplayName(song) || (song.custom ? '（未命名曲目） (Untitled)' : '');
    return `
    <div class="song-row${song.custom ? ' custom-row' : ''}" data-i="${song.i}">
      <input type="checkbox" class="song-check" data-i="${song.i}"
             ${state.playlistSel[song.id] ? 'checked' : ''}
             ${canPick ? '' : 'disabled'}
             title="${canPick ? '加入播放清單 Add to playlist' : '需先到「🎚 參數」上傳 PDF 或 MusicXML，才能加入播放清單 Upload a PDF or MusicXML in “Params” first'}">
      <span class="song-title">${song.i + 1}. ${esc(title)}</span>
      <span class="song-statuses">${statusBadges(song.id)}</span>
      <span class="song-actions">
        <button class="btn mini" data-act="viewpdf" ${u.pdf ? '' : 'disabled'} title="預覽已上傳的樂譜 PDF，確認是否為此曲（避免同名不同調） Preview the uploaded score PDF to confirm it matches (avoid same-name, different-key pieces)">👁 預覽 Preview</button>
        <button class="btn mini" data-act="params" title="參數設置（含上傳 PDF / MusicXML） Params (upload PDF / MusicXML)">🎚 參數 Params</button>
        <button class="btn mini" data-act="rename" title="修改曲名 Rename">✏ 改名 Rename</button>
        <button class="btn mini danger" data-act="del" title="刪除曲目 Delete">🗑 刪除 Delete</button>
        <button class="btn mini" data-act="add" title="在下方新增一空白曲目 Add an empty song below">➕ 添加 Add</button>
      </span>
    </div>`;
  }).join('') || '<p class="song-notes">此主日已無顯示曲目。 No songs remain for this Sunday.</p>';

  // 已隱藏（刪除）曲目：提供還原
  const hiddenCount = songs.length - visible.length;
  $('songs-restore').innerHTML = hiddenCount > 0
    ? `<span class="restore-hint">已隱藏 ${hiddenCount} 首曲目 ${hiddenCount} song(s) hidden
        <button id="btn-restore-songs" class="btn mini">↩ 還原此主日 Restore This Sunday</button></span>`
    : '';
  if (hiddenCount > 0) {
    $('btn-restore-songs').addEventListener('click', () => {
      const d = loadDeletedSet();
      const hiddenIds = new Set(songs.filter((x) => d.has(x.id)).map((x) => x.id));
      const keep = [...d].filter((id) => !hiddenIds.has(id));
      try { localStorage.setItem(DELETED_KEY, JSON.stringify(keep)); } catch (e) { /* ignore */ }
      renderSongs();
    });
  }

  // 列內互動
  $('songs-cards').querySelectorAll('.song-row').forEach((row) => {
    const song = songs[+row.dataset.i];
    row.querySelector('.song-check').addEventListener('change', (e) => {
      if (e.target.checked) {
        state.playlistSel[song.id] = {
          song, id: song.id, year: state.year, sundayName: state.sunday.name,
        };
      } else {
        delete state.playlistSel[song.id];
      }
      updatePlaylistBar();
    });
    row.querySelectorAll('.song-actions .btn').forEach((btn) => {
      btn.addEventListener('click', () => onSongAction(btn.dataset.act, song, row));
    });
  });
  updatePlaylistBar();
  showView('songs', { title: bi('選曲參考曲目', 'Suggested Repertoire') });
}

function onSongAction(act, song, row) {
  switch (act) {
    case 'params':
      state.song = song;
      state.songId = song.id;
      pushView('params');
      renderParams();
      break;
    case 'viewpdf':
      openPdfOverlay(song, song.id);
      break;
    case 'rename':
      startRename(row, song);
      break;
    case 'del':
      confirmDialog(
        bi(`確定要從此列表刪除「${songDisplayName(song) || (song.custom ? '未命名曲目' : '')}」嗎？\n（僅從本程式的顯示清單移除，不會刪除上傳檔案）`, `Delete “${songDisplayName(song) || (song.custom ? 'Untitled' : '')}” from this list?\n(Removes it from the displayed list only; uploaded files are kept.)`),
        () => {
          addDeleted(song.id);
          delete state.playlistSel[song.id];
          updatePlaylistBar();
          renderSongs();
        },
        '🗑 刪除 Delete');
      break;
    case 'add': {
      // 在該曲目下方新增一空白自訂曲目（曲名用「✏ 改名」填寫）
      const list = customSongsOf();
      list.push({ id: randomHex12(), after: song.i });
      saveCustomSongs(list);
      renderSongs();
      break;
    }
  }
}

/* ---------- PDF 預覽遮罩（列表「👁 預覽」） ---------- */
function openPdfOverlay(song, songId) {
  const u = uploadOf(songId);
  if (!u.pdf) { toast(bi('尚未上傳樂譜 PDF，請先到「🎚 參數」上傳', 'No score PDF uploaded yet; upload it in “Params” first')); return; }
  $('pdf-overlay-title').textContent = `${songDisplayName(song)} — 樂譜 PDF Score PDF`;
  $('pdf-overlay-body').innerHTML = `<iframe src="${esc(uploadUrl(songId, 'pdf'))}" title="樂譜 PDF"></iframe>`;
  $('pdf-overlay').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closePdfOverlay() {
  $('pdf-overlay').hidden = true;
  $('pdf-overlay-body').innerHTML = '';
  document.body.style.overflow = '';
}
$('pdf-overlay-close').addEventListener('click', closePdfOverlay);
$('pdf-overlay').addEventListener('click', (e) => {
  if (e.target === $('pdf-overlay')) closePdfOverlay();
});

/* ---------- 自製確認對話框（取代原生 confirm，避免 WebView 卡死主執行緒） ---------- */
let confirmCb = null;
function confirmDialog(msg, onYes, yesLabel = bi('確定', 'Confirm')) {
  $('confirm-msg').textContent = msg;
  $('confirm-yes').textContent = yesLabel;
  confirmCb = onYes;
  $('confirm-overlay').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeConfirm() {
  confirmCb = null;
  $('confirm-overlay').hidden = true;
  document.body.style.overflow = '';
}
$('confirm-yes').addEventListener('click', () => {
  const cb = confirmCb;
  closeConfirm();
  if (cb) cb();
});
$('confirm-no').addEventListener('click', closeConfirm);
$('confirm-overlay').addEventListener('click', (e) => {
  if (e.target === $('confirm-overlay')) closeConfirm();
});
/* =====================================================================
 * 鍵盤快捷（Keyboard Shortcuts）
 *   Esc：從最上層開始關閉——確認框 → PDF 預覽遮罩 → 浮動控制面板
 *   空白鍵：播放頁播放／暫停（輸入框、按鈕聚焦時不攔截，保留原生無障礙操作）
 * ===================================================================== */
function isTypingOrButton(e) {
  const t = e.target;
  if (!t) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    || t.isContentEditable || tag === 'BUTTON';
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('confirm-overlay').hidden) { closeConfirm(); return; }
    if (!$('pdf-overlay').hidden) { closePdfOverlay(); return; }
    if (!$('popup').hidden) { closePopup(); return; }
  }
  if (e.code === 'Space' && !isTypingOrButton(e)) {
    const playView = $('view-play');
    if (!playView.hidden && !$('btn-play-toggle').disabled && Player.api) {
      e.preventDefault(); // 避免空白鍵觸發聚焦元素的預設行為
      applyPlaySettings(state.settings || loadSettings(state.songId));
      Player.api.playPause();
    }
  }
});

function startRename(row, song) {
  const titleEl = row.querySelector('.song-title');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'rename-input';
  input.value = songDisplayName(song);
  titleEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const commit = () => {
    if (done) return;
    done = true;
    setRename(song.id, input.value.trim());
    renderSongs();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commit();
    else if (e.key === 'Escape') { done = true; renderSongs(); }
  });
  input.addEventListener('blur', commit);
}

/* =====================================================================
 * 參數設置
 * ===================================================================== */
const SETTINGS_KEY = 'massmusic.settings.';
function defaultSettings() {
  return {
    instrument: 'auto', volume: 80, key: 0, speed: 100, repeat: 1,
    showStaff: true, showJianpu: true, showLyrics: true,
    lyricsSize: 220, autoscroll: true, returnToSongs: true,
  };
}
function loadSettings(songId) {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY + songId);
    if (raw) return Object.assign(defaultSettings(), JSON.parse(raw));
  } catch (e) { /* ignore */ }
  return defaultSettings();
}
function saveSettings(songId, s) {
  try { localStorage.setItem(SETTINGS_KEY + songId, JSON.stringify(s)); } catch (e) { /* ignore */ }
}
function collectSettings() {
  return {
    instrument: $('p-instrument').value,
    volume: +$('p-volume').value,
    key: +$('p-key').value,
    speed: +$('p-speed').value,
    repeat: +$('p-repeat').value,
    showStaff: $('p-show-staff').checked,
    showJianpu: $('p-show-jianpu').checked,
    showLyrics: $('p-show-lyrics').checked,
    lyricsSize: +$('p-lyrics-size').value,
    autoscroll: $('p-autoscroll').value === '1',
    returnToSongs: $('p-return').value === '1',
  };
}
function bindRange(id, labelId, suffix) {
  const el = $(id), lab = $(labelId);
  el.addEventListener('input', () => { lab.textContent = el.value + (suffix || ''); });
}
async function detectMusicXmlProgram(songId) {
  const src = musicXmlSource(songId);
  if (!src) return null;
  try {
    const xml = await fetch(src.url).then((r) => r.text());
    const m = xml.match(/<midi-program>\s*(\d+)\s*<\/midi-program>/);
    const n = xml.match(/<instrument-name>([^<]*)<\/instrument-name>/);
    return { program: m ? +m[1] : null, name: n ? n[1].trim() : null };
  } catch (e) { return null; }
}
async function renderParams() {
  const song = state.song;
  const s = loadSettings(state.songId);
  state.settings = s;
  state.detectedProgram = null;

  $('params-title').textContent = `參數設置 Params — ${songDisplayName(song)}`;

  $('p-instrument').innerHTML = INSTRUMENTS.map((i) =>
    `<option value="${i.id}" ${i.id === s.instrument ? 'selected' : ''}>${i.name}</option>`).join('');
  $('p-volume').value = s.volume; $('p-volume-v').textContent = s.volume;
  $('p-key').value = s.key; $('p-key-v').textContent = s.key;
  $('p-speed').value = s.speed; $('p-speed-v').textContent = s.speed;
  $('p-repeat').value = String(s.repeat);
  $('p-show-staff').checked = s.showStaff;
  $('p-show-jianpu').checked = s.showJianpu;
  $('p-show-lyrics').checked = s.showLyrics;
  $('p-lyrics-size').value = s.lyricsSize; $('p-lyrics-size-v').textContent = s.lyricsSize;
  $('p-autoscroll').value = s.autoscroll ? '1' : '0';
  $('p-return').value = s.returnToSongs ? '1' : '0';
  bindRange('p-volume', 'p-volume-v', '%');
  bindRange('p-key', 'p-key-v', ' 半音');
  bindRange('p-speed', 'p-speed-v', '%');
  bindRange('p-lyrics-size', 'p-lyrics-size-v', '%');

  // 顯示 MusicXML 指定的樂器
  state.detectedProgram = await detectMusicXmlProgram(state.songId);
  updateInstrumentHint();

  renderFileBox();
  showView('params', { title: bi('參數設置', 'Params') });
}

/* ---------- 曲目檔案上傳 ---------- */
function fmtSize(n) {
  if (n == null) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
function renderFileBox() {
  const u = uploadOf(state.songId);
  const pdf = u.pdf, mx = u.musicxml;
  const seed = musicXmlSource(state.songId);
  const pEl = $('file-pdf-state'), mEl = $('file-mx-state');
  pEl.textContent = pdf ? `${pdf.name}（${fmtSize(pdf.size)}）` : '尚未上傳 Not uploaded';
  if (mx) {
    mEl.textContent = `${mx.name}（${fmtSize(mx.size)}）`;
  } else if (seed) {
    mEl.textContent = `內建 MusicXML（${seed.url.split('/').pop()}）— 已可播放，上傳可覆蓋 Built-in MusicXML — playable; upload to override`;
  } else {
    mEl.textContent = '尚未上傳 Not uploaded';
  }
  pEl.classList.toggle('has', !!pdf);
  mEl.classList.toggle('has', !!(mx || seed));
  $('btn-del-pdf').hidden = !pdf;
  $('btn-del-mx').hidden = !mx;
  // 自訂曲目無官方來源，停用「下載官方 PDF」；已下載過則改為重新下載提示
  $('btn-official-pdf').disabled = !!(state.song && state.song.custom);
  $('btn-official-pdf').textContent = pdf && pdf.official ? '🔄 重新下載官方 PDF Re-download Official PDF' : '⬇ 下載官方 PDF Official PDF';
  // 有播放功能的按鈕：已上傳或內建 MusicXML 皆可播放
  const canPlay = !!(mx || seed);
  $('btn-param-play').disabled = !canPlay;
  $('btn-param-playonly').disabled = !canPlay;
}
async function uploadSongFile(songId, kind, file) {
  const r = await fetch(`api/upload?songId=${songId}&kind=${kind}&name=${encodeURIComponent(file.name)}`, {
    method: 'POST', body: file,
  });
  if (!r.ok) {
    let msg = bi('上傳失敗', 'Upload failed');
    try { msg = (await r.json()).error || msg; } catch (e) { /* ignore */ }
    throw new Error(msg);
  }
  await loadUploadStatus();
  toast(bi('上傳成功 ✅', 'Uploaded ✅'));
}
function updateInstrumentHint() {
  const hint = $('p-instrument-hint');
  const det = state.detectedProgram;
  hint.textContent = bi('依譜面指示：若 MusicXML 有指定樂器則採用，否則用教堂管風琴。', 'Follow the score: use the instrument specified in the MusicXML if any; otherwise the church organ.');
  if (det && det.name) hint.textContent = `此曲 MusicXML 指定樂器：${det.name} Instrument specified in the MusicXML: ${det.name}`;
  else if (det && det.program != null) hint.textContent = `此曲 MusicXML 指定樂器音色（MIDI Program ${det.program}） Instrument specified in the MusicXML (MIDI Program ${det.program})`;
}
async function deleteSongFile(kind) {
  const id = state.songId;
  const r = await fetch(`api/upload?songId=${id}&kind=${kind}`, { method: 'DELETE' });
  if (!r.ok) { toast(bi('刪除失敗', 'Delete failed')); return; }
  await loadUploadStatus();
  renderFileBox();
  if (kind === 'musicxml') {
    state.detectedProgram = null;
    $('p-instrument-hint').textContent = bi('依譜面指示：若 MusicXML 有指定樂器則採用，否則用教堂管風琴。', 'Follow the score: use the instrument specified in the MusicXML if any; otherwise the church organ.');
  }
  toast(bi('已刪除', 'Deleted'));
}
$('btn-upload-pdf').addEventListener('click', () => $('file-pdf').click());
$('btn-upload-mx').addEventListener('click', () => $('file-mx').click());
$('btn-official-pdf').addEventListener('click', async () => {
  const id = state.songId;
  const btn = $('btn-official-pdf');
  btn.disabled = true;
  btn.textContent = bi('⏳ 下載中…', '⏳ Downloading…');
  try {
    const r = await fetch(`api/official-pdf?songId=${id}`, { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) { toast('⚠ ' + (j.error || bi('下載失敗', 'Download failed'))); return; }
    await loadUploadStatus();
    renderFileBox();
    toast(bi('已取得官方 PDF ✅ 此曲現在可以預覽', 'Official PDF obtained ✅ this song can now be previewed'));
  } catch (e) {
    toast('⚠ ' + (e.message || bi('下載失敗', 'Download failed')));
  } finally {
    renderFileBox();
  }
});
$('file-pdf').addEventListener('change', async () => {
  const f = $('file-pdf').files[0];
  if (f) { try { await uploadSongFile(state.songId, 'pdf', f); renderFileBox(); } catch (e) { toast('⚠ ' + e.message); } }
  $('file-pdf').value = '';
});
$('file-mx').addEventListener('change', async () => {
  const f = $('file-mx').files[0];
  if (f) {
    try {
      await uploadSongFile(state.songId, 'musicxml', f);
      renderFileBox();
      state.detectedProgram = await detectMusicXmlProgram(state.songId);
      updateInstrumentHint();
    } catch (e) { toast('⚠ ' + e.message); }
  }
  $('file-mx').value = '';
});
$('btn-del-pdf').addEventListener('click', () => deleteSongFile('pdf'));
$('btn-del-mx').addEventListener('click', () => deleteSongFile('musicxml'));
$('btn-param-save').addEventListener('click', () => {
  state.settings = collectSettings();
  saveSettings(state.songId, state.settings);
  toast(bi('參數已儲存 ✅', 'Settings saved ✅'));
});
$('btn-param-play').addEventListener('click', () => {
  state.settings = collectSettings();
  saveSettings(state.songId, state.settings);
  pushView('play');
  renderPlay();
});
$('btn-param-playonly').addEventListener('click', () => {
  // 僅播放：以目前設定的參數試聽，不儲存
  state.settings = collectSettings();
  pushView('play');
  renderPlay();
});
$('btn-param-back').addEventListener('click', () => {
  state.settings = collectSettings();
  saveSettings(state.songId, state.settings);
  goBack();
});

/* =====================================================================
 * 轉譜工具（簡譜／五線譜轉換）
 * ===================================================================== */
const CONV_KEY = 'massmusic.conv.';
function loadConvNotation(songId) {
  try { return localStorage.getItem(CONV_KEY + songId) || ''; } catch (e) { return ''; }
}
function saveConvNotation(songId, text) {
  try { localStorage.setItem(CONV_KEY + songId, text); } catch (e) { /* ignore */ }
}
function convMode() {
  const r = document.querySelector('input[name="conv-type"]:checked');
  return r ? r.value : 'jianpu';
}
function showConvError(msg, warn = false) {
  const el = $('conv-errors');
  el.textContent = msg;
  el.classList.toggle('err', !warn);
  el.classList.toggle('warn', warn);
  el.hidden = false;
}
function hideConvError() {
  $('conv-errors').hidden = true;
  $('conv-errors').textContent = '';
}
function setConvButtons() {
  $('btn-conv-save').disabled = !state.convXml;
}

async function openConverter() {
  state.convXml = null;
  state.previewXml = null;
  pushView('converter');
  renderConverter();
}

async function renderConverter() {
  const song = state.song;
  if (!song) { showView('home'); return; }
  $('converter-title').textContent = `轉譜工具 Notation Converter — ${songDisplayName(song)}`;

  // 原譜參考：優先已上傳的 PDF，其次已下載的 library/pdfs/（按需載入，避免自動嵌入重型 PDF）
  const ref = $('conv-ref');
  let src = null;
  if (uploadOf(state.songId).pdf) src = uploadUrl(state.songId, 'pdf');
  else if (state.idx[state.songId] && state.idx[state.songId].pdf) {
    src = 'library/pdfs/' + state.songId + '.pdf';
  }
  if (!src) {
    ref.innerHTML = '<p>尚未上傳樂譜 PDF，請先到「參數設置」上傳，或直接輸入簡譜。 No score PDF uploaded yet; upload it in “Params” or type the jianpu directly.</p>';
  } else {
    ref.innerHTML = `<button id="btn-conv-ref" class="btn">📄 顯示原譜 PDF Show Score PDF</button>`;
    const btn = $('btn-conv-ref');
    btn.onclick = () => {
      ref.innerHTML = `<iframe src="${esc(src)}" title="原譜參考 Original Score"></iframe>`;
    };
  }
  // OCR 預填需有樂譜 PDF（伺服器端 macOS 環境），無 PDF 時停用
  $('btn-conv-ocr').disabled = !src;

  // 記譜內容（每曲獨立暫存）
  $('conv-input').value = loadConvNotation(state.songId) || '';
  $('conv-jianpu').hidden = convMode() !== 'jianpu';
  $('conv-staff').hidden = convMode() !== 'staff';
  hideConvError();
  setConvButtons();
  showView('converter', { title: bi('轉譜工具', 'Notation Converter') });
}

document.querySelectorAll('input[name="conv-type"]').forEach((r) => {
  r.addEventListener('change', () => {
    $('conv-jianpu').hidden = convMode() !== 'jianpu';
    $('conv-staff').hidden = convMode() !== 'staff';
  });
});

$('btn-conv-ocr').addEventListener('click', async () => {
  const btn = $('btn-conv-ocr');
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = bi('⏳ OCR 辨識中…（macOS，可能需數秒）', '⏳ Recognizing… (macOS, may take a few seconds)');
  try {
    const r = await fetch(`api/ocr-prefill?songId=${state.songId}`, { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) { toast('⚠ ' + (j.error || bi('OCR 失敗', 'OCR failed'))); return; }
    // 從現有輸入讀取拍號（M:），換算每小節四分音符拍數；預設 4/4
    const existing = $('conv-input').value;
    let beatsPerMeasure = 4;
    const tm = existing.match(/^\s*M:\s*(\d+)\s*\/\s*(\d+)/im);
    if (tm) beatsPerMeasure = Math.round((+tm[1]) * 4 / (+tm[2]));
    const notation = ocrTokensToJianpu(j.tokens, beatsPerMeasure);
    if (!notation) { toast(bi('⚠ OCR 未辨識到音符數字（掃描品質不佳？可改文字輸入）', '⚠ OCR found no note digits (poor scan quality? try typing instead)')); return; }
    // 保留既有標頭（# 註解／K:／M:／T:），再加上分好小節的音符行
    const header = existing.split('\n').filter((l) => /^\s*(#|\/\/|K:|M:|T:)/i.test(l.trim())).join('\n');
    const full = (header ? header + '\n' : '') + notation;
    const nNotes = (notation.match(/\d/g) || []).length;
    const nMeasures = notation.split('|').length - 2;
    $('conv-input').value = full;
    saveConvNotation(state.songId, full);
    toast(bi(`已預填 ${nNotes} 個音符、分為 ${nMeasures} 個小節，請修正時值與高低音點 ✅`, `Pre-filled ${nNotes} notes in ${nMeasures} measures — fix durations and octaves ✅`));
  } catch (e) {
    toast(bi('⚠ OCR 失敗：', '⚠ OCR failed: ') + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

$('btn-conv-sample').addEventListener('click', async () => {
  try {
    const r = await fetch('data/samples/jianpu_sample.txt');
    if (!r.ok) throw new Error(r.status);
    const t = await r.text();
    $('conv-input').value = t;
    saveConvNotation(state.songId, t);
    toast(bi('已載入範例，可直接預覽', 'Sample loaded; ready to preview'));
  } catch (e) {
    toast(bi('⚠ 無法載入範例', '⚠ Could not load the sample'));
  }
});

async function doConvPreview() {
  const text = $('conv-input').value;
  if (!text.trim()) { showConvError(bi('請先輸入簡譜內容。', 'Please enter jianpu notation first.')); return; }
  saveConvNotation(state.songId, text);
  $('btn-conv-preview').disabled = true;
  try {
    const r = await fetch('api/jianpu-convert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const res = await r.json();
    if (!r.ok || !res.ok) { showConvError(res.error || '轉換失敗'); return; }
    if (res.warnings && res.warnings.length) showConvError('⚠ ' + res.warnings.join('；'), true);
    else hideConvError();
    state.convXml = res.musicxml;
    state.previewXml = res.musicxml;
    setConvButtons();
    // 進入播放頁完整預覽（五線譜＋簡譜＋歌詞，可播放試聽）
    state.settings = state.settings || loadSettings(state.songId);
    pushView('play');
    renderPlay();
  } catch (e) {
    showConvError(bi('轉換失敗：', 'Conversion failed: ') + e.message);
  } finally {
    $('btn-conv-preview').disabled = false;
  }
}
$('btn-conv-preview').addEventListener('click', doConvPreview);

$('btn-conv-save').addEventListener('click', async () => {
  if (!state.convXml) return;
  const name = (state.song ? state.song.title : 'song') + '.musicxml';
  try {
    const r = await fetch(`api/upload?songId=${state.songId}&kind=musicxml&name=${encodeURIComponent(name)}`, {
      method: 'POST', body: state.convXml,
    });
    const res = await r.json();
    if (!r.ok || !res.ok) { toast('⚠ ' + (res.error || bi('儲存失敗', 'Save failed'))); return; }
    await loadUploadStatus();
    state.previewXml = null;
    setConvButtons();
    toast(bi('已儲存為此曲的 MusicXML ✅', 'Saved as this song’s MusicXML ✅'));
  } catch (e) {
    toast('⚠ ' + bi('儲存失敗：', 'Save failed: ') + e.message);
  }
});

$('btn-open-converter').addEventListener('click', openConverter);

/* =====================================================================
 * 播放清單
 * ===================================================================== */
function playlistItems() {
  return Object.values(state.playlistSel);
}

function renderPlaylist() {
  const items = playlistItems();
  const box = $('playlist-rows');
  box.innerHTML = items.length === 0
    ? '<p class="song-notes">播放清單是空的。請到「選曲參考曲目」勾選曲目加入。 The playlist is empty — tick songs in “Suggested Repertoire” to add them.</p>'
    : items.map((it, i) => {
      const u = uploadOf(it.id);
      const mx = musicXmlSource(it.id);
      const playable = !!mx;
      const previewable = !!u.pdf;
      const label = playable ? '▶ 播放 Play' : (previewable ? '📄 看譜 View Score' : '✕ 無法播放 Not Playable');
      const title = playable
        ? (mx.type === 'seed' ? '播放此曲（MusicXML 來自內建資料庫） Play (MusicXML from the built-in library)' : '播放此曲 Play this song')
        : (previewable ? '開啟樂譜 PDF（無 MusicXML，看譜演唱） Open the score PDF (no MusicXML; sing from the score)' : '此曲尚未上傳任何檔案 No files uploaded for this song yet');
      return `
      <div class="song-row playlist-row" data-i="${i}">
        <span class="song-title">${i + 1}. ${esc(songDisplayName(it.song))}</span>
        <span class="song-statuses">${statusBadges(it.id)}</span>
        <span class="song-actions">
          <button class="btn mini primary" data-act="play" ${(playable || previewable) ? '' : 'disabled'} title="${title}">${label}</button>
          <button class="btn mini" data-act="remove">✕ 移除 Remove</button>
        </span>
      </div>`;
    }).join('');
  box.querySelectorAll('.playlist-row').forEach((row) => {
    const it = items[+row.dataset.i];
    row.querySelector('[data-act="play"]').addEventListener('click', () => playOneFromPlaylist(it));
    row.querySelector('[data-act="remove"]').addEventListener('click', () => {
      delete state.playlistSel[it.id];
      renderPlaylist();
      updatePlaylistBar();
    });
  });
  showView('playlist', { title: bi('播放清單', 'Playlist') });
}

// 進入播放狀態（供單曲播放與播放清單共用；不覆寫 state.sunday）
function enterPlayState(it, autoplay) {
  state.song = it.song;
  state.songId = it.id;
  state.playMetaSunday = it.sundayName;
  state.playMetaYear = it.year;
  state.settings = Object.assign(loadSettings(it.id), Player.plQueue ? { repeat: 1 } : {});
  state.previewXml = null;
  state.playlistAuto = !!autoplay;
  pushView('play');
  renderPlay();
}

function playOneFromPlaylist(it) {
  const u = uploadOf(it.id);
  if (u.musicxml || musicXmlSource(it.id)) {
    Player.plQueue = null;   // 單曲播放，不接續
    Player.plIdx = 0;
    enterPlayState(it, false);
  } else if (u.pdf) {
    openPdfOverlay(it.song, it.id);
  } else {
    toast(bi('此曲尚未上傳 MusicXML 或 PDF，無法播放或看譜', 'No MusicXML or PDF uploaded for this song — cannot play or view the score'));
  }
}

$('btn-pl-open').addEventListener('click', () => {
  pushView('playlist');
  renderPlaylist();
});
$('btn-pl-clear').addEventListener('click', () => {
  state.playlistSel = {};
  updatePlaylistBar();
  renderSongs();
});
$('btn-pl-playall').addEventListener('click', () => {
  // 可播放者正常播放；僅可預覽者於播放流程中改開 PDF 看譜
  const items = playlistItems().filter((it) => {
    const u = uploadOf(it.id);
    return !!(u.musicxml || u.pdf || musicXmlSource(it.id));
  });
  if (!items.length) { toast(bi('播放清單中沒有可播放或可看譜的曲目（需先上傳 MusicXML 或 PDF）', 'Nothing playable or viewable in the playlist (upload MusicXML or PDF first)')); return; }
  Player.plQueue = items;
  Player.plIdx = 0;
  enterPlayState(items[0], true);
});
$('btn-pl-clearall').addEventListener('click', () => {
  state.playlistSel = {};
  updatePlaylistBar();
  renderPlaylist();
});

/* =====================================================================
 * 播放頁 — alphaTab
 * ===================================================================== */
const Player = {
  api: null,
  song: null, songId: null, settings: null, meta: null,
  xmlText: null,
  keyFifths: 0,
  beats: [],      // [{beat, jpCell, lyCell, jpNum, lyText}]
  repeatLeft: 1,
  initialized: false,
  autoPlay: false,  // 譜面載入完成後自動開始播放（播放清單模式）
  plQueue: null,    // 播放清單佇列（[it, ...]），null = 非清單模式
  plIdx: 0,

  async init() {
    if (this.initialized) return;
    this.api = new alphaTab.AlphaTabApi($('at-container'), {
      core: { logLevel: 'warning' },
      player: {
        enablePlayer: true,
        enableCursor: true,
        enableUserInteraction: true,
        enableElementHighlighting: true,
        soundFont: 'vendor/sonivox.sf2',
        scrollMode: 'off',
      },
      display: {
        layoutMode: 'horizontal',
        scale: 0.95,
        padding: [12, 18],
      },
    });
    this.api.scoreLoaded.on(() => {
      const score = this.api.score;
      if (score && score.tracks && score.tracks[0]) {
        this.keyFifths = (score.tracks[0].staves && score.tracks[0].staves[0] &&
          score.tracks[0].staves[0].bars && score.tracks[0].staves[0].bars[0] &&
          score.tracks[0].staves[0].bars[0].keySignature) || 0;
        this.applyInstrument(this.currentInstrument());
      }
      this.buildPanels();
      if (this.autoPlay) {
        this.autoPlay = false;
        this.startAutoPlay();
      }
    });
    // MusicXML 載入／解析失敗時顯示錯誤，避免播放頁空白無提示
    this.api.error.on((err) => {
      if (this._loadErrorShown) return;
      this._loadErrorShown = true;
      const msg = (err && (err.message || err.error)) || bi('MusicXML 載入失敗（格式可能不受支援）', 'MusicXML load failed (format may be unsupported)');
      showPlayError(bi('⚠ MusicXML 載入失敗：', '⚠ MusicXML load failed: ') + msg);
    });
    this.api.playedBeatChanged.on((e) => {
      // alphaTab 傳入目前播放的 beat（某些版本為陣列）
      const beat = Array.isArray(e) ? e[0] : e;
      if (beat) this.onBeat(beat);
    });
    this.api.playerFinished.on(() => { this.onFinished(); });
    this.api.playerStateChanged.on((e) => {
      const stateName = e && e.state !== undefined ? e.state : (e || 0);
      const playing = stateName === 1 || stateName === 'Playing';
      $('btn-play-toggle').textContent = playing ? bi('⏸ 暫停', '⏸ Pause') : bi('▶ 播放', '▶ Play');
    });
    this.initialized = true;
  },

  currentInstrument() {
    const s = this.settings || defaultSettings();
    const ins = instrumentById(s.instrument);
    if (ins.program != null) return ins.program;
    // 依譜面：MusicXML 指定者，否則管風琴
    const det = this.detectedProgram;
    if (det && det.program != null) return det.program;
    return 19;
  },
  applyInstrument(program) {
    try {
      const track = this.api && this.api.score && this.api.score.tracks[0];
      if (!track) return;
      const pi = track.playbackInfo;
      if (!pi || typeof pi !== 'object') return;
      // alphaTab 1.8.4 的模型：program 是 playbackInfo 的「音色」欄位（播放器直接讀它），
      // 而 primary/secondaryChannel 只是 MIDI 頻道編號（number）——把 channel 當物件設
      // .program 會在 strict mode 拋「Cannot create property 'program' on number」並中斷
      // loadMidiForScore()（轉譜 MusicXML 產生的譜一定踩到）。只在 channel 真的是物件時
      // 才同步 program（相容其他模型），number 時略過即可。
      pi.program = program;
      if (pi.primaryChannel && typeof pi.primaryChannel === 'object') pi.primaryChannel.program = program;
      if (pi.secondaryChannel && typeof pi.secondaryChannel === 'object') pi.secondaryChannel.program = program;
      this.api.loadMidiForScore();
    } catch (e) { console.warn('instrument apply failed', e); }
  },

  async load(song, songId, settings, meta, xmlText) {
    this.song = song; this.songId = songId; this.settings = settings; this.meta = meta;
    this.detectedProgram = state.detectedProgram;
    this.beats = [];
    this.repeatLeft = settings.repeat === 0 ? Infinity : settings.repeat;
    this._loadErrorShown = false;
    await this.init();
    this.xmlText = xmlText != null
      ? xmlText
      : await fetch(musicXmlSource(songId).url).then((r) => r.text());
    // api.load(string) 會被視為 URL，因此以 Uint8Array 傳入 MusicXML 內容
    try {
      this.api.load(new Uint8Array(new TextEncoder().encode(this.xmlText)));
    } catch (e) {
      this._loadErrorShown = true;
      showPlayError(bi('⚠ MusicXML 載入失敗：', '⚠ MusicXML load failed: ') + (e && e.message ? e.message : e));
    }
  },

  /* ---------- 簡譜 / 歌詞面板 ---------- */
  buildPanels() {
    const score = this.api.score;
    const jpRoot = $('jianpu-root');
    const lyRoot = $('lyrics-root');
    jpRoot.innerHTML = '';
    lyRoot.innerHTML = '';
    this.beats = [];
    if (!score || !score.tracks || !score.tracks[0]) return;

    const staff = score.tracks[0].staves[0];
    const bars = staff ? staff.bars : [];
    const tonicPc = fifthsToPc(this.keyFifths);
    let midiTonic = tonicPc + 60;
    // 以第一個音符為基準調整基音八度（簡譜慣例）
    let firstPitch = null;
    for (const bar of bars) {
      for (const voice of bar.voices) {
        for (const beat of voice.beats) {
          const n = beat.notes && beat.notes[0];
          if (n && !n.isRest && n.realValue !== undefined) { firstPitch = n.realValue; break; }
        }
        if (firstPitch != null) break;
      }
      if (firstPitch != null) break;
    }
    if (firstPitch != null) {
      while (firstPitch - midiTonic >= 12) midiTonic += 12;
      while (firstPitch - midiTonic < 0) midiTonic -= 12;
    }

    let jpLine = document.createElement('div');
    jpLine.className = 'jp-line';
    let lyLine = document.createElement('div');
    lyLine.className = 'ly-line';

    let barIndex = 0;
    for (const bar of bars) {
      const jpBar = document.createElement('span');
      jpBar.className = 'jp-measure' + (barIndex === 0 ? ' first' : '');
      let jpContent = '';
      const lyBar = document.createElement('span');
      lyBar.className = 'ly-group';
      let hasNote = false;
      for (const voice of bar.voices) {
        for (const beat of voice.beats) {
          const n = beat.notes && beat.notes[0];
          const lyricText = lyricOf(beat);
          const cell = document.createElement('span');
          cell.className = 'jp-cell';
          let inner = '';
          if (n && !n.isRest) {
            const pitch = n.realValue !== undefined ? n.realValue : (n.pitch || 60);
            // MusicXML 拼法（n.accidentalMode：3=♯ 5=♭ 等）優先；無則依調號傾向推算
            const accMode = n.accidentalMode !== undefined ? n.accidentalMode : (n.tone && n.tone.accidentalMode);
            const { num, cls, acc } = degreeOf(pitch, tonicPc, midiTonic, accMode, this.keyFifths);
            const dur = beat.duration || 4;
            const underline = dur >= 8 ? Math.min(3, Math.round(Math.log2(dur / 4))) : 0;
            const dotted = !!beat.isDotted;
            if (acc) {
              const a = document.createElement('span');
              a.className = 'jp-acc';
              a.textContent = acc;
              cell.appendChild(a);
            }
            const numEl = document.createElement('span');
            numEl.className = 'jp-num ' + cls;
            numEl.textContent = num;
            cell.appendChild(numEl);
            if (dotted) {
              const d = document.createElement('span');
              d.className = 'jp-dot';
              d.textContent = '·';
              cell.appendChild(d);
            }
            if (underline > 0) {
              const durEl = document.createElement('span');
              durEl.className = 'jp-dur';
              for (let k = 1; k <= underline; k++) {
                const u = document.createElement('span');
                u.className = 'u' + k;
                durEl.appendChild(u);
              }
              cell.appendChild(durEl);
            }
            hasNote = true;
          } else {
            const r = document.createElement('span');
            r.className = 'jp-rest';
            r.textContent = '𝄽';
            cell.appendChild(r);
          }
          const ly = document.createElement('span');
          ly.className = 'jp-lyric';
          ly.textContent = lyricText;
          cell.appendChild(ly);
          jpBar.appendChild(cell);
          // 歌詞行
          const lyCell = document.createElement('span');
          lyCell.className = 'ly-cell';
          if (lyricText) {
            const t = document.createElement('span');
            t.className = 'ly-text';
            t.textContent = lyricText;
            lyCell.appendChild(t);
          } else {
            const t = document.createElement('span');
            t.className = 'ly-text ly-empty';
            t.textContent = '\u00a0';
            lyCell.appendChild(t);
          }
          lyBar.appendChild(lyCell);
          this.beats.push({ beat, jpCell: cell, lyCell, jpNum: cell.querySelector('.jp-num'), lyText: lyCell.querySelector('.ly-text') });
        }
      }
      if (hasNote) {
        jpLine.appendChild(jpBar);
        lyLine.appendChild(lyBar);
      }
      barIndex++;
    }
    jpRoot.appendChild(jpLine);
    lyRoot.appendChild(lyLine);
  },

  onBeat(beat) {
    const rec = this.beats.find((b) => b.beat === beat);
    if (!rec) return;
    this.beats.forEach((b) => {
      if (b.jpNum) b.jpNum.classList.remove('active');
      if (b.lyText) b.lyText.classList.remove('active');
    });
    if (rec.jpNum) rec.jpNum.classList.add('active');
    if (rec.lyText) rec.lyText.classList.add('active');
    if (this.settings.autoscroll) {
      scrollPanelTo(rec.jpCell, $('jianpu-root'));
      scrollPanelTo(rec.lyCell, $('lyrics-root'));
    }
  },

  onFinished() {
    $('btn-play-toggle').textContent = bi('▶ 播放', '▶ Play');
    // 播放清單模式：自動接續下一首
    if (this.plQueue) {
      this.advanceQueue();
      return;
    }
    if (this.repeatLeft === Infinity) {
      this.api.play();
      return;
    }
    this.repeatLeft -= 1;
    if (this.repeatLeft > 0) {
      this.api.play();
      return;
    }
    if (this.settings.returnToSongs) {
      toast(bi('播放完成，回到選曲參考曲目', 'Playback finished; returning to the repertoire list'));
      // 回到 songs（保留 stack）
      while (state.stack.length && state.stack[state.stack.length - 1] !== 'songs') state.stack.pop();
      if (state.stack.length) {
        showView('songs', { title: bi('選曲參考曲目', 'Suggested Repertoire') });
      } else {
        state.stack = ['home', 'songs'];
        showView('songs', { title: bi('選曲參考曲目', 'Suggested Repertoire') });
      }
    }
  },

  // 播放清單接續：下一首（音樂播完自動、PDF-only 由「⏭ 下一首」按鈕觸發）
  advanceQueue() {
    if (!this.plQueue) return;
    if (this.plIdx < this.plQueue.length - 1) {
      this.plIdx++;
      this.playNextInQueue();
    } else {
      this.plQueue = null;
      this.plIdx = 0;
      toast(bi('播放清單播放完成 🎉', 'Playlist finished 🎉'));
    }
  },

  playNextInQueue() {
    const it = this.plQueue[this.plIdx];
    state.song = it.song;
    state.songId = it.id;
    state.playMetaSunday = it.sundayName;
    state.playMetaYear = it.year;
    state.settings = Object.assign(loadSettings(it.id), { repeat: 1 });
    state.previewXml = null;
    state.playlistAuto = true;
    renderPlay();
  },

  // 音訊引擎非同步就緒：自動播放需重試直到真正開始
  startAutoPlay() {
    const tryPlay = () => { try { this.api.play(); } catch (e) { /* ignore */ } };
    tryPlay();
    let n = 0;
    const timer = setInterval(() => {
      n++;
      if (this.api && this.api.isPlaying === true) {
        clearInterval(timer);
        return;
      }
      if (n > 25) { clearInterval(timer); return; }
      tryPlay();
    }, 200);
  },
};

function lyricOf(beat) {
  const l = beat.lyrics;
  if (!l || !l.length) return '';
  const first = l[0];
  if (typeof first === 'string') return first;
  if (first && first.text) return first.text;
  return '';
}
function scrollPanelTo(el, container) {
  if (!el || !container) return;
  const target = el.offsetLeft - container.clientWidth / 3;
  container.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  container.scrollTop = 0;
}

/* =====================================================================
 * 播放頁 — 顯示
 * ===================================================================== */
// MusicXML 載入失敗時顯示錯誤訊息（取代空白播放頁）
function showPlayError(msg) {
  const err = $('play-nomusic');
  err.hidden = false;
  err.textContent = msg;
  err.style.whiteSpace = 'pre-line';
  $('panel-staff').hidden = true;
  $('panel-jianpu').hidden = true;
  $('panel-lyrics').hidden = true;
  $('play-pdf').hidden = true;
  $('btn-play-toggle').disabled = true;
  $('btn-play-stop').disabled = true;
}

async function renderPlay() {
  const song = state.song;
  const settings = state.settings || loadSettings(state.songId);
  const meta = state.idx[state.songId];

  $('play-title').textContent = songDisplayName(song);
  const years = state.playMetaYear || (song.years ? song.years.join('、') : (state.year && state.year !== '所有主日彌撒曲目' ? state.year : ''));
  const sundayName = state.playMetaSunday || (state.sunday ? state.sunday.name : '');
  state.playMetaSunday = null;
  state.playMetaYear = null;
  $('play-meta').textContent =
    `${years ? years + '｜' : ''}${sundayName}｜KEY 調整 ${settings.key} 半音 Key: ${settings.key} semitone(s)｜速度 ${settings.speed}% Speed: ${settings.speed}%｜音量 ${settings.volume}% Volume: ${settings.volume}%`;

  const hasMx = !!state.previewXml || !!musicXmlSource(state.songId);
  // 面板顯示設定
  $('panel-staff').hidden = !settings.showStaff;
  $('panel-jianpu').hidden = !settings.showJianpu;
  $('panel-lyrics').hidden = !settings.showLyrics;
  $('play-pdf').hidden = true;

  if (hasMx) {
    $('play-nomusic').hidden = true;
    Player.autoPlay = !!state.playlistAuto;
    state.playlistAuto = false;
    await Player.load(song, state.songId, settings, meta, state.previewXml || undefined);
    // 應用播放參數
    applyPlaySettings(settings, false);
    $('btn-play-toggle').disabled = false;
    $('btn-play-stop').disabled = false;
  } else {
    $('panel-staff').hidden = true;
    $('panel-jianpu').hidden = true;
    $('panel-lyrics').hidden = true;
    state.playlistAuto = false;
    const u = uploadOf(state.songId);
    if (Player.plQueue && u.pdf) {
      // 播放清單流程：此曲僅可預覽 → 開 PDF 看譜演唱（不播放音樂）
      $('play-nomusic').hidden = true;
      $('play-pdf').hidden = false;
      $('play-pdf-frame').src = uploadUrl(state.songId, 'pdf');
      $('btn-play-next').hidden = Player.plIdx >= Player.plQueue.length - 1;
      $('play-meta').textContent =
        `${years ? years + '｜' : ''}${sundayName}｜${bi('此曲未上傳 MusicXML，顯示樂譜 PDF 供演唱', 'No MusicXML for this song; showing the score PDF for singing')}`;
    } else {
      $('play-pdf').hidden = true;
      $('play-pdf-frame').src = '';
      $('play-nomusic').hidden = false;
      $('play-nomusic').textContent =
        bi('此曲目尚未上傳 MusicXML 檔案，無法播放。\n請按「‹ 返回」到「參數設置」頁上傳 MusicXML，\n或使用「🎼 轉譜工具」以簡譜輸入快速產生 MusicXML。', 'No MusicXML uploaded for this song — it cannot be played.\nPress “‹ Back” and upload MusicXML on the “Params” page,\nor use the “Notation Converter” to generate MusicXML quickly from jianpu input.');
      $('play-nomusic').style.whiteSpace = 'pre-line';
    }
    $('btn-play-toggle').disabled = true;
    $('btn-play-stop').disabled = true;
  }

  // 歌詞字體
  $('lyrics-root').style.fontSize = settings.lyricsSize + '%';
  syncPopup(settings);
  showView('play', { title: bi('播放', 'Play') });
}

function applyPlaySettings(s, applyInstrument = true) {
  const api = Player.api;
  if (!api || !api.score) return;
  try { api.masterVolume = s.volume / 100; } catch (e) { /* ignore */ }
  try { api.playbackSpeed = s.speed / 100; } catch (e) { /* ignore */ }
  try {
    if (api.score.tracks) {
      api.changeTrackTranspositionPitch(api.score.tracks, s.key);
    }
  } catch (e) { /* ignore */ }
  if (applyInstrument) Player.applyInstrument(Player.currentInstrument());
}

$('btn-play-toggle').addEventListener('click', () => {
  if (Player.api) {
    applyPlaySettings(state.settings || loadSettings(state.songId));
    Player.api.playPause();
  }
});
$('btn-play-stop').addEventListener('click', () => {
  if (Player.api) Player.api.stop();
});
$('btn-play-next').addEventListener('click', () => { Player.advanceQueue(); });
$('btn-play-back').addEventListener('click', () => {
  // 返回（轉譜工具預覽→轉譜工具；播放清單→播放清單；否則回選曲參考曲目）
  if (Player.api) Player.api.stop();
  $('btn-play-toggle').textContent = bi('▶ 播放', '▶ Play');
  Player.plQueue = null;
  state.playlistAuto = false;
  state.stack.pop(); // 移除 'play'
  const to = state.stack[state.stack.length - 1];
  if (to === 'converter') { renderConverter(); return; }
  if (to === 'playlist') { renderPlaylist(); return; }
  while (state.stack.length && state.stack[state.stack.length - 1] !== 'songs') state.stack.pop();
  if (state.stack.length) {
    renderSongs();
  } else {
    state.stack = ['home', 'songs'];
    renderSongs();
  }
});

/* =====================================================================
 * 浮動控制面板
 * ===================================================================== */
const POPUP_KEY = 'massmusic.popup';
function popupPos() {
  try { return JSON.parse(localStorage.getItem(POPUP_KEY)); } catch (e) { return null; }
}
function syncPopup(s) {
  $('pop-vol').value = s.volume; $('pop-vol-v').textContent = s.volume;
  $('pop-key').value = s.key; $('pop-key-v').textContent = s.key;
  $('pop-speed').value = s.speed; $('pop-speed-v').textContent = s.speed + '%';
  $('pop-instrument').innerHTML = INSTRUMENTS.map((i) =>
    `<option value="${i.id}" ${i.id === s.instrument ? 'selected' : ''}>${i.name}</option>`).join('');
}
function updateSetting(partial) {
  state.settings = Object.assign({}, state.settings || defaultSettings(), partial);
  saveSettings(state.songId, state.settings);
  applyPlaySettings(state.settings);
}
$('pop-vol').addEventListener('input', () => {
  $('pop-vol-v').textContent = $('pop-vol').value;
  updateSetting({ volume: +$('pop-vol').value });
});
$('pop-key').addEventListener('input', () => {
  $('pop-key-v').textContent = $('pop-key').value;
  updateSetting({ key: +$('pop-key').value });
  $('play-meta').textContent = $('play-meta').textContent
    .replace(/KEY 調整 -?\d+ 半音[^｜]*/, `KEY 調整 ${$('pop-key').value} 半音 Key: ${$('pop-key').value} semitone(s)`);
});
$('pop-speed').addEventListener('input', () => {
  $('pop-speed-v').textContent = $('pop-speed').value + '%';
  updateSetting({ speed: +$('pop-speed').value });
  $('play-meta').textContent = $('play-meta').textContent
    .replace(/速度 \d+%[^｜]*/, `速度 ${$('pop-speed').value}% Speed: ${$('pop-speed').value}%`);
});
$('pop-instrument').addEventListener('change', () => {
  const v = $('pop-instrument').value;
  state.settings.instrument = v;
  saveSettings(state.songId, state.settings);
  if (Player.api && Player.api.score) {
    Player.applyInstrument(Player.currentInstrument());
    toast(bi('樂器已更新（需重新播放以套用音色）', 'Instrument updated (restart playback to apply the tone)'));
  }
});

$('btn-popup-toggle').addEventListener('click', () => { openPopup(); });
$('popup-close').addEventListener('click', () => { closePopup(); });
$('popup-min').addEventListener('click', () => { minimizePopup(); });
$('popup-mini').addEventListener('click', () => { openPopup(); });

function openPopup() {
  const pos = popupPos();
  if (pos) {
    $('popup').style.left = pos.left + 'px';
    $('popup').style.top = pos.top + 'px';
    $('popup').style.right = 'auto';
  }
  $('popup').hidden = false;
  $('popup-mini').hidden = true;
}
function closePopup() { $('popup').hidden = true; $('popup-mini').hidden = false; }
function minimizePopup() { closePopup(); }
function dragPopup() {
  const p = $('popup');
  let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false;
  const head = $('popup-head');
  head.addEventListener('mousedown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    dragging = true;
    sx = e.clientX; sy = e.clientY;
    ox = p.offsetLeft; oy = p.offsetTop;
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    p.style.left = (ox + e.clientX - sx) + 'px';
    p.style.top = (oy + e.clientY - sy) + 'px';
    p.style.right = 'auto';
  });
  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    document.body.style.userSelect = '';
    localStorage.setItem(POPUP_KEY, JSON.stringify({ left: p.offsetLeft, top: p.offsetTop }));
  });
}
dragPopup();

/* =====================================================================
 * 啟動
 * ===================================================================== */
(async function boot() {
  try {
    await loadData();
    await loadUploadStatus();
  } catch (e) {
    $('home-cards').innerHTML = '<p style="color:#a33">無法載入音樂庫資料。請以本地伺服器開啟（見 README）。 Could not load the music library — please open it through the local server (see README).</p>';
    console.error(e);
    return;
  }
  $('topbar-ver').textContent = APP_VERSION;
  state.themePref = loadThemePref();
  applySiteTheme();
  loadPlaylist(); // 還原播放清單（需 library / uploads 已載入）
  renderHome();
  showView('home', { title: bi('主日彌撒歌曲播放程式', 'Sunday Mass Music Player') });
  $('board-submit').addEventListener('click', submitMessage);
  $('board-content').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submitMessage(); }
  });
  loadMessages();
})();
