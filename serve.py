#!/usr/bin/env python3
"""主日彌撒歌曲播放程式（靜態伺服器 + 曲目檔案上傳 API）。

用法：
    python3 serve.py [port]
然後瀏覽 http://127.0.0.1:8000/

上傳 API：
    GET    /api/uploads?songId=<id>&kind=pdf|musicxml   （列表狀態）
    POST   /api/upload?songId=<id>&kind=pdf|musicxml&name=<原檔名>
           （body 為檔案內容，上限 50MB）
    DELETE /api/upload?songId=<id>&kind=pdf|musicxml    （刪除檔案）
    POST   /api/official-pdf?songId=<id>
           （把官方 PDF 設為此曲 preview.pdf；本機有快取就用快取，否則從官網下載）
    POST   /api/ocr-prefill?songId=<id>                 （macOS：樂譜 PDF 第一頁 Vision OCR → tokens）
    GET    /api/messages                              （留言列表）
    POST   /api/messages                              （新增留言，body={"category":...,"name":...,"content":...}）
    DELETE /api/messages?id=<id>                      （刪除留言）
    GET    /uploads/<id>/preview.pdf | play.musicxml    （讀取檔案）

檔案存放於 library/uploads/<songId>/：
    preview.pdf    樂譜 PDF（預覽用）
    play.musicxml  可播放 MusicXML
    meta.json      原檔名與大小
"""
import hashlib
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
ROOT = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(ROOT, "library", "uploads")
PDF_DIR = os.path.join(ROOT, "library", "pdfs")
MESSAGES_FILE = os.path.join(ROOT, "data", "messages.json")
MAX_UPLOAD = 50 * 1024 * 1024  # 50MB

# 留言讀改寫鎖：ThreadingHTTPServer 下防止並發 POST／DELETE 的 read-modify-write 互相覆蓋
_MSG_LOCK = threading.Lock()
ID_RE = re.compile(r"^[0-9a-f]{12}$")
KINDS = {"pdf": "preview.pdf", "musicxml": "play.musicxml"}
MSG_CATS = {"操作問題", "功能建議", "侵權處理"}

# data/library.json 快取（資料只在 tools 重建時變動，以 mtime 偵測避免失效）
_LIB_CACHE = {"mtime": -1, "data": None, "pdf_urls": None}


def _load_library():
    """讀取 data/library.json（module 級快取，檔案未變動時不重讀）。
    載入時一併建立 pdf url 的 id（sha1[:12]）→ url 對照表，供 _song_pdf_url O(1) 查詢。"""
    p = os.path.join(ROOT, "data", "library.json")
    try:
        mtime = os.path.getmtime(p)
    except OSError:
        return {}
    if _LIB_CACHE["data"] is None or mtime != _LIB_CACHE["mtime"]:
        try:
            with open(p, encoding="utf-8") as f:
                lib = json.load(f)
        except Exception:
            return {}
        _LIB_CACHE["data"] = lib
        _LIB_CACHE["mtime"] = mtime
        urls = {}
        for year in ("甲年", "乙年", "丙年"):
            for sunday in lib.get(year, {}).get("sundays", []):
                for s in sunday.get("songs", []):
                    url = s.get("pdf")
                    if url:
                        urls.setdefault(hashlib.sha1(url.encode()).hexdigest()[:12], url)
        _LIB_CACHE["pdf_urls"] = urls
    return _LIB_CACHE["data"]


def _load_messages():
    """讀取留言（data/messages.json），缺檔回空清單。"""
    try:
        with open(MESSAGES_FILE, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_messages(msgs):
    """原子寫入留言：先寫同目錄暫檔再 os.replace 換檔，避免半截 JSON。"""
    os.makedirs(os.path.dirname(MESSAGES_FILE), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(MESSAGES_FILE), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(msgs, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, MESSAGES_FILE)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


def _song_pdf_url(song_id):
    """從 data/library.json 找出該曲目的官方 PDF 網址（以 sha1 前 12 碼對應）。
    官網死連結以 pdf_utils.PDF_URL_OVERRIDES 覆寫為可用來源（曲目 id 不變）。
    查詢用 _load_library 載入時建立的 id → url 對照表（O(1)，不再全量掃描）。"""
    _load_library()  # 確保對照表已建立（檔案存在時）
    url = (_LIB_CACHE.get("pdf_urls") or {}).get(song_id)
    return pdf_utils.pdf_download_url(song_id, url) if url else None


def _song_pdf_path(song_id):
    """找此曲可用的 PDF 檔案：已上傳 → library/pdfs/ 快取 → 從官網下載快取。找不到回 None。"""
    d = os.path.join(UPLOAD_DIR, song_id)
    p = os.path.join(d, KINDS["pdf"])
    if os.path.isfile(p):
        return p
    cached = os.path.join(PDF_DIR, f"{song_id}.pdf")
    if os.path.isfile(cached) and os.path.getsize(cached) > 500:
        return cached
    url = _song_pdf_url(song_id)
    if url:
        os.makedirs(PDF_DIR, exist_ok=True)
        if pdf_utils.fetch_pdf(url, cached):
            return cached
    return None


def _ocr_check():
    """OCR 預填的前置檢查：需 macOS + sips + swift。回傳錯誤訊息或 None。"""
    if sys.platform != "darwin":
        return "OCR 預填僅支援 macOS（需要 sips 與 swift） OCR pre-fill requires macOS (sips and swift)"
    if shutil.which("sips") is None:
        return "找不到 sips（macOS 內建工具） sips not found (a built-in macOS tool)"
    if shutil.which("swift") is None:
        return "找不到 swift，請安裝 Xcode Command Line Tools（xcode-select --install） swift not found — install Xcode Command Line Tools (xcode-select --install)"
    return None


def _ocr_first_page(pdf_path):
    """把 PDF 第一頁轉 PNG 並以 macOS Vision OCR；回傳 tokens 列表，失敗回 None。"""
    # 每次用唯一暫存檔名（NamedTemporaryFile）：並發的 OCR 請求不會共用檔名、互相覆蓋或刪除
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
        png = tmp.name
    try:
        render_pdf.render_pdf(pdf_path, png, scale=3)
        proc = subprocess.run(
            ["swift", os.path.join(ROOT, "tools", "ocr.swift"), png, "accurate"],
            capture_output=True, text=True, timeout=180,
        )
        if proc.returncode != 0:
            return None
        data = json.loads(proc.stdout or "[]")
        return data if isinstance(data, list) else None
    except Exception:
        return None
    finally:
        try:
            os.remove(png)
        except OSError:
            pass


# tools 共用模組（簡譜轉 MusicXML 引擎、PDF 下載共用函式、PDF→PNG 渲染）
sys.path.insert(0, os.path.join(ROOT, "tools"))
import jianpu_to_musicxml  # noqa: E402
import pdf_utils  # noqa: E402
import render_pdf  # noqa: E402


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        # 開發用伺服器：一律不讓瀏覽器長久快取，確保改檔後重新整理即生效
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def list_directory(self, path):
        # 停用目錄列表：沒有 index.html 的目錄請求一律 404，避免暴露 tools/、library/ 等內容
        self.send_error(404, "Not found")
        return None

    # ---------- 工具 ----------
    def _content_length(self):
        """安全讀取 Content-Length：缺失／非數字時回傳 -1，避免 int() 拋例外。"""
        try:
            return int(self.headers.get("Content-Length") or 0)
        except (TypeError, ValueError):
            return -1

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _song_dir(self, song_id):
        if not ID_RE.match(song_id or ""):
            return None
        return os.path.join(UPLOAD_DIR, song_id)

    def _read_meta(self, song_dir):
        meta = {}
        try:
            with open(os.path.join(song_dir, "meta.json"), "r", encoding="utf-8") as f:
                meta = json.load(f)
        except Exception:
            pass
        # 若磁碟上有檔案但 meta 缺漏，自動補齊
        for kind, fname in KINDS.items():
            p = os.path.join(song_dir, fname)
            if os.path.isfile(p):
                entry = meta.get(kind) or {}
                entry.setdefault("name", fname)
                entry["size"] = os.path.getsize(p)
                meta[kind] = entry
            else:
                meta.pop(kind, None)
        return meta

    def _upload_status(self):
        status = {}
        if os.path.isdir(UPLOAD_DIR):
            for sid in os.listdir(UPLOAD_DIR):
                if not ID_RE.match(sid):
                    continue
                d = os.path.join(UPLOAD_DIR, sid)
                if not os.path.isdir(d):
                    continue
                meta = self._read_meta(d)
                if meta:
                    status[sid] = meta
        return status

    # ---------- GET ----------
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/api/uploads":
            self._json(self._upload_status())
            return
        if path == "/api/messages":
            # 新的在前
            self._json(sorted(_load_messages(), key=lambda m: m.get("ts", 0), reverse=True))
            return
        if path.startswith("/uploads/"):
            parts = path.split("/")
            if len(parts) == 4 and ID_RE.match(parts[2]) and parts[3] in KINDS.values():
                fp = os.path.join(UPLOAD_DIR, parts[2], parts[3])
                if os.path.isfile(fp):
                    ctype = ("application/pdf" if parts[3].endswith(".pdf")
                             else "application/xml")
                    # 串流回應：不把整個檔案讀入記憶體（上限 50MB 的 PDF 亦然）
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(os.path.getsize(fp)))
                    self.end_headers()
                    with open(fp, "rb") as f:
                        shutil.copyfileobj(f, self.wfile)
                    return
                self.send_error(404, "File not found")
                return
            self.send_error(400, "Bad upload path")
            return
        super().do_GET()

    # ---------- POST（上傳 / 轉譜） ----------
    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/jianpu-convert":
            length = self._content_length()
            if length <= 0 or length > 512 * 1024:
                self._json({"ok": False, "error": "內容為空或過大（上限 512KB） Empty or too large (512KB max)"}, 400)
                return
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                self._json({"ok": False, "error": "JSON 解析失敗 JSON parse failed"}, 400)
                return
            try:
                result = jianpu_to_musicxml.convert(payload.get("text") or "")
            except jianpu_to_musicxml.JianpuError as e:
                self._json({"ok": False, "error": str(e)}, 400)
                return
            self._json({"ok": True, "title": result["title"],
                        "musicxml": result["musicxml"],
                        "warnings": result["warnings"]})
            return
        if parsed.path == "/api/official-pdf":
            q = urllib.parse.parse_qs(parsed.query)
            song_id = (q.get("songId") or [""])[0]
            song_dir = self._song_dir(song_id)
            if not song_dir:
                self._json({"ok": False, "error": "參數錯誤 Invalid parameters"}, 400)
                return
            url = _song_pdf_url(song_id)
            if not url:
                self._json({"ok": False, "error": "查無此曲的官方 PDF 來源 No official PDF source found for this song"}, 404)
                return
            # 優先使用本機快取（library/pdfs/<id>.pdf），缺檔時從官方網站下載
            cached = os.path.join(PDF_DIR, f"{song_id}.pdf")
            src = cached
            if not (os.path.isfile(src) and os.path.getsize(src) > 500):
                os.makedirs(PDF_DIR, exist_ok=True)
                if not pdf_utils.fetch_pdf(url, cached):
                    self._json({"ok": False, "error": "官方 PDF 下載失敗（可能網路不通或來源已失效） Official PDF download failed (network down or source unavailable)"}, 502)
                    return
            # 串流複製到上傳目錄：不把整份 PDF 讀入記憶體
            os.makedirs(song_dir, exist_ok=True)
            dest_pdf = os.path.join(song_dir, KINDS["pdf"])
            with open(src, "rb") as fsrc, open(dest_pdf, "wb") as fdest:
                shutil.copyfileobj(fsrc, fdest)
            meta = self._read_meta(song_dir)
            meta["pdf"] = {"name": f"official-{song_id}.pdf", "size": os.path.getsize(dest_pdf), "official": True}
            with open(os.path.join(song_dir, "meta.json"), "w", encoding="utf-8") as f:
                json.dump(meta, f, ensure_ascii=False, indent=2)
            self._json({"ok": True})
            return
        if parsed.path == "/api/messages":
            length = self._content_length()
            if length <= 0 or length > 64 * 1024:
                self._json({"ok": False, "error": "內容為空或過大（上限 64KB） Empty or too large (64KB max)"}, 400)
                return
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                self._json({"ok": False, "error": "JSON 解析失敗 JSON parse failed"}, 400)
                return
            content = (payload.get("content") or "").strip()
            category = (payload.get("category") or "").strip()
            name = (payload.get("name") or "").strip()
            if not content:
                self._json({"ok": False, "error": "請填寫留言內容 Please enter a message"}, 400)
                return
            if len(content) > 2000:
                self._json({"ok": False, "error": "留言內容過長（上限 2000 字） Message too long (2000 characters max)"}, 400)
                return
            if category not in MSG_CATS:
                self._json({"ok": False, "error": "留言類別不正確 Invalid message category"}, 400)
                return
            if len(name) > 30:
                self._json({"ok": False, "error": "暱稱過長（上限 30 字） Nickname too long (30 characters max)"}, 400)
                return
            with _MSG_LOCK:
                msgs = _load_messages()
                mid = hashlib.sha1(f"{time.time()}|{content}".encode()).hexdigest()[:12]
                msgs.append({"id": mid, "category": category, "name": name or "匿名",
                             "content": content, "ts": int(time.time())})
                _save_messages(msgs)
            self._json({"ok": True, "id": mid})
            return
        if parsed.path == "/api/ocr-prefill":
            q = urllib.parse.parse_qs(parsed.query)
            song_id = (q.get("songId") or [""])[0]
            song_dir = self._song_dir(song_id)
            if not song_dir:
                self._json({"ok": False, "error": "參數錯誤 Invalid parameters"}, 400)
                return
            check = _ocr_check()
            if check:
                self._json({"ok": False, "error": check}, 400)
                return
            src = _song_pdf_path(song_id)
            if not src:
                self._json({"ok": False, "error": "此曲沒有可用的樂譜 PDF（請先上傳或下載官方 PDF） No usable score PDF for this song (upload one or download the official PDF)"}, 404)
                return
            tokens = _ocr_first_page(src)
            if tokens is None:
                self._json({"ok": False, "error": "OCR 失敗（第一頁無法辨識或 swift 執行失敗） OCR failed (first page unreadable or swift failed)"}, 500)
                return
            self._json({"ok": True, "tokens": tokens})
            return
        if parsed.path != "/api/upload":
            self.send_error(404)
            return
        q = urllib.parse.parse_qs(parsed.query)
        song_id = (q.get("songId") or [""])[0]
        kind = (q.get("kind") or [""])[0]
        name = (q.get("name") or [""])[0]
        song_dir = self._song_dir(song_id)
        if not song_dir or kind not in KINDS:
            self._json({"ok": False, "error": "參數錯誤 Invalid parameters"}, 400)
            return
        length = self._content_length()
        if length <= 0 or length > MAX_UPLOAD:
            self._json({"ok": False, "error": "Content-Length 缺失、無效或檔案過大（上限 50MB） Missing, invalid, or too-large Content-Length (50MB max)"}, 400)
            return
        data = self.rfile.read(length)
        # 上傳內容格式驗證：PDF 需以 %PDF 開頭，MusicXML 需以 < 開頭（避免任意檔案冒充）
        if kind == "pdf":
            if len(data) < 4 or data[:4] != b"%PDF":
                self._json({"ok": False, "error": "檔案不是有效的 PDF（內容應以 %PDF 開頭） Not a valid PDF (content must start with %PDF)"}, 400)
                return
        else:
            stripped = data.lstrip()
            if not stripped[:1] == b"<":
                self._json({"ok": False, "error": "檔案不是有效的 MusicXML（內容應以 < 開頭） Not a valid MusicXML (content must start with <)"}, 400)
                return
        os.makedirs(song_dir, exist_ok=True)
        fname = KINDS[kind]
        with open(os.path.join(song_dir, fname), "wb") as f:
            f.write(data)
        meta = self._read_meta(song_dir)
        meta[kind] = {"name": os.path.basename(name) or fname, "size": length}
        with open(os.path.join(song_dir, "meta.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)
        self._json({"ok": True})

    # ---------- DELETE（刪除） ----------
    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/messages":
            q = urllib.parse.parse_qs(parsed.query)
            mid = (q.get("id") or [""])[0]
            with _MSG_LOCK:
                msgs = _load_messages()
                remain = [m for m in msgs if m.get("id") != mid]
                if len(remain) == len(msgs):
                    self._json({"ok": False, "error": "找不到該留言 Message not found"}, 404)
                    return
                _save_messages(remain)
            self._json({"ok": True})
            return
        if parsed.path != "/api/upload":
            self.send_error(404)
            return
        q = urllib.parse.parse_qs(parsed.query)
        song_id = (q.get("songId") or [""])[0]
        kind = (q.get("kind") or [""])[0]
        song_dir = self._song_dir(song_id)
        if not song_dir or kind not in KINDS:
            self._json({"ok": False, "error": "參數錯誤 Invalid parameters"}, 400)
            return
        fp = os.path.join(song_dir, KINDS[kind])
        if os.path.isfile(fp):
            os.remove(fp)
        meta = self._read_meta(song_dir)
        meta.pop(kind, None)   # 移除該檔案對應的 meta 項目
        if meta:
            with open(os.path.join(song_dir, "meta.json"), "w", encoding="utf-8") as f:
                json.dump(meta, f, ensure_ascii=False, indent=2)
        else:
            # meta 已無內容：先移除 meta.json 再刪空資料夾
            try:
                os.remove(os.path.join(song_dir, "meta.json"))
            except OSError:
                pass
            try:
                os.rmdir(song_dir)
            except OSError:
                pass
        self._json({"ok": True})


if __name__ == "__main__":
    os.chdir(ROOT)
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    os.environ.setdefault("LC_ALL", "C")
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as httpd:
        print(f"主日彌撒歌曲播放程式已啟動：http://127.0.0.1:{PORT}/")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
