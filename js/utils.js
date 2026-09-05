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

  /* =====================================================================
   * 禮儀曆（天主教通用曆；主顯節依台灣慣例移至 1/2-1/8 間的主日）
   * ===================================================================== */

  // 復活節（格里曆 computus，Meeus 算法）
  function easterSunday(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(year, month - 1, day);
  }

  function addDays(date, n) {
    const r = new Date(date);
    r.setDate(r.getDate() + n);
    return r;
  }

  // 將臨期第一主日（11/27 起第一個主日）
  function adventSunday(year) {
    const d = new Date(year, 10, 27);
    return addDays(d, (7 - d.getDay()) % 7);
  }

  function sundayOnOrAfter(date) {
    return addDays(date, (7 - date.getDay()) % 7);
  }

  const DAY_MS = 86400000;

  // 某日期對應的主日/節日。回傳 { cycle, name, isSunday, isFeast }；
  // cycle = 甲年/乙年/丙年；name 為不帶年級前綴的標準名稱（如「常年期第18主日」）。
  // 平日（非主日且非節日）回 null。
  function liturgicalDay(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const Y = d.getFullYear();
    const advent = adventSunday(Y);
    const cycYear = d >= advent ? Y + 1 : Y;   // 將臨期起算下一個禮儀年
    const cycle = ['丙年', '甲年', '乙年'][cycYear % 3];
    const E = easterSunday(cycYear);
    const A = adventSunday(cycYear - 1);   // 本禮儀年的將臨期季節（始於上一個西曆年的 11 月底）
    const christKing = addDays(adventSunday(cycYear), -7);
    const ashWed = addDays(E, -46);
    const pentecost = addDays(E, 49);
    const trinity = addDays(E, 56);
    const corpus = addDays(E, 63);
    const epiphanySun = sundayOnOrAfter(new Date(cycYear, 0, 2)); // 主顯節移至 1/2-1/8 間的主日
    const baptism = addDays(epiphanySun, 7);                      // 主顯節後的主日
    const lent1 = addDays(ashWed, (7 - ashWed.getDay()) % 7);
    // 聖家節：聖誕後的主日（12/25 是主日時提前到 12/30 週五）
    const C = cycYear - 1;
    const christmas = new Date(C, 11, 25);
    const holyFamily = christmas.getDay() === 0
      ? new Date(C, 11, 30)
      : sundayOnOrAfter(new Date(C, 11, 26));
    const isSunday = d.getDay() === 0;
    const same = (x) => x.getTime() === d.getTime();

    // 固定日期節日（含落在主日的情況，優先於一般主日）
    const fixed = {
      '1-1': '天主之母節', '6-29': '聖伯鐸及聖保祿宗徒節',
      '7-9': '中華主保-聖趙榮及中華殉道諸聖節', '8-6': '耶穌顯聖容',
      '8-15': '聖母蒙召升天節', '11-1': '諸聖節', '11-2': '追思已亡',
      '12-24': '耶穌聖誕前夕彌撒', '12-25': '耶穌聖誕天明彌撒',
    };
    const fk = `${d.getMonth() + 1}-${d.getDate()}`;
    if (fixed[fk]) return { cycle, name: fixed[fk], isSunday, isFeast: true };
    if (same(epiphanySun)) return { cycle, name: '主顯節', isSunday: true, isFeast: true };
    if (same(holyFamily)) return { cycle, name: '聖家節彌撒', isSunday, isFeast: true };

    if (!isSunday) {
      if (same(ashWed)) return { cycle, name: '聖灰禮儀(週三)', isSunday: false, isFeast: true };
      if (same(addDays(E, -3))) return { cycle, name: '聖週四：主的晚餐彌撒', isSunday: false, isFeast: true };
      if (same(addDays(E, -2))) return { cycle, name: '聖週五：主受難日', isSunday: false, isFeast: true };
      if (same(addDays(E, -1))) return { cycle, name: '聖週六：復活前夕守夜禮', isSunday: false, isFeast: true };
      return null;
    }

    // ---- 主日 ----
    if (d >= A && d <= addDays(A, 27)) {
      return { cycle, name: `將臨期第${Math.floor((d - A) / DAY_MS / 7) + 1}主日`, isSunday: true, isFeast: false };
    }
    if (same(baptism)) return { cycle, name: '主受洗節', isSunday: true, isFeast: true };
    if (d > baptism && d < ashWed) {
      return { cycle, name: `常年期第${Math.floor((d - baptism) / DAY_MS / 7) + 1}主日`, isSunday: true, isFeast: false };
    }
    if (d >= lent1 && d < addDays(E, -7)) {
      return { cycle, name: `四旬期第${Math.floor((d - lent1) / DAY_MS / 7) + 1}主日`, isSunday: true, isFeast: false };
    }
    if (same(addDays(E, -7))) return { cycle, name: '聖枝主日', isSunday: true, isFeast: true };
    if (same(E)) return { cycle, name: '復活節主日', isSunday: true, isFeast: true };
    if (same(addDays(E, 42))) return { cycle, name: '耶穌升天節', isSunday: true, isFeast: true };
    if (d > E && d < pentecost) {
      const n = Math.floor((d - E) / DAY_MS / 7) + 1;
      if (n >= 2 && n <= 6) return { cycle, name: `復活期第${n}主日`, isSunday: true, isFeast: false };
    }
    if (same(pentecost)) return { cycle, name: '五旬節主日(聖神降臨節)', isSunday: true, isFeast: true };
    if (same(trinity)) return { cycle, name: '天主聖三節', isSunday: true, isFeast: true };
    if (same(corpus)) return { cycle, name: '基督聖體聖血節', isSunday: true, isFeast: true };

    // 常年期（復活期後）→ 耶穌基督普世君王節
    if (d > corpus && d <= christKing) {
      if (same(christKing)) return { cycle, name: '耶穌基督普世君王節', isSunday: true, isFeast: true };
      // 傳教節：10 月倒數第二個主日
      const lastOctSun = sundayOnOrAfter(new Date(cycYear, 9, 25));
      if (same(addDays(lastOctSun, -7))) return { cycle, name: '傳教節', isSunday: true, isFeast: true };
      const preLentCount = Math.ceil((ashWed - baptism) / DAY_MS / 7);
      const n = preLentCount + Math.floor((d - trinity) / DAY_MS / 7) + 1;
      return { cycle, name: `常年期第${n}主日`, isSunday: true, isFeast: false };
    }
    return null;
  }

  // 名稱正規化：去年級前綴、全形/中文數字、異名統一 → 便於與爬取的資料比對
  const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  function cnToNum(s) {
    if (/^十[一二三四五六七八九]$/.test(s)) return 10 + CN_NUM[s[1]];
    if (s === '十') return 10;
    if (CN_NUM[s]) return CN_NUM[s];
    return NaN;
  }
  function normalizeSundayName(name) {
    let n = String(name);
    n = n.replace(/[（(][^）)]*[)）]/g, '');           // 去括號：(週三)、(聖神降臨節)、(10月倒數第二主日)
    n = n.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    n = n.replace(/第([一二三四五六七八九十]+)(主日)/g, (m, num, suf) => {
      const v = cnToNum(num);
      return v ? '第' + v + suf : m;
    });
    n = n.replace(/^(?:甲|乙|丙)年/, '');               // 甲年耶穌基督普世君王節 → 耶穌基督普世君王節
    n = n.replace(/(?:甲|乙|丙)(?=常年期|四旬期|將臨期|聖週選曲)/g, ''); // 甲常年期第24主日 → 常年期第24主日（含名稱中間）
    n = n.replace(/^聖週選曲\s*/, '');
    const aliases = [
      ['主受洗日', '主受洗節'],
      ['復活主日', '復活節主日'],
      ['聖神降臨節主日', '五旬節主日'],
      ['天主聖三節主日', '天主聖三節'],
      ['基督聖體聖血節主日', '基督聖體聖血節'],
      ['耶穌升天節主日', '耶穌升天節'],
      ['聖母升天節', '聖母蒙召升天節'],
      ['聖伯鐸聖保祿宗徒慶日', '聖伯鐸及聖保祿宗徒節'],
      ['中華殉道聖人節', '中華主保-聖趙榮及中華殉道諸聖節'],
      ['農曆新年春節彌撒', '春節彌撒'],
      ['聖誕前夕', '耶穌聖誕前夕彌撒'],
    ];
    for (const [a, b] of aliases) n = n.replace(a, b);
    n = n.replace(/^黎明彌撒$/, '耶穌聖誕黎明彌撒');
    n = n.replace(/^子夜彌撒$/, '耶穌聖誕子夜彌撒');
    n = n.replace(/^聖家節$/, '聖家節彌撒');
    n = n.replace(/^諸聖節$/, '諸聖節');
    return n.trim();
  }

  // 在 sundays（[{name}]）中找與計算名稱匹配的項目。
  // 優先：正規化後完全相等 → 常年期同序號 → 子字串包含（任一方向）。
  function matchSundayName(sundays, computedName) {
    const c = normalizeSundayName(computedName);
    const cOrd = /^常年期第(\d+)主日$/.exec(c);
    let best = null;
    for (const s of sundays || []) {
      const n = normalizeSundayName(s.name);
      if (n === c) return s;
      if (cOrd) {
        const m = /^常年期第(\d+)主日$/.exec(n);
        if (m && m[1] === cOrd[1]) return s;
      }
      if (n.includes(c) || c.includes(n)) best = s;
    }
    return best;
  }

  // 日期 → 「2026年8月16日」
  function fmtDateCn(date) {
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  }

  // 今天的主日/節日推薦：
  // - 今天若是節日 → 直接推薦該節日（有資料才推薦）
  // - 否則以今天（主日）或本週主日為目標；資料缺該主日時，向 ±4 週就近找最近有選曲的主日
  // 回傳 { entry, cycle, main, note, targetDate }；entry 為配對到的資料項目（可能為 null）。
  function todaySundayInfo(today, lib) {
    const listFor = (d) => {
      const info = liturgicalDay(d);
      if (!info) return null;
      const list = (lib[info.cycle] && lib[info.cycle].sundays) || [];
      return { info, list };
    };
    const todayL = listFor(today);
    if (todayL && todayL.info.isFeast) {
      const hit = matchSundayName(todayL.list, todayL.info.name);
      if (hit) return { entry: hit, cycle: todayL.info.cycle, main: todayL.info.name, note: '', targetDate: today };
    }
    const target = today.getDay() === 0 ? today : sundayOnOrAfter(today);
    const tl = listFor(target);
    const main = tl ? tl.info.name : '';
    if (tl) {
      const hit = matchSundayName(tl.list, main);
      if (hit) return { entry: hit, cycle: tl.info.cycle, main, note: '', targetDate: target };
      for (let w = 1; w <= 4; w++) {
        for (const dir of [1, -1]) {
          const d = addDays(target, dir * w * 7);
          const l = listFor(d);
          if (!l) continue;
          const h = matchSundayName(l.list, l.info.name);
          if (h) {
            const note = `（${fmtDateCn(target)} ${main} 無選曲資料，顯示最近：${l.info.name} ${fmtDateCn(d)}）`;
            return { entry: h, cycle: l.info.cycle, main, note, targetDate: d };
          }
        }
      }
    }
    return { entry: null, cycle: tl ? tl.info.cycle : '', main, note: '（本主日無選曲資料）', targetDate: target };
  }

  /* ===== 中英雙語（UI 選單文字）=====
   * 除了歌詞與曲目資料（曲名等）外，所有選單文字顯示「中文 English」。
   * 天主教用語對照（避免混用新教用語）：
   *   彌撒 Mass ・ 主日 Sunday ・ 禮儀年 Liturgical Year ・ 進堂詠 Introit ・ 獻禮詠 Offertory
   *   領主詠 Communion ・ 禮成詠 Recessional ・ 聖神 Holy Spirit ・ 感恩祭 Eucharist
   */
  function bi(zh, en) {
    return zh + ' ' + en;
  }

  const CN_DIGITS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  function cnNumber(s) {
    if (!s) return 0;
    s = String(s).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)); // 全形數字 → 半形
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    if (s === '十') return 10;
    if (s.length === 1) return CN_DIGITS[s] || 0;
    const i = s.indexOf('十');
    if (i === -1) return 0;
    return ((i > 0 ? (CN_DIGITS[s[0]] || 0) : 1) * 10) + (i < s.length - 1 ? (CN_DIGITS[s[i + 1]] || 0) : 0);
  }
  const ORDINALS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth',
    'Tenth', 'Eleventh', 'Twelfth', 'Thirteenth', 'Fourteenth', 'Fifteenth', 'Sixteenth', 'Seventeenth',
    'Eighteenth', 'Nineteenth', 'Twentieth', 'Twenty-First', 'Twenty-Second', 'Twenty-Third', 'Twenty-Fourth',
    'Twenty-Fifth', 'Twenty-Sixth', 'Twenty-Seventh', 'Twenty-Eighth', 'Twenty-Ninth', 'Thirtieth',
    'Thirty-First', 'Thirty-Second', 'Thirty-Third', 'Thirty-Fourth'];
  function ordinalEn(n) { return ORDINALS[n - 1] || ''; }

  // 固定節日 → 天主教英文名稱（與禮儀曆用語一致）
  const FEAST_EN = {
    '耶穌基督普世君王節': 'Solemnity of Our Lord Jesus Christ, King of the Universe',
    '主受洗節': 'Baptism of the Lord',
    '主受洗日': 'Baptism of the Lord',
    '主顯節': 'Epiphany of the Lord',
    '五旬節主日(聖神降臨節)': 'Pentecost Sunday (Descent of the Holy Spirit)',
    '聖神降臨節主日': 'Pentecost Sunday',
    '基督聖體聖血節': 'Corpus Christi (Most Holy Body and Blood of Christ)',
    '基督聖體聖血節主日': 'Corpus Christi Sunday',
    '天主之母節': 'Solemnity of Mary, the Holy Mother of God',
    '天主聖三節': 'Solemnity of the Most Holy Trinity',
    '天主聖三節主日': 'Trinity Sunday',
    '復活主日': 'Easter Sunday',
    '復活節主日': 'Easter Sunday',
    '春節彌撒': 'Chinese New Year Mass',
    '農曆新年春節彌撒': 'Chinese New Year (Lunar New Year) Mass',
    '獻耶穌於聖殿節': 'Presentation of the Lord',
    '傳教節': 'World Mission Sunday',
    '傳教節(10月倒數第二主日)': 'World Mission Sunday',
    '耶穌升天節': 'Solemnity of the Ascension of the Lord',
    '耶穌升天節主日': 'Ascension Sunday',
    '耶穌聖誕前夕彌撒': 'Christmas Eve (Vigil) Mass',
    '耶穌聖誕天明彌撒': 'Christmas Mass During the Day',
    '耶穌聖誕子夜/黎明彌撒': 'Christmas Mass at Midnight / Dawn',
    '耶穌聖誕子夜彌撒': 'Christmas Mass at Midnight',
    '耶穌聖誕黎明彌撒': 'Christmas Mass at Dawn',
    '耶穌顯聖容': 'Transfiguration of the Lord',
    '聖伯鐸及聖保祿宗徒': 'Feast of Saints Peter and Paul, Apostles',
    '聖伯鐸及聖保祿宗徒節': 'Feast of Saints Peter and Paul, Apostles',
    '聖伯鐸聖保祿宗徒慶日': 'Solemnity of Saints Peter and Paul, Apostles',
    '聖家節': 'Feast of the Holy Family',
    '聖家節彌撒': 'Feast of the Holy Family — Mass',
    '聖母升天節': 'Assumption of the Blessed Virgin Mary',
    '聖母蒙召升天節': 'Assumption of the Blessed Virgin Mary',
    '聖灰禮儀(週三)': 'Ash Wednesday',
    '聖灰禮儀（週三）': 'Ash Wednesday',
    '聖誕前夕': 'Christmas Eve',
    '聖週五：主受難日': 'Good Friday: The Passion of the Lord',
    '聖週六：復活前夕守夜禮': 'Holy Saturday: The Easter Vigil',
    '聖週四：主的晚餐彌撒': 'Holy Thursday: Mass of the Lord’s Supper',
    '聖週四：祝聖聖油彌撒': 'Holy Thursday: Chrism Mass',
    '諸聖節': 'Solemnity of All Saints',
    '追思已亡': 'Commemoration of All the Faithful Departed (All Souls)',
    '黎明彌撒': 'Christmas Mass at Dawn',
    '子夜彌撒': 'Christmas Mass at Midnight',
    '中華主保-聖趙榮及中華殉道諸聖節': 'Feast of St. John Zhao Rong and the Chinese Martyrs',
    '中華殉道聖人節主日': 'Sunday of the Holy Chinese Martyrs',
    '聖枝主日': 'Palm Sunday of the Lord’s Passion',
  };

  // 主日/節日名稱 → 天主教英文對照（資料本身不翻譯，僅附加英文；無對照回 ''）
  function sundayNameEn(name) {
    if (!name) return '';
    let n = name.trim();
    const yearMatch = n.match(/^(甲年|乙年|丙年|甲|乙|丙)/);
    const yearEn = yearMatch ? { 甲: 'Year A', 乙: 'Year B', 丙: 'Year C' }[yearMatch[1].charAt(0)] : '';
    n = n.replace(/^(甲年|乙年|丙年|甲|乙|丙)/, '');
    const parts = n.split('/').map((p) => p.trim().replace(/\)+$/, '').replace(/^(甲|乙|丙)/, '')).filter(Boolean);
    const out = [];
    // 固定節日對照：以「去除括號與空白」的 key 查表（處理全形/半形括號、空格差異）
    const normKey = (s) => s.replace(/[（）()\s]/g, '');
    const FEAST_NORM = {};
    for (const k of Object.keys(FEAST_EN)) FEAST_NORM[normKey(k)] = FEAST_EN[k];
    for (const p of parts) {
      // 規律編號主日：常年期/將臨期/四旬期/復活期 第N主日
      const m = p.match(/^(常年期|將臨期|四旬期|復活期)第(.+?)主日$/);
      if (m) {
        const season = { 常年期: 'in Ordinary Time', 將臨期: 'of Advent', 四旬期: 'of Lent', 復活期: 'of Easter' }[m[1]];
        const ord = ordinalEn(cnNumber(m[2]));
        if (season && ord) { out.push(`${ord} Sunday ${season}`); continue; }
      }
      const pw = p.replace(/^聖週選曲\s*/, '');
      if (FEAST_NORM[normKey(pw)]) { out.push(FEAST_NORM[normKey(pw)]); continue; }
      if (FEAST_NORM[normKey(p)]) { out.push(FEAST_NORM[normKey(p)]); continue; }
    }
    if (!out.length) return '';
    const body = out.join(' / ');
    return yearEn ? `${yearEn}: ${body}` : body;
  }

  // 禮儀年 → Year A/B/C
  function cycleEn(cycle) {
    return { 甲年: 'Year A', 乙年: 'Year B', 丙年: 'Year C' }[cycle] || '';
  }

  return {
    esc, fifthsToPc, degreeOf, assembleJianpuDigits, groupMeasures, ocrTokensToJianpu,
    easterSunday, adventSunday, liturgicalDay, normalizeSundayName, matchSundayName, todaySundayInfo, fmtDateCn,
    bi, sundayNameEn, cycleEn,
  };
});
