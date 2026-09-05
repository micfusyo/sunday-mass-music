#!/usr/bin/env python3
"""全量官方 PDF 連結健康檢查（519 首）。

對 index.json 的每首曲目做 HEAD（後備 GET Range），回報：
  ok 可下載 / dead 死連結（404 等）/ err 網路錯誤 / html 非 PDF 回應。
使用下載覆寫（pdf_utils.PDF_URL_OVERRIDES）後的有效網址檢查。
"""
import json
import sys
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, "tools")
import pdf_utils  # noqa: E402

HEADERS = {"User-Agent": "Mozilla/5.0", "Range": "bytes=0-0"}


def check(url, strict=False):
    """回傳 (status, content_type, ok)。strict=True 時直接 GET+Range 驗證 %PDF 魔數。"""
    if not strict:
        # 先 HEAD
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}, method="HEAD")
            with urllib.request.urlopen(req, timeout=20) as r:
                ctype = r.headers.get("Content-Type", "")
                return r.status, ctype, True
        except urllib.error.HTTPError as e:
            return e.code, "", False
        except Exception:
            pass
    # GET Range（只取前幾個 bytes，驗證 %PDF 魔數）
    try:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=25) as r:
            data = r.read(512)
            ctype = r.headers.get("Content-Type", "")
            ok = bool(data.startswith(b"%PDF"))
            return r.status, ctype, ok
    except urllib.error.HTTPError as e:
        return e.code, "", False
    except Exception:
        return -1, "", False


def main():
    strict = "--strict" in sys.argv
    idx = json.load(open("library/index.json"))
    items = []
    for sid, v in idx.items():
        url = pdf_utils.pdf_download_url(sid, v["pdf"])
        items.append((sid, v["title"], url, v["pdf"]))
    print(f"檢查 {len(items)} 首…", file=sys.stderr)

    results = {}
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=12) as ex:
        futs = {ex.submit(check, url, strict): sid for sid, _, url, _ in items}
        for i, fut in enumerate(futs):
            sid, title, url, orig = next((x for x in items if x[0] == futs[fut]), (None,) * 4)
            try:
                results[sid] = (fut.result(), title, url, orig)
            except Exception as e:
                results[sid] = ((-1, "", False), title, url, orig)
            if (i + 1) % 100 == 0:
                print(f"  {i + 1}/{len(items)}  ({time.time() - t0:.0f}s)", file=sys.stderr)

    # 分類
    dead, errs, ok = [], [], []
    for sid, ((status, ctype, good), title, url, orig) in results.items():
        if good:
            ok.append(sid)
        elif status in (404, 403, 410):
            dead.append((sid, title, url, orig, status))
        else:
            errs.append((sid, title, url, status, ctype))

    print(f"\n=== 結果：ok {len(ok)}｜死連結 {len(dead)}｜其他錯誤 {len(errs)}（總 {len(results)}）===")
    for sid, title, url, orig, st in sorted(dead, key=lambda x: x[1]):
        mark = "（已覆寫）" if url != orig else ""
        print(f"DEAD {st} {sid} {title!r} -> {orig}  {mark}")
    for sid, title, url, st, ctype in sorted(errs, key=lambda x: x[1]):
        print(f"ERR  {st} {sid} {title!r} -> {url}  type={ctype}")
    return 1 if dead or errs else 0


if __name__ == "__main__":
    sys.exit(main())
