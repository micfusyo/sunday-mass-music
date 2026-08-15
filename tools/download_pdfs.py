#!/usr/bin/env python3
"""Download all unique PDFs referenced by the library into library/pdfs/."""
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import pdf_utils  # noqa: E402

PDF_DIR = os.path.join(ROOT, "library", "pdfs")
LIB = json.load(open(os.path.join(ROOT, "data", "library.json"), encoding="utf-8"))


def song_id(pdf_url: str) -> str:
    """Stable id for a pdf url."""
    import hashlib
    return hashlib.sha1(pdf_url.encode()).hexdigest()[:12]


def main() -> None:
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()
    os.makedirs(PDF_DIR, exist_ok=True)
    songs = LIB["所有主日彌撒曲目"]["sundays"][0]["songs"]
    if args.limit:
        songs = songs[:args.limit]
    total = len(songs)
    done = 0
    ok = 0
    for i, s in enumerate(songs):
        sid = song_id(s["pdf"])
        dest = os.path.join(PDF_DIR, f"{sid}.pdf")
        if os.path.exists(dest) and os.path.getsize(dest) > 500:
            done += 1
            ok += 1
            continue
        # 官網死連結以覆寫表改用可用來源（曲目 id 不變）
        url = pdf_utils.pdf_download_url(sid, s["pdf"])
        for attempt in range(3):
            if pdf_utils.fetch_pdf(url, dest):
                ok += 1
                break
            time.sleep(1 + attempt)
        done += 1
        if i % 25 == 0:
            print(f"{i}/{total} ok={ok}")
        time.sleep(0.1)
    print(f"done {done}/{total} ok={ok}")


if __name__ == "__main__":
    main()
