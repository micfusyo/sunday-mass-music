#!/usr/bin/env python3
"""PDF 下載共用函式（serve.py 與 tools/download_pdfs.py 共用）。"""
import urllib.request

USER_AGENT = "Mozilla/5.0"

# 官方 PDF 網址覆寫：官網原始連結已失效（404）時改用的可用來源。
# 注意：song id = sha1(原始 pdf url)[:12]，覆寫只影響「下載來源」，不改變曲目身分
# （既有的上傳、改名等記錄都綁定原始 id，不會受影響）。
# d752c524716c 領主曲（劉志明《感恩禮讚》P.39）：官網 Liu-Lent39.pdf 已 404（2026/8/15 確認），
# 改用同書範圍檔 Liu-Lent36-40.pdf（含 P.36-40，P.39 在其中）。
PDF_URL_OVERRIDES = {
    "d752c524716c": "https://openmind.catholic.org.tw/images/LENTorange/Liu-Lent36-40.pdf",
}


def pdf_download_url(song_id: str, original_url: str) -> str:
    """回傳實際下載用的網址（有覆寫用覆寫，否則用原始網址）。"""
    return PDF_URL_OVERRIDES.get(song_id) or original_url


def fetch_pdf(url: str, dest: str, timeout: int = 60) -> bool:
    """下載 PDF 至 dest；確認內容是 PDF（%PDF 魔數、大於 500 bytes）才寫入。

    成功回傳 True；網路錯誤／非 PDF 內容回傳 False（不拋例外）。
    """
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = r.read()
        if len(data) < 500 or data[:4] != b"%PDF":
            return False
        with open(dest, "wb") as f:
            f.write(data)
        return True
    except Exception:
        return False
