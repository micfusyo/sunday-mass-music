# 主日彌撒歌曲播放程式 — 專案規格與進度

> 最後更新：2026-09-05（第二次複審）

## 一、專案簡介

為天主教會堂區設計的**主日彌撒歌曲播放程式**（Web App）。會眾可依年度（甲／乙／丙年）瀏覽「主日／節日」的選曲參考曲目，為每首曲目上傳**樂譜 PDF**（預覽用）與 **MusicXML**（播放用），並以五線譜、簡譜、歌詞三種面板同步播放。

- 資料來源：台灣主教團禮儀及聖事委員會聖樂組《主日彌撒選曲參考曲目》（openmind.catholic.org.tw）
- 語言：繁體中文（zh-Hant）
- 部署方式：**純靜態網站 + Python 標準庫 HTTP 伺服器**，零依賴、無建置步驟

## 二、技術規格

### 執行方式

```bash
python3 serve.py [port]   # 預設 8000，瀏覽 http://127.0.0.1:8000/
```

### 前端（index.html + js/app.js + css/styles.css）

六大畫面（以 JS 切換 view）：

| 畫面 | 功能 |
|---|---|
| 主頁 | 四大選卡：甲年／乙年／丙年／所有曲目，底部顯示音樂庫統計 |
| 主日/節日選卡 | 列出該年度全部主日／節日，支援名稱搜尋 |
| 選曲參考曲目 | **條列式**列出該主日的選曲：勾選框（加入播放清單）＋曲名＋可/不可預覽・可/不可播放狀態＋五個操作按鈕（PDF 上傳／XML 上傳／參數設置／修改曲名／刪除曲目） |
| 播放清單 | 勾選多首曲目組成播放清單，可單曲播放或**依序自動播放全部**（播完自動接續下一首，只播已上傳 MusicXML 者） |
| 參數設置 | 上傳／刪除 PDF 與 MusicXML；調整播放參數；進入轉譜工具 |
| 轉譜工具 | **選擇轉換方式（簡譜轉譜／五線譜 OMR）**，簡譜文字輸入、即時預覽播放、儲存為此曲 MusicXML |
| 播放頁 | alphaTab 五線譜 + 簡譜 + 歌詞三面板同步播放 |

**播放引擎**：alphaTab 1.8.4 + sonivox.sf2（vendored）。

**播放參數（每首曲目獨立，存 localStorage，key = `massmusic.settings.<songId>`）**：

- 樂器音色（10 種；預設「依譜面指示」，無指定則用管風琴 program 19，可從 MusicXML 的 midi-program 自動偵測）
- 音量 0–100%、KEY 移調 ±7 半音、速度 50–150%、重複播放 1/2/3 次或無限
- 顯示內容勾選：五線譜／簡譜／歌詞、歌詞字體大小 120–400%
- 播放時自動捲動跟隨、播放結束後返回選曲列表

**簡譜／歌詞面板**：由 MusicXML 即時推算——依調號 fifths 得主音，映射到 1–7 級數並以高低音點標示八度、依時值畫下底線、附歌詞逐字對齊；播放時依 beat 高亮、自動捲動。

**轉譜工具**（`/api/jianpu-convert` 由伺服器端 Python 引擎處理）：

- **簡譜轉譜（推薦）**：以文字記譜輸入簡譜（`K:` 調號、`M:` 拍號、`T:` 速度、`|` 小節、`5-` 時值、`1'`／`6,` 八度點、`0` 休止、`5~` 連音、`5{詞}` 歌詞）→ 自動產生 MusicXML → 進入播放頁完整預覽（五線譜＋簡譜＋歌詞，可試聽）→ 一鍵儲存為此曲 play.musicxml
- **五線譜 OMR（保留原流程）**：顯示外部 Audiveris／MuseScore 辨識步驟，辨識結果可上傳或放入 `library/musicxml/` 後由 `convert_to_musicxml.py` 匯入

### 後端（serve.py，純 stdlib）

- 靜態伺服器（no-cache，開發友善）
- 上傳 API：
  - `GET /api/uploads` — 全部上傳狀態
  - `POST /api/upload?songId=<12hex>&kind=pdf|musicxml&name=<原名>`（body 為檔案，上限 50MB）
  - `DELETE /api/upload?songId=<12hex>&kind=pdf|musicxml`
  - `GET /uploads/<songId>/preview.pdf | play.musicxml`
- 轉譜 API：
  - `POST /api/jianpu-convert`（JSON `{"text": "簡譜記譜"}`）→ `{ok, title, musicxml, warnings}`；記譜錯誤回 400 + 中文錯誤訊息
- 檔案存於 `library/uploads/<songId>/`（`preview.pdf`、`play.musicxml`、`meta.json`）
- 曲目 id = `sha1(pdf_url)` 前 12 hex

### 資料結構

- `data/library.json`：甲／乙／丙年 × 主日/節日 → 選曲清單（title + pdf url）＋「所有主日彌撒曲目」聚合視圖
  - 甲年 65 個主日／1797 條、乙年 65／1696、丙年 68／1580
- `library/index.json`：519 首**去重後**的唯一曲目（id → title、pdf、musicxml）
- `library/pdfs/`：518 個下載的 PDF（sha1-12.pdf）
- `library/musicxml/`：seed 曲目 MusicXML（目前 1 首：奇異恩典 `c23311c462c8.musicxml`）
- `library/uploads/`：使用者上傳（測試曲 `c23311c462c8` = 奇異恩典）
- `data/samples/jianpu_sample.txt`：簡譜記譜示範檔（奇異恩典）

## 三、工具管線（tools/）

| 工具 | 功能 |
|---|---|
| `jianpu_to_musicxml.py` | **簡譜專用轉檔程式**：文字簡譜記譜 → MusicXML（調號／拍號／八度／時值／歌詞／連音／束縛），支援 CLI 與 `convert()` 函式（serve.py 端點共用同一引擎） |
| `convert_to_musicxml.py` | 建立 `library/index.json`：依 seed 表（曲名→檔名）與外部 OMR 匯入的 `library/musicxml/` 檔案連結 MusicXML（原掃描渲染已移除） |
| `parse_library.py` | 抓取三個年度的選曲頁 HTML，解析表格 → `data/library.json`（原始 HTML 存 `data/raw/`） |
| `download_pdfs.py` | 依 library.json 下載全部唯一 PDF → `library/pdfs/`（重試 3 次、驗證 %PDF 魔數） |
| `render_pdf.py` | macOS sips + PIL 把 PDF 轉 PNG（目前無自動呼叫端，供未來 OCR／預覽需求） |
| `ocr.swift` | macOS Vision OCR（zh-Hant + en-US），輸出 JSON（text + bounding box） |
| `daemonize.py` | double-fork 脫離行程群組，背景啟動 serve.py:8123 |

## 四、目前進度

### ✅ 已完成

- [x] 選曲資料爬取與解析：甲／乙／丙年全部主日（519 首唯一曲目）
- [x] PDF 大量下載（518 份）
- [x] 靜態伺服器 + 上傳／刪除 API（50MB 上限、meta.json）
- [x] 前端六大畫面、導覽 stack、主日搜尋、狀態徽章
- [x] alphaTab 播放 + 移調／速度／音量／重複
- [x] 簡譜與歌詞面板（從 MusicXML 即時推算、播放高亮、自動捲動）
- [x] 每曲參數設定（localStorage 持久化）＋浮動控制面板（可拖曳）
- [x] 樂器自動偵測（MusicXML midi-program）
- [x] **簡譜專用轉檔程式**（Python 引擎 + Web 介面 + `POST /api/jianpu-convert`）
- [x] **轉換前選擇模式**：簡譜轉譜（推薦）／五線譜 OMR（保留原流程）
- [x] 簡譜示範檔（奇異恩典）＋ 一鍵載入、即時預覽播放、儲存為此曲 MusicXML
- [x] 原譜參考：優先顯示已上傳 PDF，其次 `library/pdfs/`，按需載入（不自動嵌入）
- [x] 移除無效掃描資料（`library/scans/` 已刪除，管線不再產生）
- [x] seed 機制就位：奇異恩典 MusicXML 置入 `library/musicxml/`，index.json 已連結
- [x] **選曲列表改為條列式**：勾選框＋曲名＋狀態＋PDF/XML 上傳・參數・改名・刪除五按鈕（2026/8/14 想法）
- [x] **播放清單**：跨主日勾選→底部工具列→播放清單頁→單曲播放／依序自動播放全部
- [x] 曲名修改與刪除曲目（localStorage 持久化），提供「還原此主日」恢復隱藏曲目
- [x] **列表按鈕調整**（2026/8/14 想法）：PDF／XML 上傳按鈕改為「👁 預覽」（有上傳 PDF 才啟用，遮罩內嵌檢視）；勾選框僅在「可預覽或可播放」時啟用
- [x] **播放清單看譜模式**：僅可預覽的曲目在依序播放流程中改開 PDF 看譜演唱（⏭ 下一首接續）；播放清單頁按鈕動態顯示「▶ 播放／📄 看譜」
- [x] **首頁版權與免責聲明**（2026/8/16）：主頁底部新增聲明區塊——版權聲明（免費非營利、資料來源為主教團聖樂組官網、僅供禮儀與練習用途）與免責聲明（以「現況」提供、不保證正確、損害不賠）
- [x] **留言板**（2026/8/16）：主頁聲明下方新增簡易留言板——類別（🛠 操作問題／💡 功能建議／⚖ 侵權處理）＋暱稱（選填）＋內容，送出後即時顯示於列表（新的在前）；伺服器端點 `GET/POST/DELETE /api/messages`（存 `data/messages.json`，內容上限 2000 字、類別與暱稱驗證）；刪除用自製確認框；Ctrl/⌘+Enter 快捷送出；`.gitignore` 已排除留言檔

### ⚠️ 待辦／可能方向

- [x] **簡譜 OCR 半自動預填**（✅ 已實作 2026/8/15）：`ocr.swift`（macOS Vision）已整合——伺服器新端點 `POST /api/ocr-prefill?songId=<id>`（PDF 來源：已上傳→library/pdfs 快取→官網下載；`render_pdf.py` 轉第一頁 PNG→swift OCR→回傳 tokens）；轉譜工具新增「📷 OCR 預填簡譜」按鈕（無 PDF 時停用），前端 `assembleJianpuDigits`（utils.js，有單元測試）把 tokens 依行排序、過濾歌詞、取數字最多的一行預填進輸入框，使用者只需修正時值與高低音點；非 macOS／缺 swift／無 PDF 都有中文錯誤訊息。實測：奇異恩典掃描 PDF 辨識出 18 個 tokens（含數字與「•」高音點），瀏覽器預填「5 3 3 1 3」→ toast 提示修正；後續再升級：`ocrTokensToJianpu`（utils.js）依輸入框 `M:` 拍號把數字自動分小節（`| 5 6 7 1 | …`，以視覺 x 間隙偵測第一小節弱起），保留既有標頭行，toast 顯示音符與小節數；groupMeasures／ocrTokensToJianpu 各有單元測試，實測 M:3/4 → 5 音分成「| 5 3 | 3 1 3 |」預覽零警告
- [x] 缺 1 首 PDF 已查明並修復（✅ 2026/8/15）：缺的是 `d752c524716c` 領主曲（劉志明《感恩禮讚》P.39）——官網連結 `Liu-Lent39.pdf` 本身已是死連結（404，2026/8/15 抓頁確認，單頁命名變體全 404）；改用同書範圍檔 `Liu-Lent36-40.pdf`（5 頁含 P.39）；實作「下載網址覆寫」`pdf_utils.PDF_URL_OVERRIDES`（曲目 id 不變，serve.py 的 `/api/official-pdf` 與 download_pdfs.py 皆採用）；`library/pdfs` 已補齊 519 份，端到端驗證通過
- [x] 全量 PDF 連結健康檢查（✅ 2026/8/15）：新增 `tools/check_pdf_links.py`（12 執行緒並行，HEAD 後備 GET+Range 驗證 `%PDF` 魔數）對全部 519 首跑嚴格檢查——**ok 519｜死連結 0｜其他錯誤 0**；覆寫清單僅剩先前修復的 1 首（d752c524716c），其餘 518 首官方連結全部有效
- [x] 記譜格式擴充（✅ 已實作 2026/8/15）：①反覆記號——小節開頭 `|:`／`||:`（forward repeat）、結尾 `:|`／`:||`（backward repeat），輸出 `<barline><repeat direction>`；②裝飾音——`^5` 倚音（MusicXML `<grace/>`，不佔拍、`^5_` 十六分）、`5t` 顫音（trill-mark）、`5>` 重音（accent）；③多段歌詞——`5{詞1/詞2}` 以 `/` 分隔，輸出多個 `<lyric number=1|2>`（alphaTab 顯示兩行、簡譜面板取第一段）；新增 `data/samples/jianpu_features.txt` 範例與 `tests/test_jianpu.py`（6 組零依賴測試全過）；瀏覽器實測五線譜反覆記號／tr／雙行歌詞渲染正確；後續再支援**獨立延音線** `5 - - 6`（單獨 `-` 為前音延長 1 拍，可連寫 `--` 或分開，與黏著式 `5--` 等價；小節開頭或倚音後接 `-` 會給中文錯誤；測試增至 9 組）
- [x] App 支援 index.json 的 seed／OMR MusicXML 狀態（✅ 已實作 2026/8/15）：新增 `musicXmlSource(songId)`（已上傳優先，其次 idx 的 `library/musicxml/` 內建）；列表徽章顯示「🎵 可播放（內建）」＋tooltip、勾選框與播放清單皆認 seed、參數頁顯示「內建 MusicXML…上傳可覆蓋」且播放鈕啟用、播放頁從 seed 實際載入播放、主頁統計改為「可播放 MusicXML：N 首（內建 M）」（含自訂曲目上傳、內建 0 不顯示括號）；以暫移奇異恩典上傳檔實測 seed 模式（徽章／參數／播放 28 音符零錯誤）與還原後 upload 優先，全部通過

## 五、🔍 專案審查建議（2026/8/15）

完整審查 serve.py / js/app.js（1403 行）/ index.html / styles.css / tools/ 六支腳本 / 資料結構後，整理如下（依優先度排序）：

### 🔴 高優先（建議盡快處理）

- [x] **serve.py Content-Length 解析無防護**（✅ 已修復 2026/8/15）：新增 `_content_length()` 安全解析，非數字 header 回 -1，兩端點回 400 JSON 不再崩潰；原始 socket 送 `Content-Length: abc` 實測兩端點皆正常回應
- [x] **renderSongs 每次重算全部曲目 SHA-1**（✅ 已修復 2026/8/15）：loadData 時以 index.json 建立 `state.pdfToId`（pdf url → id，519 筆），renderSongs 直接取用，僅缺漏時才後備計算；抽驗 id 與 SHA-1 一致
- [x] **上傳內容無格式驗證**（✅ 已修復 2026/8/15）：/api/upload 上傳前檢查 PDF 魔數 `%PDF` 與 MusicXML `<` 開頭，不符回 400；文字冒充 PDF/MusicXML 實測都被拒絕，正常檔案照常通過
- [x] **原生 confirm 在 WebView 卡死**（✅ 已修復 2026/8/15）：新增自製確認對話框 `#confirm-overlay`（#index.html + CSS），取代刪除曲目的 `confirm()`；支援 確定／取消／Esc／點背景關閉；瀏覽器實測刪除→取消→刪除→確定→還原全流程正常，不再阻塞主執行緒

### 🟡 中優先（體驗／穩定性）

- [x] **GET /uploads 整檔讀入記憶體**（✅ 已修復 2026/8/15）：改用 `shutil.copyfileobj` 串流回應（先送 Content-Length 再串流），大 PDF 不再整檔讀入記憶體；curl 實測 PDF 正常回傳
- [x] **serve.py 每次請求重載 data/library.json**（✅ 已修復 2026/8/15）：新增 `_load_library()` module 級快取（以 mtime 偵測檔案變動），official-pdf 端點不再每次 json.load 25,931 行
- [x] **曲名品質**（✅ 已修復 2026/8/15）：查明官網殘缺標題僅 8 首唯一曲目（連結文字只有頁碼/編號，真正曲名在連結前文字）；`parse_library.py` 新增弱標題恢復邏輯（WEAK_TITLE_RE＋recover_title，供未來重爬）；`convert_to_musicxml.py` 新增 `TITLE_OVERRIDES`（8 首人工核對曲名，如 每逢試探時／上主發了誓言／仁慈的聖父／主，禰是天主／喜悅之糧／人啊！你的生命有如小草）重建 index.json；app 的 `songDisplayName` 優先顯示 index 策展標題（改名＞index＞原始爬取）；瀏覽器實測列表顯示正確
- [x] **alphaTab 載入錯誤未接**（✅ 已修復 2026/8/15）：監聽 `api.error` 事件＋包住 `api.load` 的同步例外，失敗時 `showPlayError` 顯示「⚠ MusicXML 載入失敗：…」並隱藏面板、停用播放鈕；以無效 XML 實測錯誤訊息正常出現，正常播放不受影響
- [x] **repo 缺 README.md 與 .gitignore**（✅ 已修復 2026/8/15）：新增 `README.md`（簡介、快速開始、功能表、API、工具管線、簡譜格式、目錄、常見任務）與 `.gitignore`（uploads／pdfs 快取／data/raw／__pycache__ 等）

### 🟢 低優先（維護／長期）

- [x] **tools/daemonize.py 硬編碼**（✅ 已修復 2026/8/15）：參數化 `python3 tools/daemonize.py [port] [logfile]`（預設 8123／/tmp/serve.log），父行程 polling 改為對應 port；實測自訂 8124 啟動→200→乾淨關閉
- [x] **tools/render_pdf.py 已無用**（✅ 已修復 2026/8/15）：docstring 標註「已棄用（DEPRECATED）」，執行時印出警告；保留供未來簡譜 OCR 參考
- [x] **下載邏輯重複**（✅ 已修復 2026/8/15）：新增 `tools/pdf_utils.py`（`fetch_pdf(url, dest)`，含 %PDF 魔數驗證），serve.py 與 download_pdfs.py 皆改用，移除 serve.py 內重複的 `_fetch_pdf`
- [x] **簡譜顯示對升降音不精確**（✅ 已修復 2026/8/15）：`degreeOf` 重寫為三層判定——①調內音精確命中（轉位音階，無升降）→ ②MusicXML 拼法（alphaTab `n.accidentalMode`：3=♯ 4=𝄪 5=♭ 6=𝄫）→ ③最近音級平手依調號傾向（fifths<0 偏♭）；簡譜面板渲染 ♯/♭/𝄪/𝄫（`.jp-acc` 上標縮小）；順手修正既有 `octaveCls` 負八度邊界不對稱 bug（rel=-12 原本誤顯示雙點）；實測 F#→4♯、B♭→7♭ 正確
- [x] **localStorage 無清理機制**（✅ 已修復 2026/8/15）：主頁新增「🧹 清除所有本機資料」按鈕（自製確認框），清除全部 `massmusic.*` keys（改名／刪除／自訂／參數／轉譜暫存／面板位置）並重繪；實測清除後 localStorage 為空
- [x] **前端無自動測試**（✅ 已修復 2026/8/15）：抽出純函式至 `js/utils.js`（UMD：瀏覽器 `window.MusicUtils`／Node `module.exports`），app.js 改用；新增 `tests/logic.test.js`（`node tests/logic.test.js`，零依賴），涵蓋 esc／fifthsToPc／degreeOf 升降記號、八度、各調案例（C/D/F 大調＋MusicXML 拼法）

## 六、🔍 專案複審建議（2026/9/5 第二次審查）

第二次完整審查（serve.py / js/app.js 1699 行 / index.html / css/styles.css / js/utils.js / tools/ 九支腳本 / 資料結構 / 測試）。
確認事項：node＋python 測試全過；資料統計核對無誤（519 首、甲 65／乙 65／丙 68 主日、甲 1797／乙 1696／丙 1580 條）；
實測伺服器：`/tools/` 回傳目錄列表、`/favicon.ico` 404、`/api/uploads` 正常。依優先度排序如下：

### 🔴 高優先（正確性／文件與行為不符）

- [x] **tools/parse_library.py 儲存原始 HTML 的邏輯有 bug**（✅ 已修復 2026/9/5）：原 `f.write(open(...,"w") and "")` 把檔案開啟兩次並寫入空字串。`parse_page` 改為回傳 `(sundays, html)`，main() 直接 `f.write(html)` 寫入；已以 stub fetch 單元驗證寫檔內容正確，並真實抓取官網驗證 `data/raw/*.html` 全部非空（甲 397,987／乙 377,320／丙 384,678 bytes，解析出 519 首唯一曲目與現有資料一致）。
- [x] **播放清單未持久化，與 README 不符**（✅ 已實作 2026/9/5）：新增 `massmusic.playlist`（localStorage）存／載——`updatePlaylistBar()` 作為單一入口在勾選／移除／清空／刪除時儲存 `[{id, year, sundayName}]`；`loadPlaylist()` 於 boot 時依 id 從 library 找回官方曲目、從 `massmusic.customs` 找回自訂曲目還原勾選，無法解析的舊項目自動略過；README 說明同步補上 key。

### 🟡 中優先（穩定性／體驗）

- [x] **伺服器開放目錄列表**（✅ 已修復 2026/9/5）：覆寫 `Handler.list_directory()`，無 index.html 的目錄請求一律回 404。實測 `/` 200（index.html 正常）／`/tools/`、`/library/`、`/data/`、`/css/` 全 404，`/uploads/` 仍由既有 handler 回 400。
- [x] **messages.json 寫入非原子＋並發可能遺失更新**（✅ 已修復 2026/9/5）：`_save_messages` 改為 `tempfile.mkstemp` 寫同目錄暫檔＋flush/fsync＋`os.replace` 原子替換（失敗自動清暫檔）；新增 module 級 `_MSG_LOCK = threading.Lock()`，POST／DELETE 的 read-modify-write 段落以 `with _MSG_LOCK` 保護。實測：20 筆並發 POST（-P10）全部入庫無遺失、檔案隨時為有效 JSON、無殘留 .tmp；DELETE 逐筆刪除後回歸 `[]`。
- [x] **OCR 暫存 PNG 檔名碰撞**（✅ 已修復 2026/9/5）：`_ocr_first_page` 改用 `tempfile.NamedTemporaryFile(suffix=".png", delete=False)` 產生每次唯一的暫存檔名（不再用 `os.getpid()`），finally 仍會清除。tests/test_serve.py 新增 `test_ocr_temp_png_unique`（stub render／swift，8 執行緒並發）：8 次呼叫 8 個相異檔名、全部成功、不留殘檔；並驗證舊版實作並發只產生 1 個檔名（此測試確實能抓出舊 bug）。
- [x] **`_song_pdf_url` 每次請求全量掃描 library.json**（✅ 已修復 2026/9/5）：`_load_library` 載入／重載時一併建立 `id（sha1[:12]）→ pdf url` 對照表（存於 `_LIB_CACHE["pdf_urls"]`，519 筆），`_song_pdf_url` 改為 O(1) 查詢＋套用 `PDF_URL_OVERRIDES`。驗證：對照表大小 519＝index 唯一曲目數、抽樣 22 首（含覆寫曲目 d752c524716c）與舊全量掃描結果全部一致、查無來源回 None。
- [x] **/api/official-pdf 整檔讀入記憶體**（✅ 已修復 2026/9/5）：改為 `shutil.copyfileobj` 串流複製快取檔到上傳目錄，meta 的 size 改用 `os.path.getsize`（不再整檔讀入記憶體）；tests/test_serve.py 的 official-pdf 404／502／成功三路徑全過。

### 🟢 低優先（維護／整潔／體驗）

- [x] **移除 `window.__Player = Player` 除錯掛鉤**（✅ 已實作 2026/9/5）：已刪除，程式內無其他引用。
- [x] **`goBack()` 的 `const prev` 未使用**（✅ 已實作 2026/9/5）：已移除該未用變數；app.js 已 1730 行單體檔，拆模組（播放器／導覽／轉譜／主頁分檔）仍為長期選項，暫不處理。
- [x] **cache-busting `?v=2` 寫死在 index.html**（✅ 已實作 2026/9/5）：版本改為單一來源——`window.APP_VERSION` 由 index.html `<head>` 的 inline 常數定義，CSS `<link>` 與 `js/app.js` 都以 `document.write` 帶上 `?v=<APP_VERSION>`（utils.js 維持不帶參數）；app.js 的 `APP_VERSION` 改為讀取 `window.APP_VERSION`（不再自己定義）。實測：樣式表與 app.js 請求皆為 `?v=v1.0.2`、徽章正常、首頁正常渲染、無 console 錯誤。
- [x] **缺少伺服器端點自動化測試**（✅ 已實作 2026/9/5）：新增 `tests/test_serve.py`（in-process：`python3 tests/test_serve.py`，零依賴）——以 ThreadingHTTPServer 隨機埠啟動 serve.Handler，UPLOAD_DIR／PDF_DIR／MESSAGES_FILE 全指向 tempfile 暫存（不動真實資料）。測試：目錄列表已停用、上傳格式驗證＋上傳/下載/刪除、路徑穿越防護（含 %2F）、官方 PDF（404／502／成功）、留言 CRUD（驗證＋新的在前＋刪除）、並發安全（8 執行緒 × 5 筆 POST 全入庫、檔案仍為有效 JSON）；其後再加 OCR 暫存檔名並發測試，現共 7 組全過。
- [x] **`/favicon.ico` 回 404**（✅ 已修復 2026/9/5）：index.html `<head>` 加 inline data-URI favicon（SVG 🎵，`<link rel="icon">`），瀏覽器不再自動請求 /favicon.ico。實測：全新載入頁面的 resource timing 中 favicon 請求數為 0（其餘 8 個 css/js/data/api 資源正常）、console 無錯誤。
- [x] **播放頁無鍵盤快捷**（✅ 已實作 2026/9/5）：統一鍵盤 handler——**空白鍵**＝播放頁播放／暫停（輸入框／select／按鈕聚焦時不攔截，保留原生操作）；**Esc**＝依序關閉確認框 → PDF 預覽遮罩 → 浮動控制面板（收合為 mini）。瀏覽器實測：轉譜預覽進播放頁按空白 ▶→⏸→▶ 正常切換、輸入框聚焦時空白不觸發、Esc 關閉 PDF 遮罩（含 body overflow 還原）／控制面板／確認框全過、mini 可再開；console 無錯誤（當時的 applyInstrument warning 已另行修復，見下條）。

- [x] **applyInstrument 對 alphaTab 1.8.4 設錯欄位**（✅ 已修復 2026/9/5）：轉譜產生的 MusicXML 讓 alphaTab 把 `playbackInfo.primary/secondaryChannel` 解成 MIDI 頻道**數字**（0／1）而非物件；原程式在 channel 上設 `.program` 於 strict mode 拋「Cannot create property 'program' on number」並中斷在 `loadMidiForScore()` 之前（樂器音色靜默不生效）。修正：`program` 只寫到 `playbackInfo.program`（alphaTab 播放器實際讀取的欄位），channel 為物件時才同步（相容其他模型）。實測：warning 消失、空白鍵播放正常、`pi.program` 由 18→19 且 `loadMidiForScore()` 不再拋錯。

（本次審查順手修正本文件過時資訊：標題日期、路徑速查的行數／份數，見下一節。）

## v1.0.3 待辦（2026/9/5 複審彙整）

第二次複審（見上方「六、專案複審建議」）共 14 個條目**已全數處理完畢**，測試時發現的 daemonize log 小問題、README 鍵盤快捷鍵小節也已處理；剩餘為一項長期選項（拆模組）與一項可選事項。彙整如下供下次改版（v1.0.3）規劃：

### ✅ 本次複審已修項目（14 項）

| 項目 | 檔案 | 類型 |
| --- | --- | --- |
| parse_library.py 原始 HTML 存檔 bug（寫空字串） | tools/parse_library.py | 修正 |
| 播放清單未持久化（與 README 宣稱不符） | js/app.js | 功能 |
| 伺服器開放目錄列表 | serve.py | 修正 |
| messages.json 原子寫入＋threading 鎖防並發覆蓋 | serve.py | 修正 |
| OCR 暫存 PNG 檔名碰撞（os.getpid → NamedTemporaryFile） | serve.py | 修正 |
| _song_pdf_url 全量掃描 → id→url 對照表 O(1) | serve.py | 優化 |
| /api/official-pdf 整檔讀入 → copyfileobj 串流 | serve.py | 優化 |
| 移除 window.__Player 除錯掛鉤 | js/app.js | 清理 |
| goBack() 未使用變數移除 | js/app.js | 清理 |
| cache-busting ?v=2 → window.APP_VERSION 自動帶入 | index.html＋js/app.js | 優化 |
| 新增 tests/test_serve.py（現共 7 組端點測試） | tests/test_serve.py | 測試 |
| 播放頁鍵盤快捷（空白鍵播放／Esc 關閉） | js/app.js | 功能 |
| applyInstrument：alphaTab 1.8.4 channel 為 number、勿設 .program | js/app.js | 修正 |
| favicon 404：inline data-URI SVG favicon | index.html | 修正 |

### 🔲 仍開放（可排進 v1.0.3）

- [x] **tools/daemonize.py log 重導未生效**（✅ 已修復 2026/9/5）：以 `os.open`＋`os.dup2(log, 1)`／`os.dup2(log, 2)` 取代 `sys.stdout/sys.stderr = open(LOG)`（exec 後重新綁定 fd 1／2 的問題）。實測：`daemonize.py 8124 /tmp/fb_daemon.log` 立即回傳（不再等 pipe 關閉）、連續請求逐筆寫入 log（200／404 皆記錄）。
- [ ] **app.js 拆模組（長期選項，🟢）**：現約 1750 行單體檔；拆播放器／導覽／轉譜／主頁分檔風險較高，建議 v1.0.4+ 或大改版再做。
- [x] （✅ 已實作 2026/9/5）README 新增「鍵盤快捷鍵 Keyboard Shortcuts」小節（空白鍵播放／暫停、Esc 依序關閉確認框→PDF 遮罩→浮動面板）。
- [ ] （可選）音色 program 0/1-based 對照釐清：alphaTab 存 0-based GM（MusicXML 匯入 19→存 18），確認 INSTRUMENTS／簡譜引擎 midi-program 標示是否一致（見 applyInstrument 修復紀錄的 before=18 現象）。

**改版動作**：✅ 已完成（2026/9/6）——`index.html` 的 `window.APP_VERSION` 已改為 `v1.0.3`（實測徽章與 CSS/JS `?v=v1.0.3` 自動帶入），README「版本紀錄」已新增 v1.0.3 一筆（彙整本次全部修復）。剩餘僅發佈動作（如 git commit／tag，視需要再執行）。

## 七、重要路徑速查

```
serve.py                  # 啟動伺服器（唯一入口）
index.html                # 單頁 HTML（六畫面 + 浮動面板）
js/app.js (約 1700 行)     # 全部前端邏輯
css/styles.css (約 600 行)
tools/jianpu_to_musicxml.py  # 簡譜轉 MusicXML 引擎（CLI + 函式）
tools/convert_to_musicxml.py # 索引建立（seed / OMR 匯入）
data/library.json          # 選曲資料庫（25,931 行）
library/index.json         # 曲目索引（519 首）
library/pdfs/              # 下載的原始 PDF（519 份）
library/musicxml/          # seed MusicXML（奇異恩典）
library/uploads/<id>/      # 使用者上傳檔案 + meta.json
data/samples/jianpu_sample.txt  # 簡譜記譜示範
vendor/                    # alphaTab + sonivox.sf2 + Bravura 字型
.freebuff/run.md           # 執行說明
```

想法：

2026/8/14 18:16
- 把選曲參考曲目裡由卡片式改為條列式，每條前面有選框，可勾選其中數條曲目做成播放清單，選框後面為曲名，接著為狀態：'不可預覽' 或 '可預覽' 以及 '不可播放' 或 '可播放'，接著是'pdf上傳'按鈕、'xml上傳'按鈕、'參數設置'按鈕、'修改曲名'按鈕、'刪除曲目'按鈕
  - ✅ 已實作（2026/8/14）：條列式 + 勾選播放清單 + 五按鈕；另加播放清單頁與依序自動播放；改名/刪除以 localStorage 持久化並可還原

2026/8/14 20:15
- 由於'pdf上傳'按鈕、'xml上傳'按鈕，已經實作在參數設置裡面，所以取消該兩個按鈕，改成'預覽'按鈕，該按鈕在有上傳過pdf檔才啟用，主要用來預覽pdf內容是否是所要的曲目，避免同名不同調
- 每條曲目前面的選框必須在'可預覽' 或是 '可播放' 有其中之一情況下才啟用，如果是'可播放'則正常播放曲目，如果只有'可預覽'則在播放清單的播放流程裡，改成打開pdf曲目，讓使用者在無播放音樂情況下可以自行看pdf曲譜演唱
  - ✅ 已實作（2026/8/14）：列表改為「👁 預覽／🎚 參數／✏ 改名／🗑 刪除」四按鈕；預覽以全螢幕遮罩內嵌 PDF 檢視器；勾選框依狀態啟用；播放清單依序播放遇到僅可預覽曲目時於播放頁開 PDF（「⏭ 下一首」接續）；播放清單頁按鈕依狀態顯示「▶ 播放」或「📄 看譜」；另修正 serve.py DELETE 未清除 meta 項目的 bug

2026/8/14 21:05
- 進入預覽畫面後，沒有辦法回到原畫面，只能按下瀏覽器的'重新載入'按鈕回首頁，請修正並考慮在播放清單中進入預覽畫面後，是否正常可進入下一首曲目播放
- 選曲參考曲目畫面，只有刪除曲目，那該如何添加曲目？在刪除按鈕後面，加上一個'添加'按鈕，在該曲目下方添加一新的空白曲目
- 在參數畫面裡添加'下載官方pdf'按鈕與功能
  - ✅ 已實作（2026/8/14）：
    - 預覽返回：播放頁 PDF 模式、遮罩 ✕ 關閉、播放清單依序接續、返回導覽（play→播放清單→選曲列表）皆正常；WebView 對未快取 PDF 初次渲染卡住為測試環境限制，一般瀏覽器（Chrome/Edge/Safari）無此問題
    - 添加曲目：每列「🗑 刪除」後新增「➕ 添加」，在該曲目下方插入空白自訂曲目（localStorage 持久化、以「✏ 改名」命名、可上傳檔案、可刪除/還原、可加入播放清單）
    - 下載官方 PDF：參數頁新增「⬇ 下載官方 PDF」，伺服器端點 POST /api/official-pdf 以本機快取 library/pdfs/<id>.pdf（缺檔時從官方網站下載）設為此曲 preview.pdf，立即變「可預覽」；自訂曲目自動停用；已下載過顯示「🔄 重新下載官方 PDF」
2026/8/16
- 主頁四張年度卡片之前，新增「📅 今天的主日/節日推薦」卡片：顯示今天日期（含星期）與今天的主日/節日（含禮儀年），按下直接跳到該主日/節日的選曲參考曲目
  - ✅ 已實作（2026/8/16）：
    - 新增禮儀曆純函式（js/utils.js）：復活節 computus、將臨期、聖誕期/四旬期/復活期各移動節日、常年期連續編號（主受洗節=常年期第1主日）、主顯節移至 1/2-1/8 主日（台灣慣例）、固定節日表（聖母蒙召升天節、聖伯鐸、中華主保、諸聖節…）、將臨期起算下一個禮儀年（甲/乙/丙循環）——30+ 組單元測試護住
    - 名稱正規化（normalizeSundayName）去年級前綴/全形中文數字/異名統一（復活主日→復活節主日、聖神降臨節主日→五旬節主日…），與爬取的三年資料配對（matchSundayName：完全相等→同序號→子字串）
    - 資料缺該主日時（如 2026/8/16=常年期第18主日，官網本就無 18/19 頁面）→ 向 ±4 週就近找最近有選曲的主日，卡片附說明、點擊跳該主日
    - 實測：今天卡片正確顯示（2026年8月16日（星期日）・甲年 → 常年期第18主日 → 就近 甲常年期第17主日）；8/15 聖母蒙召升天節、12/25 耶穌聖誕天明彌撒（跨乙年）、11/22 普世君王節（配對合併名稱）、2025 丙年聖伯鐸慶日異名、1/11 主受洗節全部正確直跳
- 今天卡片寬度獨佔整頁（grid-column: 1 / -1），並依禮儀年（甲/乙/丙）自動套用不同佈景主題：甲年綠、乙年紅、丙年藍（傳統禮儀配色）
  - ✅ 已實作（2026/8/16）：
    - 主頁：今天卡片與三張年度卡片加 data-cycle 屬性；今天卡片依當下禮儀年自動換色（目前 2026=甲年→綠）
    - 進入該年後佈景跟著走：主日列表卡片與標題、選曲列表左側年份色條（#view-sundays / #view-songs 設 data-cycle）
    - 配色：甲年 #4e8a3f、乙年 #b04a41、丙年 #3f6da3（左邊框強調＋漸層背景＋標題/說明文字同調）；「所有主日」維持中性
    - 實測：今天卡片佔滿網格整列（615px=網格全寬），年度卡片於下方 2×2 排列、三色正確套用、乙年主日列表紅色標題/卡片、甲年選曲列綠色色條；node 測試全過
- 播放頁（view-play）也套用禮儀年佈景：譜面背景、面板、標題、主要播放鈕依當下禮儀年自動換色
  - ✅ 已實作（2026/8/16）：
    - renderPlay 設定 #view-play 的 data-cycle，年份判斷三層優先：播放清單帶的年份（playMetaYear）→ 目前瀏覽的年份（state.year）→ 曲目所屬第一個年份（song.years[0]）
    - CSS：背景漸層、三個面板底色/邊框、#play-title 標題色、▶ 播放主要鈕、‹ 返回鈕全部隨甲綠/乙紅/丙藍換色
    - 實測：播放清單進丙年（奇異恩典）→ 藍色主題；三層優先權逐一驗證（乙年 meta 覆蓋→紅、瀏覽甲年→綠、所有主日＋曲目丙年→藍）；無 MusicXML 的曲目也正確套用主題；node 測試全過
- 「🎚 控制」浮動面板（popup／popup-mini）也納入禮儀年主題，與播放頁同步換色
  - ✅ 已實作（2026/8/16）：
    - renderPlay 計算 playCycle 後同步設定 #view-play、#popup、#popup-mini 的 data-cycle（popup 為全域元素，不在 #view-play 內）
    - CSS：popup 背景/邊框、標題列（#popup-head）、最小化圓鈕（#popup-mini）隨甲綠/乙紅/丙藍換色；滑桿沿用瀏覽器 accent 呈現同調
    - 實測：丙年播放頁開啟控制面板 → 標題列 #3f6da3 藍、背景同調、迷你鈕藍色；截圖確認；node 測試全過
- 禮儀年配色重構：抽成 CSS 自訂屬性集中管理（styles.css）
  - ✅ 已實作（2026/8/16）：
    - :root 定義主色 --cyc-a（甲綠 #4e8a3f）／--cyc-b（乙紅 #b04a41）／--cyc-c（丙藍 #3f6da3）
    - 各年完整色板收在 [data-cycle="甲/乙/丙年"] 區塊：--cyc-main／--cyc-title／--cyc-deep／--cyc-sub／--cyc-note／--cyc-grad1/2／--cyc-line／--cyc-soft／--cyc-softline／--cyc-tint1/2／--cyc-tintline／--cyc-row／--cyc-iconbg
    - 全部主題規則改為通用 [data-cycle] 選擇器引用 var(--cyc-*)（卡片、今天卡、主日列表、選曲色條、播放頁、控制面板），硬編碼顏色僅存在色板表中（21 處 var 引用）
    - 回歸實測：主頁三色、播放頁、彈窗 computed 顏色與重構前逐一相同；node／python 測試全過
- 主題偏好：使用者可選「自動跟隨禮儀年」或固定甲/乙/丙年配色，存 localStorage（massmusic.theme），切換時 data-cycle 掛到 <body> 根元素全站同步換色
  - ✅ 已實作（2026/8/16）：
    - applySiteTheme()：固定年→該年；自動→今天的禮儀年（todaySundayInfo）；結果掛 document.body.dataset.cycle
    - CSS 主題規則全部改為 body[data-cycle] 後代選擇器（今天卡、主日列表、選曲、播放頁、控制面板），移除先前逐元素 data-cycle 設定；主頁年度卡片例外保留各年自己的顏色（#home-cards .card[data-cycle]），「所有主日」維持中性
    - 主頁新增「🎨 主題配色」選擇器（🎯 自動跟隨今天／甲年／乙年／丙年 四個膠囊按鈕，作用中者填滿該年主色），點擊即全站換色＋toast＋寫入 localStorage
    - 實測：auto→body 甲年綠、固定乙年→全站紅（今天卡/主日列表/選曲列/播放頁/彈窗全部 #b04a41 系，即使瀏覽甲年資料）、甲年卡仍綠、重整後偏好保留、切回 auto 還原；node 測試全過
- README 新增「禮儀年配色架構（開發者）」章節：三層架構（:root 主色／[data-cycle] 色板／body 驅動）與調色方法、年度卡片例外、主題偏好說明
- 標題列顯示版本號：APP_VERSION 常數（js/app.js，單一來源）→ boot 時填入 #topbar-ver 徽章；README 新增「版本紀錄」章節（v1.0.0 為首個公開版本，條列主要功能）
- 一鍵啟動檔：Windows「啟動.cmd」＋macOS「啟動.command」（雙擊即找 Python、檢查 8000 埠、啟動伺服器並自動開瀏覽器；已驗證 macOS 分支正常）；README 快速開始改為一鍵啟動優先，並新增「各平台注意事項」表（Windows python/py 指令＋防火牆提示、macOS Gatekeeper 右鍵開啟、Linux 指令、OCR 僅 macOS、勿直接開 index.html）

## 中英雙語版（天主教用語）
- ✅ 已實作（2026/8/17）：除了歌詞與曲目資料（曲名等）外，所有選單文字都加上英文，成為中英文版；同時全面檢查中英文皆為天主教用詞（避免混用基督教／新教用語）
  - utils.js 新增：`bi(zh,en)`（中英並排 helper）、`sundayNameEn(name)`（167 個主日名稱→天主教英文，規律編號主日＋固定節日對照表，處理年級前綴／全形數字／合併名稱／尾括號）、`cycleEn()`（甲年→Year A 等）
  - index.html：頂欄標題、頁面提示、參數頁全部標籤與選項（音量/KEY/速度/重複次數/顯示面板/自動捲動/返回）、轉譜工具全部說明、播放頁按鈕與面板標籤、確認框、PDF 遮罩、控制面板、留言板（類別/暱稱/送出/內容）、版權與免責聲明（中英全文）
  - app.js：主頁卡片（今天/甲/乙/丙/所有）、統計行、主題選擇器、主日卡片（中文＋英文副行）、選曲列表按鈕與狀態徽章、播放清單、參數頁動態文字、播放頁 meta 行與按鈕、轉譜工具、所有 toast／確認框（約 50 處）
  - serve.py：所有會顯示在前端的 API 錯誤訊息雙語化（上傳格式驗證、OCR 檢查、留言驗證、官方 PDF 下載等）
  - styles.css：`.card-en`（卡片英文副行）、`.legal-en`、topbar 標題可換行、按鈕可換行
  - 天主教用語對照（刻意不用新教用語）：彌撒 Mass（非禮拜/崇拜）、主日 Sunday、禮儀年 Liturgical Year、常年期 Ordinary Time、將臨期 Advent、四旬期 Lent、聖神 Holy Spirit（非聖靈）、聖週 Holy Week、主受難日 Good Friday、復活前夕守夜禮 Easter Vigil、領主詠 Communion、進堂詠 Introit、聖母蒙召升天節 Assumption of the Blessed Virgin Mary 等
  - 用語掃描：UI 檔（index.html/js/app.js/js/utils.js/css/styles.css/serve.py）grep 新教用詞（禮拜/崇拜/聖靈/牧師/受難週/教會年/聖餐/洗禮/團契/敬拜…）零命中；英文側（worship/pastor/sunday service…）亦零命中
  - 測試：tests/logic.test.js 新增 bi／cycleEn／sundayNameEn 測試（含全形數字、合併名稱、尾括號、以及「資料內 167 個主日名稱全部要有英文對照」的完整性檢查），node＋python 全過
  - 實測：主頁（今天卡含英文主日名＋Year A、四張年度卡、統計、主題、留言板、雙語聲明）、乙年主日列表（Year B: Thirty-Second Sunday in Ordinary Time 等）、選曲列表（👁 預覽 Preview／🎚 參數 Params／🗑 刪除 Delete）、參數頁（Lead Instrument／Church Organ／Loop Forever）、播放頁（meta 行 KEY/Speed/Volume、控制面板 播放控制 Playback Controls、alphaTab 正常渲染 28 個簡譜數字）、留言板 API 回歸正常（類別 value 維持中文不變）
