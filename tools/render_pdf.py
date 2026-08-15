#!/usr/bin/env python3
"""Render a PDF to PNG (honouring /Rotate) using macOS sips + PIL.

目前用途：`serve.py` 的 `POST /api/ocr-prefill`（簡譜 OCR 預填）把樂譜 PDF
第一頁轉成 PNG 供 tools/ocr.swift 辨識。舊的「掃描圖」管線已於 2026/8 移除
（library/scans/ 已刪除），此工具不再用於批次渲染。僅支援 macOS（依賴 sips）。
"""
import os
import re
import subprocess
import sys
import tempfile

try:
    from PIL import Image
except ImportError:
    Image = None


def pdf_rotation(pdf_path: str) -> int:
    data = open(pdf_path, "rb").read()
    m = re.search(rb"/Rotate\s+(-?\d+)", data)
    return int(m.group(1)) if m else 0


def render_pdf(pdf_path: str, out_png: str, scale: int = 2) -> None:
    with tempfile.TemporaryDirectory() as td:
        tmp = os.path.join(td, "page.png")
        subprocess.run(
            ["sips", "-s", "format", "png", pdf_path, "--out", tmp],
            check=True,
            capture_output=True,
        )
        if Image is None:
            os.replace(tmp, out_png)
            return
        im = Image.open(tmp).convert("L")
        rot = pdf_rotation(pdf_path)
        if rot == 90:
            im = im.rotate(-90, expand=True)
        elif rot == 180:
            im = im.rotate(180, expand=True)
        elif rot == 270:
            im = im.rotate(90, expand=True)
        if scale > 1:
            im = im.resize((im.width * scale, im.height * scale), Image.LANCZOS)
        im.save(out_png)


if __name__ == "__main__":
    # CLI 直接使用僅供除錯；正式用途為 serve.py 的 /api/ocr-prefill
    render_pdf(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 2)
