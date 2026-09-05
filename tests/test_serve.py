#!/usr/bin/env python3
"""serve.py 端點自動化測試（in-process、零依賴、僅 stdlib）。

用法：
    python3 tests/test_serve.py

以 ThreadingHTTPServer 在本機隨機埠啟動 serve.Handler，並把 UPLOAD_DIR／PDF_DIR／
MESSAGES_FILE 指向 tempfile 暫存目錄（不碰真實上傳、PDF 快取與留言資料）。涵蓋：

- 目錄列表已停用（無 index.html 的目錄回 404、/ 正常 200）
- 上傳格式驗證（PDF 需 %PDF 魔數、MusicXML 需 < 開頭）＋上傳／下載／刪除流程
- 路徑穿越防護（songId 格式檢查，含 %2F 編碼）
- 官方 PDF（查無來源 404、下載失敗 502、成功後可讀取）
- 留言 CRUD（內容／類別／長度驗證、新的在前、刪除）
- 並發安全（多執行緒同時 POST 不遺失、檔案仍為有效 JSON）
"""
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import types
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import serve  # noqa: E402


# ---------------------------------------------------------------------------
# 測試伺服器 fixture（隔離到暫存目錄）
# ---------------------------------------------------------------------------
class _QuietHandler(serve.Handler):
    """測試用 handler：不把每個請求印到 stderr，保持測試輸出乾淨。"""
    def log_message(self, fmt, *args):  # noqa: A003
        pass


class _Fixture:
    def __init__(self):
        self.tmp = tempfile.mkdtemp(prefix="fb_test_serve_")
        self.orig = {
            "UPLOAD_DIR": serve.UPLOAD_DIR,
            "PDF_DIR": serve.PDF_DIR,
            "MESSAGES_FILE": serve.MESSAGES_FILE,
            "fetch_pdf": serve.pdf_utils.fetch_pdf,
        }
        serve.UPLOAD_DIR = os.path.join(self.tmp, "uploads")
        serve.PDF_DIR = os.path.join(self.tmp, "pdfs")
        serve.MESSAGES_FILE = os.path.join(self.tmp, "messages.json")
        self.messages = serve.MESSAGES_FILE
        os.makedirs(serve.UPLOAD_DIR)
        os.makedirs(serve.PDF_DIR)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _QuietHandler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        serve.UPLOAD_DIR = self.orig["UPLOAD_DIR"]
        serve.PDF_DIR = self.orig["PDF_DIR"]
        serve.MESSAGES_FILE = self.orig["MESSAGES_FILE"]
        serve.pdf_utils.fetch_pdf = self.orig["fetch_pdf"]
        shutil.rmtree(self.tmp, ignore_errors=True)


def req(fx, method, path, body=None, headers=None):
    """送一個 HTTP 請求，回傳 (status, body_bytes, headers)。非 2xx 不拋例外。"""
    url = f"http://127.0.0.1:{fx.port}{path}"
    r = urllib.request.Request(url, data=body, method=method)
    for k, v in (headers or {}).items():
        r.add_header(k, v)
    try:
        with urllib.request.urlopen(r, timeout=15) as resp:
            return resp.status, resp.read(), resp.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


def post_json(fx, path, obj):
    body = json.dumps(obj).encode("utf-8")
    return req(fx, "POST", path, body=body, headers={"Content-Type": "application/json"})


def clear_messages(fx):
    """刪除全部留言（供各測試從乾淨狀態開始）。"""
    _, body, _ = req(fx, "GET", "/api/messages")
    for m in json.loads(body):
        req(fx, "DELETE", "/api/messages?id=" + urllib.parse.quote(m["id"]))


# ---------------------------------------------------------------------------
# 測試
# ---------------------------------------------------------------------------
def test_directory_listing_disabled(fx):
    s, body, _ = req(fx, "GET", "/")
    assert s == 200, f"GET / 應 200，實際 {s}"
    for p in ("/tools/", "/library/", "/data/", "/css/"):
        s, body, _ = req(fx, "GET", p)
        assert s == 404, f"GET {p} 應 404（目錄列表已停用），實際 {s}"
        assert b"Directory listing" not in body, f"GET {p} 不應回目錄列表"
    s, _, _ = req(fx, "GET", "/uploads/")
    assert s == 400, f"GET /uploads/ 應 400，實際 {s}"


def test_upload_validation_and_files(fx):
    sid = "a" * 12
    # 非 PDF 內容 → 400
    s, _, _ = req(fx, "POST", f"/api/upload?songId={sid}&kind=pdf&name=x.pdf", body=b"not a pdf at all")
    assert s == 400, f"非 PDF 內容應 400，實際 {s}"
    # %PDF 魔數 → ok
    pdf = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer\n%%EOF\n"
    s, body, _ = req(fx, "POST", f"/api/upload?songId={sid}&kind=pdf&name=x.pdf", body=pdf)
    assert s == 200 and json.loads(body)["ok"], f"合法 PDF 上傳應 ok，實際 {s} {body[:80]!r}"
    # 非 MusicXML → 400
    s, _, _ = req(fx, "POST", f"/api/upload?songId={sid}&kind=musicxml&name=x.musicxml", body=b"garbage")
    assert s == 400, f"非 MusicXML 內容應 400，實際 {s}"
    # MusicXML（lstrip 後以 < 開頭）→ ok
    mx = b'<?xml version="1.0"?><score-partwise version="3.1"></score-partwise>'
    s, body, _ = req(fx, "POST", f"/api/upload?songId={sid}&kind=musicxml&name=x.musicxml", body=mx)
    assert s == 200 and json.loads(body)["ok"], f"合法 MusicXML 上傳應 ok，實際 {s}"
    # 下載原樣回傳（含正確 Content-Type）
    s, body, h = req(fx, "GET", f"/uploads/{sid}/preview.pdf")
    assert s == 200 and body == pdf and "pdf" in h.get("Content-Type", ""), "GET preview.pdf 應 200 且內容一致"
    s, body, h = req(fx, "GET", f"/uploads/{sid}/play.musicxml")
    assert s == 200 and body == mx and "xml" in h.get("Content-Type", ""), "GET play.musicxml 應 200 且內容一致"
    # 狀態列表包含兩個檔案
    s, body, _ = req(fx, "GET", f"/api/uploads?songId={sid}")
    st = json.loads(body)
    assert sid in st and "pdf" in st[sid] and "musicxml" in st[sid], f"api/uploads 應含 pdf/musicxml，實際 {st}"
    # 刪除 musicxml → 再下載 404、狀態移除
    s, _, _ = req(fx, "DELETE", f"/api/upload?songId={sid}&kind=musicxml")
    assert s == 200, f"DELETE musicxml 應 200，實際 {s}"
    s, _, _ = req(fx, "GET", f"/uploads/{sid}/play.musicxml")
    assert s == 404, "刪除後 GET play.musicxml 應 404"
    s, body, _ = req(fx, "GET", f"/api/uploads?songId={sid}")
    assert "musicxml" not in json.loads(body)[sid], "api/uploads 不應再含 musicxml"


def test_path_traversal(fx):
    # 上傳／official-pdf 端點：songId 必須為 12 hex
    for bad in ("../../serve.py", "..%2F..%2Fserve.py", "abc", "A" * 12, "", "a" * 13):
        s, _, _ = req(fx, "POST", f"/api/upload?songId={bad}&kind=pdf&name=x.pdf", body=b"%PDF-1.4 x")
        assert s == 400, f"上傳 songId={bad!r} 應 400，實際 {s}"
        s, _, _ = req(fx, "POST", f"/api/official-pdf?songId={bad}")
        assert s == 400, f"official-pdf songId={bad!r} 應 400，實際 {s}"
    # 下載端點：路徑穿越一律 400
    for p in ("/uploads/../../serve.py/preview.pdf",
              "/uploads/..%2F..%2Fserve.py/play.musicxml",
              "/uploads/aaaaaaaaaaaa/../../serve.py"):
        s, _, _ = req(fx, "GET", p)
        assert s == 400, f"GET {p} 應 400，實際 {s}"
    # 檔案不存在（id 格式正確）→ 404
    s, _, _ = req(fx, "GET", "/uploads/bbbbbbbbbbbb/preview.pdf")
    assert s == 404, "格式正確但檔案不存在應 404"


def test_official_pdf(fx):
    idx = json.load(open(os.path.join(ROOT, "library", "index.json"), encoding="utf-8"))
    sid = next(iter(idx))  # 真實曲目 id（_song_pdf_url 可查到官方來源）
    # 查無官方來源（12 hex 但不在 library）→ 404
    s, body, _ = req(fx, "POST", "/api/official-pdf?songId=ffffffffffff")
    assert s == 404, f"查無來源應 404，實際 {s} {body[:80]!r}"
    # 下載失敗（fetch_pdf 回 False）→ 502
    serve.pdf_utils.fetch_pdf = lambda url, dest: False
    s, _, _ = req(fx, "POST", f"/api/official-pdf?songId={sid}")
    assert s == 502, f"下載失敗應 502，實際 {s}"
    # 下載成功（fake fetch_pdf 寫出 >500 bytes 的 %PDF 快取）→ ok，且 preview.pdf 可讀
    def fake_fetch(url, dest):
        with open(dest, "wb") as f:
            f.write(b"%PDF-1.4 fake-official\n" + b"0" * 600)
        return True
    serve.pdf_utils.fetch_pdf = fake_fetch
    s, body, _ = req(fx, "POST", f"/api/official-pdf?songId={sid}")
    assert s == 200 and json.loads(body)["ok"], f"官方 PDF 成功應 ok，實際 {s} {body[:80]!r}"
    s, body, _ = req(fx, "GET", f"/uploads/{sid}/preview.pdf")
    assert s == 200 and body.startswith(b"%PDF"), "官方 PDF 後 GET preview.pdf 應 200"


def test_messages_crud(fx):
    clear_messages(fx)
    _, body, _ = req(fx, "GET", "/api/messages")
    assert json.loads(body) == [], "留言應從空開始"
    # 內容為空白 → 400
    s, _, _ = post_json(fx, "/api/messages", {"category": "功能建議", "name": "", "content": "   "})
    assert s == 400, "空白內容應 400"
    # 類別不在白名單 → 400
    s, _, _ = post_json(fx, "/api/messages", {"category": "其他", "name": "", "content": "hi"})
    assert s == 400, "錯誤類別應 400"
    # 內容超過 2000 字 → 400
    s, _, _ = post_json(fx, "/api/messages", {"category": "功能建議", "name": "", "content": "x" * 2001})
    assert s == 400, "過長內容應 400"
    # 兩筆正常留言（間隔 1.1s 確保 ts 可排序）
    s, body, _ = post_json(fx, "/api/messages", {"category": "操作問題", "name": "甲", "content": "第一則"})
    assert s == 200 and json.loads(body)["ok"]
    id1 = json.loads(body)["id"]
    time.sleep(1.1)
    s, body, _ = post_json(fx, "/api/messages", {"category": "功能建議", "name": "", "content": "第二則"})
    id2 = json.loads(body)["id"]
    time.sleep(1.1)
    # 新的在前
    s, body, _ = req(fx, "GET", "/api/messages")
    lst = json.loads(body)
    assert len(lst) == 2 and lst[0]["id"] == id2 and lst[1]["id"] == id1, "留言應新的在前"
    assert lst[0]["name"] == "匿名" and lst[1]["name"] == "甲", "暱稱預設／保留不正確"
    # 刪除 id1 → ok；再刪 → 404
    s, _, _ = req(fx, "DELETE", "/api/messages?id=" + id1)
    assert s == 200, "刪除既有留言應 200"
    s, body, _ = req(fx, "GET", "/api/messages")
    assert len(json.loads(body)) == 1, "刪除後應剩 1 筆"
    s, _, _ = req(fx, "DELETE", "/api/messages?id=" + id1)
    assert s == 404, "重複刪除應 404"


def test_ocr_temp_png_unique(fx):
    """Regression：並發 OCR 請求不得共用暫存 PNG 檔名（舊版用 os.getpid() 會碰撞），
    且每次呼叫結束都要清除暫存檔。非 macOS 環境以 stub render／swift 驗證。"""
    seen = []
    lock = threading.Lock()

    def fake_render(pdf_path, png, scale=3):
        with lock:
            seen.append(png)
        with open(png, "wb") as f:
            f.write(b"fake-png")
        time.sleep(0.05)  # 拉大並發重疊窗口

    def fake_run(cmd, **kw):
        return types.SimpleNamespace(returncode=0, stdout='[{"text": "5", "x": 0.1, "y": 0.8}]')

    orig_render, orig_run = serve.render_pdf.render_pdf, serve.subprocess.run
    serve.render_pdf.render_pdf = fake_render
    serve.subprocess.run = fake_run
    try:
        with ThreadPoolExecutor(max_workers=8) as ex:
            results = list(ex.map(lambda _: serve._ocr_first_page("/tmp/fake.pdf"), range(8)))
        # 全部成功回傳 tokens
        assert all(r and r[0]["text"] == "5" for r in results), f"OCR 流程應全部成功，實際 {results}"
        # 暫存檔名必須互不相同（8 次呼叫 8 個名字）
        assert len(set(seen)) == 8, f"並發 OCR 應有 8 個不同暫存檔名，實際 {sorted(set(seen))}"
        # finally 清除：不留殘檔
        leftover = [p for p in seen if os.path.exists(p)]
        assert not leftover, f"OCR 暫存 PNG 未清除：{leftover}"
    finally:
        serve.render_pdf.render_pdf = orig_render
        serve.subprocess.run = orig_run


def test_messages_concurrent(fx):
    clear_messages(fx)
    total = 40  # 8 執行緒 × 5 筆
    workers, per = 8, 5

    def post_one(i):
        s, _, _ = post_json(fx, "/api/messages", {"category": "功能建議", "name": "", "content": f"並發 {i}"})
        return s

    with ThreadPoolExecutor(max_workers=workers) as ex:
        codes = list(ex.map(post_one, range(total)))
    assert all(c == 200 for c in codes), f"並發 POST 應全 200，實際 {codes}"
    # 全部入庫（read-modify-write 有 lock 才不會遺失）
    _, body, _ = req(fx, "GET", "/api/messages")
    lst = json.loads(body)
    assert len(lst) == total, f"並發後應有 {total} 筆，實際 {len(lst)}"
    # 磁碟檔案仍為有效 JSON（原子寫入無半截內容）
    with open(fx.messages, encoding="utf-8") as f:
        on_disk = json.load(f)
    assert len(on_disk) == total, f"messages.json 應有 {total} 筆，實際 {len(on_disk)}"


if __name__ == "__main__":
    fx = _Fixture()
    failed = 0
    try:
        for name, fn in sorted(globals().items()):
            if name.startswith("test_") and callable(fn):
                try:
                    fn(fx)
                    print(f"✅ {name}")
                except Exception as e:  # noqa: BLE001
                    failed += 1
                    print(f"❌ {name}：{type(e).__name__}: {e}")
    finally:
        fx.close()
    if failed:
        print(f"❌ tests/test_serve.py：{failed} 個測試失敗")
        sys.exit(1)
    print("✅ tests/test_serve.py 全部通過")
