#!/usr/bin/env python3
"""Conversion pipeline: MusicXML library index (五線譜/外部 OMR 匯入).

Background
----------
The PDFs hosted on the 主教團 site are photocopier scans of the 賀三納 / 戴思
hymnals.  Most pages are 簡譜 (numbered notation); those cannot be OMR'd
automatically — use tools/jianpu_to_musicxml.py (manual text transcription,
web UI: 轉譜工具) instead.  For the rare 五線譜 pages, external OMR output
(Audiveris / MuseScore etc.) is imported here.

This tool:
  1. Links songs to MusicXML files in library/musicxml/ when available:
       - built-in seed table (hand-curated, source-verified hymn tunes)
       - external OMR output produced by the user (Audiveris/MuseScore etc.)
  2. Writes library/index.json mapping song id -> {title, pdf, musicxml}.

Usage
-----
  python3 tools/convert_to_musicxml.py            # build index
  python3 tools/convert_to_musicxml.py --limit 10
"""
import argparse
import hashlib
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MXML_DIR = os.path.join(ROOT, "library", "musicxml")
INDEX_FILE = os.path.join(ROOT, "library", "index.json")
LIB_FILE = os.path.join(ROOT, "data", "library.json")

# Seed table: song title -> MusicXML filename (hand-curated, see seed_musicxml.py)
SEED_TITLES = {
    "奇異恩典": "c23311c462c8.musicxml",  # Amazing Grace (New Britain, PD)
}

# 曲名覆寫表：官網原始連結文字只有頁碼/編號時，以人工核對後的曲名取代
# （id = sha1(pdf url)[:12]，來源：官網連結前文字 / 連結本身文字，2026/8/15 核對）
TITLE_OVERRIDES = {
    "961139a5e9b5": "每逢試探時",              # H305.pdf  原「(賀305)」賀三納305
    "6a1bf6c847a2": "上主發了誓言",            # LZBchoir66-67.pdf 原「P.66」
    "36957bb7d1b0": "仁慈的聖父",              # LZBchoir43.pdf 原「P.43-」
    "8521395257d3": "新禮彌撒用曲簡譜 p.38",    # LZBending-s38.pdf 原「p.38」
    "95fe95b2d077": "新禮彌撒用曲簡譜 p.54",    # LZBending-s54.pdf 原「p.54」
    "c58fbcdc13f6": "人啊！你的生命有如小草",    # 醒來吧我心 9  原「(醒來吧我心no.9)」
    "85614f8180c2": "主，禰是天主",            # 醒來吧我心 10 原「(醒來吧我心no.10)」
    "cbb130778387": "喜悅之糧",                # 醒來吧我心 46 原「(醒來吧我心no.46)」
}


def song_id(pdf_url: str) -> str:
    """Stable id for a pdf url."""
    return hashlib.sha1(pdf_url.encode()).hexdigest()[:12]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    os.makedirs(MXML_DIR, exist_ok=True)
    lib = json.load(open(LIB_FILE, encoding="utf-8"))
    songs = lib["所有主日彌撒曲目"]["sundays"][0]["songs"]
    if args.limit:
        songs = songs[:args.limit]
    print(f"total songs: {len(songs)}")

    index = {}
    ok_mxml = 0
    for i, s in enumerate(songs):
        sid = song_id(s["pdf"])
        musicxml = None

        # musicxml: seed table (by title) or external file dropped in MXML_DIR
        mxml_name = None
        if s["title"] in SEED_TITLES:
            mxml_name = SEED_TITLES[s["title"]]
        else:
            cand = os.path.join(MXML_DIR, f"{sid}.musicxml")
            if os.path.exists(cand):
                mxml_name = f"{sid}.musicxml"
        if mxml_name and os.path.exists(os.path.join(MXML_DIR, mxml_name)):
            musicxml = f"library/musicxml/{mxml_name}"
            ok_mxml += 1

        title = TITLE_OVERRIDES.get(sid) or s["title"]
        index[sid] = {
            "title": title,
            "pdf": s["pdf"],
            "musicxml": musicxml,
        }
        if i % 100 == 0:
            print(f"  {i}/{len(songs)}  musicxml={ok_mxml}")

    with open(INDEX_FILE, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=1)
    print(f"done: musicxml={ok_mxml} -> {INDEX_FILE}")


if __name__ == "__main__":
    main()
