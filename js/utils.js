'use strict';

/* =====================================================================
 * 純函式工具（無 DOM 依賴）：
 * - 瀏覽器：以 window.MusicUtils 提供（在 app.js 之前載入）
 * - Node 測試：module.exports（tests/logic.test.js 使用）
 * ===================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MusicUtils = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  // HTML 跳脫
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  // fifths -> 主音音級（C=0）
  function fifthsToPc(fifths) {
    const map = { 0: 0, 1: 7, 2: 2, 3: 9, 4: 4, 5: 11, 6: 6, '-1': 5, '-2': 10, '-3': 3, '-4': 8, '-5': 1, '-6': 6 };
    return map[fifths] !== undefined ? map[fifths] : 0;
  }

  // 高低八度 class（簡譜上下加點；±12 單點、±24 雙點、±36 三點）
  function octaveCls(pitch, midiTonic) {
    const rel = pitch - midiTonic;
    const oct = Math.floor(Math.abs(rel) / 12);
    if (oct === 0) return '';
    if (rel > 0) return oct === 1 ? 'hi' : oct === 2 ? 'hi2' : 'hi3';
    return oct === 1 ? 'lo' : oct === 2 ? 'lo2' : 'lo3';
  }

  // OCR tokens（{text,x,y}，Vision 座標 y 由下往上 0-1）→ 依行排序的數字項目。
  // 只保留含數字的 token（歌詞等忽略），依 y 分行、x 由左至右。
  function ocrDigitRows(tokens) {
    const items = [];
    for (const t of tokens || []) {
      const text = String((t && t.text) || '');
      const ds = text.replace(/[^0-9]/g, '');
      if (!ds || typeof t.x !== 'number' || typeof t.y !== 'number') continue;
      for (const d of ds) items.push({ d, x: t.x, y: t.y });
    }
    if (!items.length) return [];
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    let cur = null;
    for (const it of items) {
      if (!cur || Math.abs(cur.y - it.y) > 0.03) {
        cur = { y: it.y, list: [] };
        rows.push(cur);
      }
      cur.list.push(it);
    }
    return rows;
  }

  // OCR tokens → 依行排序的簡譜數字字串（回傳各行）。
  function assembleJianpuDigits(tokens) {
    return ocrDigitRows(tokens).map((r) => r.list.map((i) => i.d).join(' '));
  }

  // 一行數字 → 依拍數分組為小節（每個數字視為 1 拍）。
  // 視覺 x 間隙：若第一小節後出現明顯大間隙且尚未滿拍，視為弱起（不完全小節）。
  // 回傳如 '| 5 6 7 1 | 2 3 4 5 |'。
  function groupMeasures(items, beatsPerMeasure) {
    const beats = (beatsPerMeasure > 0 && beatsPerMeasure <= 32) ? beatsPerMeasure : 4;
    const xs = items.map((i) => i.x);
    const gaps = [];
    for (let i = 1; i < items.length; i++) gaps.push(xs[i] - xs[i - 1]);
    const sorted = [...gaps].sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    const thresh = Math.max(median * 2.5, 0.03);

    const measures = [];
    let cur = [items[0]];
    let acc = 1;   // 已累積拍數（每數字 1 拍）
    let first = true;
    for (let i = 1; i < items.length; i++) {
      const gap = xs[i] - xs[i - 1];
      if (acc >= beats) {
        // 滿拍即換小節
        measures.push(cur); cur = [items[i]]; acc = 1; first = false;
      } else if (first && gap > thresh && acc < beats) {
        // 第一小節是弱起（視覺小節線早於滿拍）
        measures.push(cur); cur = [items[i]]; acc = 1; first = false;
      } else {
        cur.push(items[i]); acc += 1;
      }
    }
    measures.push(cur);
    return measures.map((m) => '| ' + m.map((i) => i.d).join(' ')).join(' ') + ' |';
  }

  // OCR tokens → 已分好小節的簡譜字串（取數字最多的一行作為主旋律）。
  // beatsPerMeasure = 每小節四分音符拍數（由 M: 換算，預設 4）。
  function ocrTokensToJianpu(tokens, beatsPerMeasure) {
    const rows = ocrDigitRows(tokens);
    if (!rows.length) return '';
    const best = rows.reduce((a, b) => (b.list.length > a.list.length ? b : a)).list;
    return groupMeasures(best, beatsPerMeasure);
  }

  // 音高 → 簡譜音級。回傳 { num: 1-7, cls: 八度class, acc: ''|'♯'|'♭'|'𝄪'|'𝄫' }
  // 判定順序：
  //   1) 調內音（命中轉位後音階）→ 無升降
  //   2) MusicXML 明確拼法（accMode：alphaTab AccidentalMode，3=♯ 4=𝄪 5=♭ 6=𝄫）
  //   3) 最近音級；平手時依調號傾向（fifths<0 偏 ♭，否則偏 ♯）
  function degreeOf(pitch, tonicPc, midiTonic, accMode, fifths) {
    const pattern = [0, 2, 4, 5, 7, 9, 11]; // 大調音階的半音偏移
    const pc = ((pitch % 12) + 12) % 12;
    const scale = pattern.map((o) => (o + tonicPc) % 12);

    // 1) 調內音
    const exact = scale.indexOf(pc);
    if (exact >= 0) {
      return { num: exact + 1, cls: octaveCls(pitch, midiTonic), acc: '' };
    }

    // 2) MusicXML 明確拼法
    if (accMode === 3 || accMode === 4 || accMode === 5 || accMode === 6) {
      const dir = (accMode === 3 || accMode === 4) ? 1 : -1;
      const mag = (accMode === 4 || accMode === 6) ? 2 : 1;
      for (let i = 0; i < 7; i++) {
        let d = pc - scale[i];
        if (d > 6) d -= 12;
        if (d < -6) d += 12;
        if (d === dir * mag) {
          const acc = dir === 1 ? (mag === 2 ? '𝄪' : '♯') : (mag === 2 ? '𝄫' : '♭');
          return { num: i + 1, cls: octaveCls(pitch, midiTonic), acc };
        }
      }
    }

    // 3) 最近音級（平手取決於調號傾向）
    let best = 0, bestD = 99, tie = [0];
    for (let i = 0; i < 7; i++) {
      let d = Math.abs(pc - scale[i]);
      if (d > 6) d = 12 - d;
      if (d < bestD) { bestD = d; best = i; tie = [i]; }
      else if (d === bestD) tie.push(i);
    }
    if (tie.length > 1) {
      const flatLean = (fifths || 0) < 0;
      const upper = tie.reduce((a, b) => (scale[a] > scale[b] ? a : b));
      const lower = tie.reduce((a, b) => (scale[a] < scale[b] ? a : b));
      best = flatLean ? upper : lower; // 偏♭取上鄰，偏♯取下鄰
    }
    let diff = pc - scale[best];
    if (diff > 6) diff -= 12;
    if (diff < -6) diff += 12;
    const acc = diff === 1 ? '♯' : diff === -1 ? '♭' : diff === 2 ? '𝄪' : diff === -2 ? '𝄫' : '';
    return { num: best + 1, cls: octaveCls(pitch, midiTonic), acc };
  }

  return { esc, fifthsToPc, degreeOf, assembleJianpuDigits, groupMeasures, ocrTokensToJianpu };
});
