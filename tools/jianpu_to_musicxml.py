#!/usr/bin/env python3
"""簡譜 → MusicXML 轉檔程式（簡譜專用）。

背景
----
主教團網站的曲目 PDF 多為「賀三納 / 戴思」聖歌集的簡譜（數字譜）掃描。
現有 OMR（如 Audiveris）只認五線譜，無法自動辨識簡譜。本工具提供簡譜
專用的半自動轉譜：使用者將掃描上的簡譜以文字記譜輸入，由本程式換算成
標準 MusicXML（含調號、拍號、八度、時值、歌詞、連音），可立即用
alphaTab 預覽與播放。

文字簡譜記譜格式
----------------
  # 曲名            （第一行以 # 開頭視為曲名，其餘 # 行是註解）
  K:C               （調號：大調，支援 C G D A E B F# F Bb Eb Ab Db Gb，預設 C）
  M:3/4             （拍號，預設 4/4）
  T:84              （速度 BPM，預設 90）
  | 5 6 7 1' | ...  （以小節線 | 分隔小節，音符以空白分隔）

音符語法（例）：
  5         1 拍（四分音符）
  5-        2 拍（二分音符）
  5--       3 拍
  5---      4 拍（全音符）
  5.        附點四分（1.5 拍）
  5-.       附點二分（3 拍）
  5_        半拍（八分音符）
  5__       四分之一拍（十六分音符）
  1'        高八度（上加點，可多個：1''）
  6,        低八度（下加點，可多個：5,,）
  0         休止符（0- 二分休止、0_ 八分休止…）
  5~        與下一個同音高音符連音（圓滑線）
  5{歌}     歌詞字（緊接在音符後）
  5{詞1/詞2}  多段歌詞：以 / 分隔（第一段顯示在主旋律下）
  5t        顫音（trill）
  5>        重音（accent）
  ^5        倚音／裝飾音（數字前加 ^，不佔拍；^5_ 為十六分倚音）
  |: ... :||   反覆記號：小節開頭 |:（或 ||:）＝反覆起點；結尾 :|（或 :||）＝反覆終點
  5 - - 6    獨立延音線：單獨的 - 為前一個音符延長 1 拍（可連寫 -- 或分開 - -，
              與黏著式 5-- 等價；台灣教會簡譜常見寫法）

用法
----
  python3 tools/jianpu_to_musicxml.py 簡譜.txt              # MusicXML 輸出至 stdout
  python3 tools/jianpu_to_musicxml.py 簡譜.txt -o 曲.musicxml
  （Web 介面：App「轉譜工具」頁，透過 POST /api/jianpu-convert 呼叫同一引擎）
"""
import argparse
import re
import sys
import xml.etree.ElementTree as ET

# ---------------------------------------------------------------------------
# 音樂理論常數
# ---------------------------------------------------------------------------

LETTER_FIFTHS = {"C": 0, "D": 2, "E": 4, "F": -1, "G": 1, "A": 3, "B": 5}
LETTER_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
LETTERS = ["C", "D", "E", "F", "G", "A", "B"]
# 依五度圈順序的字母（index = fifths mod 7）
LETTERS_BY_FIFTH = ["C", "G", "D", "A", "E", "B", "F"]
FIFTHS_TO_PC = {0: 0, 1: 7, 2: 2, 3: 9, 4: 4, 5: 11, 6: 6,
                -1: 5, -2: 10, -3: 3, -4: 8, -5: 1, -6: 6}

# MusicXML divisions：四分音符 = 8 ticks
DIVISIONS = 8
TYPE_TICKS = [("whole", 32), ("half", 16), ("quarter", 8),
              ("eighth", 4), ("16th", 2), ("32nd", 1)]


class JianpuError(Exception):
    """記譜內容錯誤（訊息含小節／位置，供 UI 直接顯示）。"""


def parse_key(s: str):
    """解析 K: 調號，回傳 (fifths, 顯示名稱)。"""
    s = (s or "").strip()
    if not s:
        return 0, "C"
    base = s[0].upper()
    rest = s[1:].lower()
    if base not in LETTER_FIFTHS:
        raise JianpuError(f"無法辨識調號「K:{s}」（支援 C G D A E B F# F Bb Eb Ab Db Gb）")
    fifths = LETTER_FIFTHS[base]
    if rest.startswith("#"):
        fifths += 7
    elif rest.startswith("b"):
        fifths -= 7
    if not -7 <= fifths <= 7:
        raise JianpuError(f"調號超出範圍「K:{s}」")
    return fifths, base + rest


def parse_time(s: str):
    """解析 M: 拍號，回傳 (beats, beat_type)。"""
    m = re.match(r"^(\d+)\s*/\s*(\d+)$", (s or "").strip())
    if not m:
        raise JianpuError(f"無法辨識拍號「M:{s}」（格式 M:4/4）")
    return int(m.group(1)), int(m.group(2))


def scale_notes(fifths: int):
    """回傳大調音階的 7 個音：(letter, alter, pitch_class)。"""
    root_pc = FIFTHS_TO_PC[fifths]
    start_idx = LETTERS.index(LETTERS_BY_FIFTH[fifths % 7])
    out = []
    for i in range(7):
        letter = LETTERS[(start_idx + i) % 7]
        natural = LETTER_PC[letter]
        desired = (root_pc + (0, 2, 4, 5, 7, 9, 11)[i]) % 12
        alter = desired - natural
        if alter > 3:
            alter -= 12
        elif alter < -3:
            alter += 12
        out.append((letter, alter, desired))
    return out


# ---------------------------------------------------------------------------
# 記譜解析
# ---------------------------------------------------------------------------

TOKEN_RE = re.compile(r"^(?:\^)?([0-7])([',]*)([-_.]*)([t>]?)(~?)$")


def parse_token(token: str, measure_no: int):
    """解析單一音符 token，回傳 note dict（不含音高欄位）。"""
    lyric = None
    body = token
    m = re.match(r"^(.*?)\{([^}]*)\}$", token)
    if m:
        body, lyric = m.group(1), m.group(2)

    m = TOKEN_RE.match(body)
    if not m:
        raise JianpuError(f"第 {measure_no} 小節「{token}」無法辨識（音符須為 1-7 或 0，"
                          f"可加 ' 高八度 / , 低八度 / - _ . 時值 / ~ 連音 / t 顫音 / > 重音 / "
                          f"^ 倚音 / {{歌詞}}；反覆記號 |: 與 :|| 加在小節首尾）")
    digit, oct_marks, dur, orn, tie = m.groups()
    grace = body.startswith("^")

    if grace:
        # 倚音／裝飾音：不佔拍，無 duration（MusicXML grace）
        beats, ticks = 0.0, 0
        grace_type = "16th" if "_" in dur else "eighth"
    else:
        # 時值（拍，以四分音符為 1）
        beats = 1.0
        for ch in dur:
            if ch == "-":
                beats += 1
            elif ch == "_":
                beats /= 2
            elif ch == ".":
                beats *= 1.5
        ticks = int(round(beats * DIVISIONS))
        if ticks <= 0:
            raise JianpuError(f"第 {measure_no} 小節「{token}」時值過短")
        grace_type = None

    # 多段歌詞：以 / 分隔（第一段為主要歌詞行）
    lyrics = [v for v in (lyric or "").split("/") if v] if lyric else []

    return {
        "degree": int(digit) if digit != "0" else None,   # None = 休止符
        "octave_dots": oct_marks.count("'") - oct_marks.count(","),
        "beats": beats,
        "ticks": ticks,
        "tie": bool(tie),
        "grace": grace,
        "grace_type": grace_type,
        "orn": orn or None,       # "t" = 顫音
        "accent": orn == ">",
        "lyric": lyrics[0] if lyrics else None,  # 第一段（供簡譜面板用）
        "lyrics": lyrics,
    }


def note_xml_type(ticks: int):
    """由 ticks 找 (type 名稱, 是否附點)。"""
    for name, t in TYPE_TICKS:
        if ticks == t:
            return name, False
        if ticks == t + t // 2:
            return name, True
    # 無精準對應：取最大不超過的基準
    for name, t in TYPE_TICKS:
        if ticks > t:
            return name, True
    return "32nd", False


def parse(text: str):
    """解析整份簡譜，回傳 dict：{title, key, fifths, time, tempo, measures, warnings}。"""
    title = None
    key = 0
    beats, beat_type = 4, 4
    tempo = 90
    measures = []
    warnings = []
    pending_tie = False

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("//"):
            continue
        if line.startswith("#"):
            if title is None:
                title = line[1:].strip()
            continue
        up = line.upper()
        if up.startswith("K:"):
            key, _ = parse_key(line[2:])
            continue
        if up.startswith("M:"):
            beats, beat_type = parse_time(line[2:])
            continue
        if up.startswith("T:"):
            try:
                tempo = int(float(line[2:].strip()))
            except ValueError:
                raise JianpuError(f"無法辨識速度「{line.strip()}」（格式 T:90）")
            continue

        # 小節內容（| 為分隔；反覆記號 |: / :|| 緊貼小節首尾的冒號會被保留偵測）
        segments = re.split(r"\s*\|\s*", line)
        for seg in segments:
            seg = seg.strip()
            if not seg:
                continue
            repeat_start = seg.startswith(":")
            repeat_end = seg.endswith(":")
            seg = seg.strip(":").strip()
            if not seg:
                continue
            measure_no = len(measures) + 1
            notes = []
            total = 0.0
            for token in seg.split():
                if re.fullmatch(r"-+", token):
                    # 獨立延音線：每個 - 為前一個音符延長 1 拍
                    if not notes:
                        raise JianpuError(
                            f"第 {measure_no} 小節延音線「{token}」前面沒有音符可延續"
                            "（如需跨小節延音請把小節線往前挪，或用連音 ~）")
                    prev = notes[-1]
                    if prev.get("grace"):
                        raise JianpuError(
                            f"第 {measure_no} 小節延音線不能接在倚音之後")
                    add = len(token)
                    prev["beats"] += add
                    prev["ticks"] = int(round(prev["beats"] * DIVISIONS))
                    total += add
                    continue
                n = parse_token(token, measure_no)
                total += n["beats"]
                # 連音：本音 tie-start，下一個同音高音符自動 tie-stop
                if pending_tie:
                    if (n["degree"] == pending_tie["degree"]
                            and n["octave_dots"] == pending_tie["octave_dots"]):
                        n["tie_stop"] = True
                    else:
                        warnings.append(
                            f"第 {measure_no} 小節連音未接到同音高音符")
                    pending_tie = False
                if n["tie"]:
                    pending_tie = {"degree": n["degree"], "octave_dots": n["octave_dots"]}
                notes.append(n)
            if not notes:
                continue
            measures.append({
                "notes": notes,
                "repeat_start": repeat_start,
                "repeat_end": repeat_end,
            })
            # 拍數檢查（第一個小節可為弱起不完全小節）
            expected = beats * 4.0 / beat_type
            if measure_no > 1 and abs(total - expected) > 0.02:
                warnings.append(f"第 {measure_no} 小節拍數 {total:g} ≠ {expected:g}（{beats}/{beat_type}）")

    if pending_tie:
        warnings.append("最後一個音符帶 ~ 連音，但沒有下一個同音高音符接續")

    if not measures:
        raise JianpuError("沒有找到任何音符（請以 | 分隔小節，例如 | 5 6 7 1' |）")

    return {
        "title": title or "未命名",
        "fifths": key,
        "time": (beats, beat_type),
        "tempo": tempo,
        "measures": measures,
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# MusicXML 產生
# ---------------------------------------------------------------------------

def _e(tag, text=None, **attrs):
    el = ET.Element(tag, **{k: str(v) for k, v in attrs.items()})
    if text is not None:
        el.text = str(text)
    return el


def build_musicxml(data: dict) -> str:
    scale = scale_notes(data["fifths"])
    beats, beat_type = data["time"]

    root = ET.Element("score-partwise", version="3.1")
    work = ET.SubElement(root, "work")
    work.append(_e("work-title", data["title"]))
    ident = ET.SubElement(root, "identification")
    cred = ET.SubElement(ident, "creator", type="composer")
    cred.text = "簡譜轉譜工具（tools/jianpu_to_musicxml.py）"
    enc = ET.SubElement(ident, "encoding")
    enc.append(_e("software", "Freebuff 主日彌撒歌曲播放程式 / jianpu_to_musicxml.py"))

    part_list = ET.SubElement(root, "part-list")
    sp = ET.SubElement(part_list, "score-part", id="P1")
    sp.append(_e("part-name", "主旋律"))
    si = ET.SubElement(sp, "score-instrument", id="P1-I1")
    si.append(_e("instrument-name", "主旋律"))
    mi = ET.SubElement(sp, "midi-instrument", id="P1-I1")
    mi.append(_e("midi-channel", 1))
    mi.append(_e("midi-program", 19))  # 教堂管風琴（App 可在播放時覆寫）

    part = ET.SubElement(root, "part", id="P1")
    for mi_no, m in enumerate(data["measures"], start=1):
        notes = m["notes"]
        meas = ET.SubElement(part, "measure", number=str(mi_no))
        # 反覆起點（|:）：小節左側 forward repeat
        if m.get("repeat_start"):
            bl = ET.SubElement(meas, "barline", location="left")
            bl.append(_e("repeat", direction="forward"))
        if mi_no == 1:
            attrs = ET.SubElement(meas, "attributes")
            attrs.append(_e("divisions", DIVISIONS))
            key_el = ET.SubElement(attrs, "key")
            key_el.append(_e("fifths", data["fifths"]))
            time_el = ET.SubElement(attrs, "time")
            time_el.append(_e("beats", beats))
            time_el.append(_e("beat-type", beat_type))
            clef = ET.SubElement(attrs, "clef")
            clef.append(_e("sign", "G"))
            clef.append(_e("line", 2))
            # 速度指示
            if data["tempo"]:
                direction = ET.SubElement(meas, "direction")
                dt = ET.SubElement(direction, "direction-type")
                met = ET.SubElement(dt, "metronome")
                met.append(_e("beat-unit", "quarter"))
                met.append(_e("per-minute", data["tempo"]))
                direction.append(_e("sound", tempo=data["tempo"]))

        # 音符
        els = []
        for note in notes:
            el = ET.SubElement(meas, "note")
            els.append(el)
            if note.get("grace"):
                el.append(_e("grace"))
            if note["degree"] is None:
                el.append(_e("rest"))
            else:
                degree = note["degree"] - 1
                letter, alter, _pc = scale[degree]
                octave = 4 + note["octave_dots"]
                pitch = ET.SubElement(el, "pitch")
                pitch.append(_e("step", letter))
                if alter:
                    pitch.append(_e("alter", alter))
                pitch.append(_e("octave", octave))
            if not note.get("grace"):
                el.append(_e("duration", note["ticks"]))
            if note.get("tie_stop"):
                el.append(_e("tie", type="stop"))
            if note["tie"]:
                el.append(_e("tie", type="start"))
            el.append(_e("voice", 1))
            if note.get("grace"):
                el.append(_e("type", note.get("grace_type") or "eighth"))
            else:
                tname, dotted = note_xml_type(note["ticks"])
                el.append(_e("type", tname))
                if dotted:
                    el.append(_e("dot"))
            if (note.get("tie_stop") or note["tie"]
                    or note.get("orn") == "t" or note.get("accent")):
                nots = ET.SubElement(el, "notations")
                if note.get("tie_stop"):
                    nots.append(_e("tied", type="stop"))
                if note["tie"]:
                    nots.append(_e("tied", type="start"))
                if note.get("orn") == "t":
                    orn_el = ET.SubElement(nots, "ornaments")
                    orn_el.append(_e("trill-mark"))
                if note.get("accent"):
                    art = ET.SubElement(nots, "articulations")
                    art.append(_e("accent"))
            # 多段歌詞：每段一個 <lyric number=N>
            for i, v in enumerate(note.get("lyrics") or [], start=1):
                ly = ET.SubElement(el, "lyric", number=str(i))
                ly.append(_e("syllabic", "single"))
                ly.append(_e("text", v))

        # 連音束縛：同小節內連續的八分（含）以下音符成組（休止符切斷分組）
        groups = []
        cur = []
        for note, el in zip(notes, els):
            beamable = (note["degree"] is not None and not note.get("grace")
                        and note["ticks"] < DIVISIONS)
            if beamable:
                cur.append(el)
            else:
                if len(cur) >= 2:
                    groups.append(cur)
                cur = []
        if len(cur) >= 2:
            groups.append(cur)
        for g in groups:
            for i, el in enumerate(g):
                role = "begin" if i == 0 else ("end" if i == len(g) - 1 else "continue")
                beam = _e("beam", role)
                # 依 DTD 順序：beam 應在 notations / lyric 之前
                idx = len(el)
                for child in el:
                    if child.tag in ("notations", "lyric"):
                        idx = el.index(child)
                        break
                el.insert(idx, beam)

        # 反覆終點（:||）：小節右側 backward repeat
        if m.get("repeat_end"):
            bl = ET.SubElement(meas, "barline", location="right")
            bl.append(_e("repeat", direction="backward"))

    return ET.tostring(root, encoding="unicode", xml_declaration=False)


def convert(text: str) -> dict:
    """完整轉換，回傳 {title, musicxml, warnings}；錯誤拋 JianpuError。"""
    data = parse(text)
    xml = build_musicxml(data)
    header = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC ' \
             '"-//Recordare//DTD MusicXML 3.1 Partwise//EN" ' \
             '"http://www.musicxml.org/dtds/partwise.dtd">\n'
    return {
        "title": data["title"],
        "musicxml": header + xml + "\n",
        "warnings": data["warnings"],
    }


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main() -> None:
    ap = argparse.ArgumentParser(description="簡譜文字記譜 → MusicXML")
    ap.add_argument("input", help="簡譜文字檔路徑（- 代表 stdin）")
    ap.add_argument("-o", "--output", help="輸出 MusicXML 檔（預設印到 stdout）")
    args = ap.parse_args()

    if args.input == "-":
        text = sys.stdin.read()
    else:
        try:
            with open(args.input, "r", encoding="utf-8") as f:
                text = f.read()
        except OSError as e:
            print(f"無法讀取輸入檔：{e}", file=sys.stderr)
            sys.exit(1)

    try:
        result = convert(text)
    except JianpuError as e:
        print(f"轉換失敗：{e}", file=sys.stderr)
        sys.exit(2)

    for w in result["warnings"]:
        print(f"警告：{w}", file=sys.stderr)
    if args.output:
        with open(args.output, "w", encoding="utf-8") as f:
            f.write(result["musicxml"])
        print(f"已寫出 {args.output}（{result['title']}）")
    else:
        sys.stdout.write(result["musicxml"])


if __name__ == "__main__":
    main()
