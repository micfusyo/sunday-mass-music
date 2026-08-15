#!/usr/bin/env python3
"""jianpu_to_musicxml 格式擴充的單元測試（零依賴：python3 tests/test_jianpu.py）。

涵蓋：反覆記號（|: :||）、倚音（^5）、顫音（5t）、重音（5>）、多段歌詞（{詞1/詞2}）。
"""
import os
import sys
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import jianpu_to_musicxml as J  # noqa: E402


def _root(xml):
    """解析 MusicXML（ET 支援 DOCTYPE），回傳根元素。"""
    return ET.fromstring(xml)


def _notes(xml):
    return _root(xml).findall(".//{*}note")


def _has(xml, tag):
    return _root(xml).find(f".//{{*}}{tag}") is not None


def test_repeat_markers():
    data = J.parse("K:C\nM:4/4\n|: 1 2 3 4 :||\n")
    assert len(data["measures"]) == 1
    m = data["measures"][0]
    assert m["repeat_start"] and m["repeat_end"]
    assert len(m["notes"]) == 4  # 記號不當成音符


def test_repeat_xml():
    xml = J.convert("K:C\nM:4/4\n|: 1 2 3 4 :||\n")["musicxml"]
    root = _root(xml)
    bars = root.findall(".//{*}barline")
    dirs = [b.find("{*}repeat").get("direction") for b in bars if b.find("{*}repeat") is not None]
    locs = [b.get("location") for b in bars]
    assert "forward" in dirs and "backward" in dirs
    assert "left" in locs and "right" in locs


def test_grace_note():
    data = J.parse("K:C\nM:4/4\n| ^5 5 5 5 5 |\n")
    assert not data["warnings"]  # 倚音不佔拍，四拍總合仍為 4
    g = data["measures"][0]["notes"][0]
    assert g["grace"] and g["ticks"] == 0
    xml = J.convert("K:C\nM:4/4\n| ^5 5 5 5 5 |\n")["musicxml"]
    notes = _notes(xml)
    assert notes[0].find("{*}grace") is not None
    assert notes[0].find("{*}duration") is None
    assert notes[1].find("{*}duration") is not None


def test_trill_and_accent():
    xml = J.convert("K:C\nM:4/4\n| 5t 5> 1 2 |\n")["musicxml"]
    assert _has(xml, "trill-mark")
    assert _has(xml, "accent")


def test_multiverse_lyrics():
    xml = J.convert("K:C\nM:4/4\n| 1{哈利路亞/阿們} 2 3 4 |\n")["musicxml"]
    root = _root(xml)
    nums = [l.get("number") for l in root.findall(".//{*}lyric")]
    assert "1" in nums and "2" in nums
    texts = [t.text for t in root.findall(".//{*}lyric/{*}text")]
    assert "哈利路亞" in texts and "阿們" in texts
    # 第一段保留給簡譜面板
    data = J.parse("K:C\nM:4/4\n| 1{哈利路亞/阿們} 2 3 4 |\n")
    assert data["measures"][0]["notes"][0]["lyric"] == "哈利路亞"
    assert data["measures"][0]["notes"][0]["lyrics"] == ["哈利路亞", "阿們"]


def test_standalone_dash():
    # 5 - 6 7：獨立 - 為前音延長 1 拍（2+1+1=4 拍，不視為音符）
    data = J.parse("K:C\nM:4/4\n| 5 - 6 7 |\n")
    notes = data["measures"][0]["notes"]
    assert len(notes) == 3
    assert notes[0]["beats"] == 2.0 and notes[0]["ticks"] == 16
    assert not data["warnings"]
    xml = J.convert("K:C\nM:4/4\n| 5 - 6 7 |\n")["musicxml"]
    durations = [d.text for d in _root(xml).findall(".//{*}note/{*}duration")]
    assert durations == ["16", "8", "8"]  # 二分 + 四分 + 四分


def test_standalone_dash_equiv():
    # 連寫 -- 與分開 - - 等價（3 拍）
    a = J.parse("K:C\nM:4/4\n| 5-- 6 7 |\n")
    b = J.parse("K:C\nM:4/4\n| 5 - - 6 |\n")
    assert a["measures"][0]["notes"][0]["beats"] == 3.0
    assert b["measures"][0]["notes"][0]["beats"] == 3.0


def test_standalone_dash_errors():
    # 小節開頭沒有前音可延續
    try:
        J.parse("K:C\nM:4/4\n| - 5 6 7 |\n")
        raise AssertionError("應對開頭延音線報錯")
    except J.JianpuError:
        pass
    # 倚音之後不能接延音線
    try:
        J.parse("K:C\nM:4/4\n| ^5 - 6 7 |\n")
        raise AssertionError("應對倚音後延音線報錯")
    except J.JianpuError:
        pass


def test_sample_features_no_warnings():
    sample = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "data", "samples", "jianpu_features.txt")
    with open(sample, encoding="utf-8") as f:
        text = f.read()
    result = J.convert(text)
    assert not result["warnings"], result["warnings"]


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print(f"✅ {name}")
    print("✅ tests/test_jianpu.py 全部通過")
