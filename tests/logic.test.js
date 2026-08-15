'use strict';

/* 前端純函式單元測試（零依賴，node 直接執行）：
 *    node tests/logic.test.js
 * 測試 js/utils.js（esc／fifthsToPc／degreeOf），
 * 涵蓋音級換算、高低八度、升降記號（♯/♭/𝄪/𝄫）。
 */
const assert = require('assert');
const { esc, degreeOf, fifthsToPc, assembleJianpuDigits, groupMeasures, ocrTokensToJianpu } = require('../js/utils.js');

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

console.log('✅ tests/logic.test.js 全部通過（esc / fifthsToPc / degreeOf / assembleJianpuDigits / groupMeasures / ocrTokensToJianpu）');
