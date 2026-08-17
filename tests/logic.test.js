'use strict';

/* 前端純函式單元測試（零依賴，node 直接執行）：
 *    node tests/logic.test.js
 * 測試 js/utils.js（esc／fifthsToPc／degreeOf），
 * 涵蓋音級換算、高低八度、升降記號（♯/♭/𝄪/𝄫）。
 */
const assert = require('assert');
const { esc, degreeOf, fifthsToPc, assembleJianpuDigits, groupMeasures, ocrTokensToJianpu,
  easterSunday, adventSunday, liturgicalDay, normalizeSundayName, matchSundayName, todaySundayInfo, fmtDateCn,
  bi, sundayNameEn, cycleEn } = require('../js/utils.js');
const D = (y, m, d) => new Date(y, m - 1, d); // 本地日期 helper
const nameOf = (d) => { const l = liturgicalDay(d); return l ? l.name : null; };
const cycleOf = (d) => { const l = liturgicalDay(d); return l ? l.cycle : null; };

/* ---------- esc（HTML 跳脫） ---------- */
assert.strictEqual(esc('<a href="x">&'), '&lt;a href=&quot;x&quot;&gt;&amp;');
assert.strictEqual(esc("it's"), 'it&#39;s');
assert.strictEqual(esc('plain text'), 'plain text');
assert.strictEqual(esc(123), '123');

/* ---------- fifthsToPc（調號 → 主音音級） ---------- */
assert.strictEqual(fifthsToPc(0), 0);    // C 大調 → C
assert.strictEqual(fifthsToPc(1), 7);    // G → G
assert.strictEqual(fifthsToPc(2), 2);    // D → D
assert.strictEqual(fifthsToPc(-1), 5);   // F → F
assert.strictEqual(fifthsToPc(-3), 3);   // Eb → E♭
assert.strictEqual(fifthsToPc(6), 6);    // F# → F#
assert.strictEqual(fifthsToPc(99), 0);   // 未知調號 → 預設 C

/* ---------- degreeOf（C 大調） ---------- */
const c = (midi) => degreeOf(midi, 0, 60);
assert.deepStrictEqual(c(60), { num: 1, cls: '', acc: '' });   // C = 1
assert.deepStrictEqual(c(62), { num: 2, cls: '', acc: '' });   // D = 2
assert.deepStrictEqual(c(67), { num: 5, cls: '', acc: '' });   // G = 5
assert.deepStrictEqual(c(59), { num: 7, cls: '', acc: '' });    // B4（同八度）
assert.deepStrictEqual(c(47), { num: 7, cls: 'lo', acc: '' });   // B3 = 7（低八度）
assert.deepStrictEqual(c(58), { num: 6, cls: '', acc: '♯' });   // A#4/同八度 無拼法 → 平手取 ♯ = 6♯
assert.deepStrictEqual(c(46), { num: 6, cls: 'lo', acc: '♯' });  // A#2 低八度 = 6♯
assert.deepStrictEqual(c(61), { num: 1, cls: '', acc: '♯' });   // C# = 1♯
assert.deepStrictEqual(c(66), { num: 4, cls: '', acc: '♯' });   // F# = 4♯
assert.deepStrictEqual(c(72), { num: 1, cls: 'hi', acc: '' });  // 高八度 C
assert.deepStrictEqual(c(84), { num: 1, cls: 'hi2', acc: '' }); // 高兩八度 C
assert.deepStrictEqual(c(96), { num: 1, cls: 'hi3', acc: '' }); // 高三八度 C
assert.deepStrictEqual(c(48), { num: 1, cls: 'lo', acc: '' });  // 低八度 C
assert.deepStrictEqual(c(64), { num: 3, cls: '', acc: '' });    // E = 3
assert.deepStrictEqual(c(63), { num: 2, cls: '', acc: '♯' });   // D#/E♭ → 平手取 ♯

/* ---------- degreeOf（D 大調，fifths=2 → tonicPc=2） ---------- */
const d = (midi) => degreeOf(midi, 2, 62);
assert.deepStrictEqual(d(62), { num: 1, cls: '', acc: '' });    // D = 1
assert.deepStrictEqual(d(64), { num: 2, cls: '', acc: '' });    // E = 2
assert.deepStrictEqual(d(61), { num: 7, cls: '', acc: '' });    // C#4 = 7（調內音）
assert.deepStrictEqual(d(49), { num: 7, cls: 'lo', acc: '' });   // C#3 = 7（調內音，低八度）
assert.deepStrictEqual(d(66), { num: 3, cls: '', acc: '' });    // F#4 = 3（調內音）

/* ---------- degreeOf（F 大調，fifths=-1 → tonicPc=5） ---------- */
const f = (midi) => degreeOf(midi, 5, 65, 0, -1); // F 大調（flat-lean）
assert.deepStrictEqual(f(65), { num: 1, cls: '', acc: '' });    // F = 1
assert.deepStrictEqual(f(67), { num: 2, cls: '', acc: '' });    // G = 2
assert.deepStrictEqual(f(69), { num: 3, cls: '', acc: '' });    // A = 3
assert.deepStrictEqual(f(70), { num: 4, cls: '', acc: '' });    // B♭ = 4（調內音，無升降）
assert.deepStrictEqual(f(68), { num: 3, cls: '', acc: '♭' });   // G#/A♭ → 平手依調號偏 ♭ = 3♭

/* ---------- MusicXML 明確拼法（accMode） ---------- */
assert.deepStrictEqual(degreeOf(61, 0, 60, 3, 0), { num: 1, cls: '', acc: '♯' }); // C# → 1♯
assert.deepStrictEqual(degreeOf(66, 0, 60, 3, 0), { num: 4, cls: '', acc: '♯' }); // F# → 4♯
assert.deepStrictEqual(degreeOf(58, 0, 60, 5, 0), { num: 7, cls: '', acc: '♭' });  // B♭3 → 7♭
assert.deepStrictEqual(degreeOf(46, 0, 60, 5, 0), { num: 7, cls: 'lo', acc: '♭' });  // B♭2 → 7♭（低八度）
assert.deepStrictEqual(degreeOf(63, 0, 60, 5, 0), { num: 3, cls: '', acc: '♭' });  // E♭ → 3♭
assert.deepStrictEqual(degreeOf(62, 0, 60, 0, 0), { num: 2, cls: '', acc: '' });   // Default → D = 2
assert.deepStrictEqual(degreeOf(59, 0, 60, 0, 0), { num: 7, cls: '', acc: '' });    // B4 自然 → 7
assert.deepStrictEqual(degreeOf(70, 5, 65, 0, -1), { num: 4, cls: '', acc: '' });   // F 大調 B♭（調內音）
assert.deepStrictEqual(degreeOf(66, 2, 62, 0, 2), { num: 3, cls: '', acc: '' });    // D 大調 F#（調內音）

/* ---------- assembleJianpuDigits（OCR tokens → 簡譜數字行） ---------- */
// 基本：y 大（上方）優先、同行 x 由左至右；過濾歌詞與無數字 token
const rows1 = assembleJianpuDigits([
  { text: '主', x: 0.1, y: 0.6 },
  { text: '5', x: 0.3, y: 0.8 },
  { text: '6', x: 0.5, y: 0.8 },
  { text: '1', x: 0.4, y: 0.8 },
  { text: '7', x: 0.6, y: 0.8 },
  { text: '2', x: 0.2, y: 0.3 },
  { text: '3', x: 0.4, y: 0.3 },
]);
assert.deepStrictEqual(rows1, ['5 1 6 7', '2 3']);

// 同一 token 內多個數字（如 "12"）拆成個別音符；非數字字符（. - 等）忽略
const rows2 = assembleJianpuDigits([
  { text: '5.', x: 0.1, y: 0.9 },
  { text: '6-', x: 0.3, y: 0.9 },
  { text: '12', x: 0.5, y: 0.9 },
]);
assert.deepStrictEqual(rows2, ['5 6 1 2']);

// 空／缺座標 → 空陣列
assert.deepStrictEqual(assembleJianpuDigits([]), []);
assert.deepStrictEqual(assembleJianpuDigits(null), []);
assert.deepStrictEqual(assembleJianpuDigits([{ text: '耶穌' }, { text: 'x', x: 1, y: 1 }]), []);

// 純文字無數字 → 空
assert.deepStrictEqual(assembleJianpuDigits([{ text: '奇異恩典', x: 0.5, y: 0.9 }]), []);

/* ---------- groupMeasures（依拍數分小節） ---------- */
const mk = (xs) => xs.map((x, i) => ({ d: String((i % 7) + 1), x, y: 0.8 }));
// 4/4：8 個音符、每小節中距 → 兩小節各 4 音
const g1 = groupMeasures(mk([0.1, 0.13, 0.16, 0.19, 0.22, 0.25, 0.28, 0.31]), 4);
assert.strictEqual(g1, '| 1 2 3 4 | 5 6 7 1 |');
// 3/4：6 個音符 → 兩小節各 3 音
const g2 = groupMeasures(mk([0.1, 0.13, 0.16, 0.19, 0.22, 0.25]), 3);
assert.strictEqual(g2, '| 1 2 3 | 4 5 6 |');
// 弱起：前 3 音後大間隙（視覺小節線早於滿拍）→ 第一小節 3 音
const g3 = groupMeasures(mk([0.1, 0.13, 0.16, 0.55, 0.58, 0.61, 0.64, 0.67, 0.70, 0.73]), 4);
assert.strictEqual(g3, '| 1 2 3 | 4 5 6 7 | 1 2 3 |');
// 滿拍優先：大間隙出現在滿拍時仍是正常小節
const g4 = groupMeasures(mk([0.1, 0.13, 0.16, 0.19, 0.55, 0.58, 0.61, 0.64]), 4);
assert.strictEqual(g4, '| 1 2 3 4 | 5 6 7 1 |');
// 最後小節可不滿拍
const g5 = groupMeasures(mk([0.1, 0.13, 0.16, 0.19, 0.22]), 4);
assert.strictEqual(g5, '| 1 2 3 4 | 5 |');
// 異常拍數回退為 4
const g6 = groupMeasures(mk([0.1, 0.13, 0.16, 0.19, 0.22, 0.25, 0.28, 0.31]), 0);
assert.strictEqual(g6, '| 1 2 3 4 | 5 6 7 1 |');

/* ---------- ocrTokensToJianpu（OCR tokens → 分好小節的字串） ---------- */
// 6/8（每小節 3 拍）；多行時只取數字最多的一行；歌詞被過濾
const t1 = ocrTokensToJianpu([
  { text: '主啊', x: 0.05, y: 0.95 },
  { text: '1', x: 0.1, y: 0.8 }, { text: '2', x: 0.13, y: 0.8 }, { text: '3', x: 0.16, y: 0.8 },
  { text: '4', x: 0.19, y: 0.8 }, { text: '5', x: 0.22, y: 0.8 }, { text: '6', x: 0.25, y: 0.8 },
  { text: '7', x: 0.1, y: 0.5 },  // 下方行（較少數字，應被忽略）
  { text: '阿們', x: 0.2, y: 0.6 },
], 3);
assert.strictEqual(t1, '| 1 2 3 | 4 5 6 |');
// 空輸入
assert.strictEqual(ocrTokensToJianpu([], 4), '');
assert.strictEqual(ocrTokensToJianpu(null, 4), '');

/* ---------- 禮儀曆（復活節 / 將臨期） ---------- */
assert.strictEqual(fmtDateCn(easterSunday(2026)), '2026年4月5日');
assert.strictEqual(fmtDateCn(easterSunday(2025)), '2025年4月20日');
assert.strictEqual(fmtDateCn(easterSunday(2024)), '2024年3月31日');
assert.strictEqual(fmtDateCn(easterSunday(2027)), '2027年3月28日');
assert.strictEqual(fmtDateCn(adventSunday(2026)), '2026年11月29日');
assert.strictEqual(fmtDateCn(adventSunday(2025)), '2025年11月30日');
assert.strictEqual(fmtDateCn(adventSunday(2024)), '2024年12月1日');

/* ---------- liturgicalDay（2026 甲年整年抽樣） ---------- */
assert.strictEqual(cycleOf(D(2026, 8, 16)), '甲年');
assert.strictEqual(nameOf(D(2026, 1, 4)), '主顯節');      // 主顯節移至主日
assert.strictEqual(nameOf(D(2026, 1, 11)), '主受洗節');
assert.strictEqual(nameOf(D(2026, 1, 18)), '常年期第2主日');
assert.strictEqual(nameOf(D(2026, 2, 18)), '聖灰禮儀(週三)');
assert.strictEqual(nameOf(D(2026, 2, 22)), '四旬期第1主日');
assert.strictEqual(nameOf(D(2026, 3, 29)), '聖枝主日');
assert.strictEqual(nameOf(D(2026, 4, 2)), '聖週四：主的晚餐彌撒');
assert.strictEqual(nameOf(D(2026, 4, 3)), '聖週五：主受難日');
assert.strictEqual(nameOf(D(2026, 4, 4)), '聖週六：復活前夕守夜禮');
assert.strictEqual(nameOf(D(2026, 4, 5)), '復活節主日');
assert.strictEqual(nameOf(D(2026, 4, 12)), '復活期第2主日');
assert.strictEqual(nameOf(D(2026, 5, 17)), '耶穌升天節');
assert.strictEqual(nameOf(D(2026, 5, 24)), '五旬節主日(聖神降臨節)');
assert.strictEqual(nameOf(D(2026, 5, 31)), '天主聖三節');
assert.strictEqual(nameOf(D(2026, 6, 7)), '基督聖體聖血節');
assert.strictEqual(nameOf(D(2026, 6, 29)), '聖伯鐸及聖保祿宗徒節');
assert.strictEqual(nameOf(D(2026, 7, 9)), '中華主保-聖趙榮及中華殉道諸聖節');
assert.strictEqual(nameOf(D(2026, 8, 6)), '耶穌顯聖容');
assert.strictEqual(nameOf(D(2026, 8, 15)), '聖母蒙召升天節');
assert.strictEqual(nameOf(D(2026, 8, 9)), '常年期第17主日');
assert.strictEqual(nameOf(D(2026, 8, 16)), '常年期第18主日'); // 今天是主日
assert.strictEqual(nameOf(D(2026, 10, 18)), '傳教節');
assert.strictEqual(nameOf(D(2026, 11, 22)), '耶穌基督普世君王節');
assert.strictEqual(nameOf(D(2026, 11, 29)), '將臨期第1主日');  // 將臨期起算下一個禮儀年
assert.strictEqual(cycleOf(D(2026, 11, 29)), '乙年');
assert.strictEqual(nameOf(D(2026, 12, 24)), '耶穌聖誕前夕彌撒');
assert.strictEqual(nameOf(D(2026, 12, 25)), '耶穌聖誕天明彌撒');
assert.strictEqual(nameOf(D(2026, 12, 27)), '聖家節彌撒');
assert.strictEqual(nameOf(D(2026, 8, 19)), null);            // 平日無節日
// 聖伯鐸與基督聖體聖血節撞期年份（2025 丙年 6/29 是主日）
assert.strictEqual(nameOf(D(2025, 6, 29)), '聖伯鐸及聖保祿宗徒節');
assert.strictEqual(cycleOf(D(2025, 6, 29)), '丙年');

/* ---------- normalizeSundayName（與爬取資料比對用） ---------- */
assert.strictEqual(normalizeSundayName('甲常年期第24主日'), '常年期第24主日');
assert.strictEqual(normalizeSundayName('甲年耶穌基督普世君王節 /甲常年期第34主日'), '耶穌基督普世君王節 /常年期第34主日');
assert.strictEqual(normalizeSundayName('丙四旬期第五主日'), '四旬期第5主日');
assert.strictEqual(normalizeSundayName('復活主日'), '復活節主日');
assert.strictEqual(normalizeSundayName('聖神降臨節主日'), '五旬節主日');
assert.strictEqual(normalizeSundayName('五旬節主日(聖神降臨節)'), '五旬節主日');
assert.strictEqual(normalizeSundayName('主受洗日/常年期第1主日'), '主受洗節/常年期第1主日');
assert.strictEqual(normalizeSundayName('聖母升天節'), '聖母蒙召升天節');
assert.strictEqual(normalizeSundayName('中華殉道聖人節主日'), '中華主保-聖趙榮及中華殉道諸聖節主日');
assert.strictEqual(normalizeSundayName('丙常年期第６主日'), '常年期第6主日');

/* ---------- matchSundayName（對實際 甲年 主日清單） ---------- */
const jiaSundays = [
  { name: '甲年耶穌基督普世君王節 /甲常年期第34主日', songs: [] },
  { name: '甲常年期第33主日', songs: [] }, { name: '甲常年期第24主日', songs: [] },
  { name: '甲常年期第17主日', songs: [] }, { name: '甲常年期第11主日', songs: [] },
  { name: '基督聖體聖血節', songs: [] }, { name: '天主聖三節', songs: [] },
  { name: '五旬節主日(聖神降臨節)', songs: [] }, { name: '耶穌升天節', songs: [] },
  { name: '聖母蒙召升天節', songs: [] }, { name: '耶穌顯聖容', songs: [] },
  { name: '中華主保-聖趙榮及中華殉道諸聖節', songs: [] }, { name: '聖伯鐸及聖保祿宗徒節', songs: [] },
  { name: '甲常年期第7主日', songs: [] }, { name: '甲聖灰禮儀(週三)', songs: [] },
  { name: '主受洗節', songs: [] }, { name: '主顯節', songs: [] }, { name: '天主之母節', songs: [] },
  { name: '聖家節彌撒', songs: [] }, { name: '耶穌聖誕天明彌撒', songs: [] },
  { name: '耶穌聖誕前夕彌撒', songs: [] }, { name: '甲將臨期第4主日', songs: [] },
];
assert.strictEqual(matchSundayName(jiaSundays, '常年期第24主日').name, '甲常年期第24主日');
assert.strictEqual(matchSundayName(jiaSundays, '耶穌基督普世君王節').name, '甲年耶穌基督普世君王節 /甲常年期第34主日');
assert.strictEqual(matchSundayName(jiaSundays, '基督聖體聖血節').name, '基督聖體聖血節');
assert.strictEqual(matchSundayName(jiaSundays, '主受洗節').name, '主受洗節');
assert.strictEqual(matchSundayName(jiaSundays, '常年期第18主日'), null); // 資料缺 18/19

/* ---------- todaySundayInfo（今天 → 推薦 + 就近） ---------- */
const lib = { 甲年: { sundays: jiaSundays }, 乙年: { sundays: [{ name: '乙常年期第24主日', songs: [] }] }, 丙年: { sundays: [] } };
// 今天是主日（常年期第18主日）但資料缺 → 就近回 常年期第17主日
const t1info = todaySundayInfo(D(2026, 8, 16), lib);
assert.strictEqual(t1info.main, '常年期第18主日');
assert.strictEqual(t1info.entry.name, '甲常年期第17主日');
assert.strictEqual(t1info.cycle, '甲年');
assert.ok(t1info.note.includes('顯示最近：常年期第17主日'));
// 平日 → 目標為本週主日
const t2info = todaySundayInfo(D(2026, 8, 19), lib);
assert.strictEqual(t2info.main, '常年期第19主日');
assert.strictEqual(t2info.entry.name, '甲常年期第17主日');
// 今天剛好是節日（聖母蒙召升天節）→ 直接推薦
const t3info = todaySundayInfo(D(2026, 8, 15), lib);
assert.strictEqual(t3info.main, '聖母蒙召升天節');
assert.strictEqual(t3info.entry.name, '聖母蒙召升天節');
assert.strictEqual(t3info.note, '');
// 完全沒有可配對資料 → entry null、main 保留
const emptyLib = { 甲年: { sundays: [] }, 乙年: { sundays: [] }, 丙年: { sundays: [] } };
const t4info = todaySundayInfo(D(2026, 8, 16), emptyLib);
assert.strictEqual(t4info.main, '常年期第18主日');
assert.strictEqual(t4info.entry, null);

/* ---------- bi（中英雙語） ---------- */
assert.strictEqual(bi('播放', 'Play'), '播放 Play');
assert.strictEqual(bi('主日彌撒', 'Sunday Mass'), '主日彌撒 Sunday Mass');

/* ---------- cycleEn（禮儀年 → Year A/B/C） ---------- */
assert.strictEqual(cycleEn('甲年'), 'Year A');
assert.strictEqual(cycleEn('乙年'), 'Year B');
assert.strictEqual(cycleEn('丙年'), 'Year C');
assert.strictEqual(cycleEn('所有主日彌撒曲目'), '');

/* ---------- sundayNameEn（主日名稱 → 天主教英文） ---------- */
// 規律編號主日
assert.strictEqual(sundayNameEn('甲常年期第17主日'), 'Year A: Seventeenth Sunday in Ordinary Time');
assert.strictEqual(sundayNameEn('丙將臨期第1主日'), 'Year C: First Sunday of Advent');
assert.strictEqual(sundayNameEn('乙四旬期第3主日'), 'Year B: Third Sunday of Lent');
assert.strictEqual(sundayNameEn('復活期第2主日'), 'Second Sunday of Easter');
assert.strictEqual(sundayNameEn('丙常年期第６主日'), 'Year C: Sixth Sunday in Ordinary Time'); // 全形數字
// 固定節日（天主教用語）
assert.strictEqual(sundayNameEn('聖母蒙召升天節'), 'Assumption of the Blessed Virgin Mary');
assert.strictEqual(sundayNameEn('五旬節主日(聖神降臨節)'), 'Pentecost Sunday (Descent of the Holy Spirit)');
assert.strictEqual(sundayNameEn('聖週四：主的晚餐彌撒'), 'Holy Thursday: Mass of the Lord’s Supper');
assert.strictEqual(sundayNameEn('甲年聖週選曲 聖枝主日'), 'Year A: Palm Sunday of the Lord’s Passion');
assert.strictEqual(sundayNameEn('甲年傳教節'), 'Year A: World Mission Sunday');
assert.strictEqual(sundayNameEn('中華主保-聖趙榮及中華殉道諸聖節'), 'Feast of St. John Zhao Rong and the Chinese Martyrs');
// 合併名稱（含 '/'）
assert.strictEqual(sundayNameEn('甲年耶穌基督普世君王節 /甲常年期第34主日'),
  'Year A: Solemnity of Our Lord Jesus Christ, King of the Universe / Thirty-Fourth Sunday in Ordinary Time');
assert.strictEqual(sundayNameEn('主受洗日/常年期第1主日'), 'Baptism of the Lord / First Sunday in Ordinary Time');
assert.strictEqual(sundayNameEn('傳教節/乙常年期第29主日)'), 'World Mission Sunday / Twenty-Ninth Sunday in Ordinary Time');
// 資料中全部 167 個主日名稱都要有英文對照
const realLib = require('../data/library.json');
let missing = 0;
for (const y of ['甲年', '乙年', '丙年']) {
  for (const s of realLib[y].sundays) {
    if (!sundayNameEn(s.name)) { missing++; console.error('無英文對照:', s.name); }
  }
}
assert.strictEqual(missing, 0, '資料內所有主日名稱都應有英文對照');

console.log('✅ tests/logic.test.js 全部通過（esc / fifthsToPc / degreeOf / assembleJianpuDigits / groupMeasures / ocrTokensToJianpu / 禮儀曆 / 中英雙語）');
