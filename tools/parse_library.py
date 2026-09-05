#!/usr/bin/env python3
"""Parse the three 主日彌撒選曲參考曲目 pages into data/library.json.

Each page is an HTML table: first column = 主日/節日名稱, second column = song
links (<a href="*.pdf">曲名</a>) plus rubric text.
"""
import html as html_mod
import json
import os
import re
import sys
import urllib.request

BASE = "https://openmind.catholic.org.tw"
PAGES = {
    "甲年": "https://openmind.catholic.org.tw/index.php/database/200-2021-08-18-08-39-10?showall=1",
    "乙年": "https://openmind.catholic.org.tw/index.php/database/217-2021-08-18-08-39-12?showall=1",
    "丙年": "https://openmind.catholic.org.tw/index.php/database/170-2021-08-18-08-39-4?showall=1",
}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_DIR = os.path.join(ROOT, "data", "raw")
DATA_FILE = os.path.join(ROOT, "data", "library.json")


def fetch(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "ignore")


# 過弱的連結標題：僅括號編號（如 (賀305)）、頁碼（P.66 / p.38）等
WEAK_TITLE_RE = re.compile(r"^(?:[（(][^）)]+[）)]|[Pp]\.?\s*\d+[\d\-–—.]*|no\.?\s*\d+)$")


def recover_title(run_html: str) -> str:
    """從連結前的 HTML 文字中恢復曲名（去掉作者標註、括號曲集名、功能標籤前綴）。"""
    t = get_text(run_html)
    t = re.sub(r"\s*[-–—]\s*戴思.*$", "", t)          # 作者標註（如「–戴思」）
    t = re.split(r"[（(]", t, maxsplit=1)[0]             # 括號後通常是曲集名，取括號前
    t = re.sub(r"^[^\u4e00-\u9fffA-Za-z0-9]+", "", t)  # 去前導符號
    t = re.sub(r"[\s\-－—…]+$", "", t)                 # 去尾端連字號等
    m = re.match(r"^[^：:]{1,12}[：:]\s*(.+)$", t)       # 去掉「禮成應答：」等功能標籤
    if m and m.group(1):
        t = m.group(1)
    return t.strip()


def get_text(node: str) -> str:
    """Strip tags from an HTML fragment and normalise whitespace."""
    t = re.sub(r"<[^>]+>", "", node)
    t = html_mod.unescape(t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def split_tds(row: str) -> list:
    """Return list of <td> inner-html fragments for one <tr>."""
    tds = []
    for m in re.finditer(r"<td[^>]*>(.*?)</td>", row, re.S):
        tds.append(m.group(1))
    return tds


def parse_page(url: str):
    """抓取並解析單一年度頁面，回傳 (sundays, 原始 HTML)。
    原始 HTML 由 main() 存到 data/raw/ 供除錯與比對。"""
    html = fetch(url)
    sundays = []
    # the page is one big sequence of section tables; parse all in order
    tables = re.findall(r"<table[^>]*>.*?</table>", html, re.S)
    rows = []
    for table in tables:
        rows.extend(re.findall(r"<tr[^>]*>.*?</tr>", table, re.S))
    for row in rows:
        tds = split_tds(row)
        if len(tds) < 2:
            continue
        name = get_text(tds[0])
        if not name or name == "主日 / 節日名稱":
            continue
        cell = tds[1]
        songs = []
        # 有些連結文字只有頁碼/編號（如「P.66」「(賀305)」），真正曲名在連結前
        # 的文字（如「上主發了誓言 P.66」「每逢試探時(賀305)」）——弱標題時取用
        pos = 0
        for m in re.finditer(
            r'<a\s+[^>]*href="([^"]+\.pdf)"[^>]*>(.*?)</a>', cell, re.S
        ):
            title = get_text(m.group(2))
            href = m.group(1)
            if not title or WEAK_TITLE_RE.match(title.strip()):
                recovered = recover_title(cell[pos:m.start()])
                if recovered:
                    title = recovered
            if not title:
                pos = m.end()
                continue
            if not href.startswith("http"):
                href = BASE + href
            songs.append({"title": title, "pdf": href})
            pos = m.end()
        # remaining visible text -> notes (rubrics), cleaned of author markers
        leftover = re.sub(r"<a\s+[^>]*href=\"[^\"]+\"[^>]*>.*?</a>", "", cell, flags=re.S)
        notes = get_text(leftover)
        notes = re.sub(r"[\u2013-]\s*戴思", "", notes)  # author annotations
        notes = re.sub(r"\s*-", "", notes)
        notes = re.sub(r"\s{2,}", " ", notes).strip()
        # dedupe identical pdf within the same sunday
        seen = set()
        uniq = []
        for s in songs:
            if s["pdf"] in seen:
                continue
            seen.add(s["pdf"])
            uniq.append(s)
        songs = uniq
        sundays.append({"name": name, "notes": notes, "songs": songs})
    return sundays, html


def main() -> None:
    os.makedirs(os.path.dirname(RAW_DIR), exist_ok=True)
    os.makedirs(RAW_DIR, exist_ok=True)
    library = {}
    all_by_pdf = {}  # pdf url -> {title, pdf, years:[...]}
    for year, url in PAGES.items():
        print(f"parsing {year} ...")
        sundays, html = parse_page(url)
        for s in sundays:
            for song in s["songs"]:
                key = song["pdf"]
                if key not in all_by_pdf:
                    all_by_pdf[key] = {
                        "title": song["title"],
                        "pdf": song["pdf"],
                        "years": [],
                    }
                if year not in all_by_pdf[key]["years"]:
                    all_by_pdf[key]["years"].append(year)
        library[year] = {"sundays": sundays}
        # 原始 HTML 存 data/raw/（供除錯與比對；data/raw 不進版控）
        raw_path = os.path.join(RAW_DIR, f"{year}.html")
        with open(raw_path, "w", encoding="utf-8") as f:
            f.write(html)
    # all-songs view
    library["所有主日彌撒曲目"] = {
        "sundays": [
            {
                "name": "全部曲目",
                "notes": "所有甲/乙/丙年主日彌撒選曲（依 PDF 檔案去重）",
                "songs": [
                    {"title": v["title"], "pdf": v["pdf"], "years": v["years"]}
                    for v in sorted(all_by_pdf.values(), key=lambda x: x["title"])
                ],
            }
        ]
    }
    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(library, f, ensure_ascii=False, indent=1)
    total_songs = sum(len(s["songs"]) for y in ["甲年", "乙年", "丙年"] for s in library[y]["sundays"])
    print(f"done. unique pdfs: {len(all_by_pdf)}, total entries: {total_songs}")


if __name__ == "__main__":
    main()
