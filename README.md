# 主日彌撒歌曲播放程式

天主教會堂區使用的「主日彌撒歌曲播放程式」：依甲／乙／丙年瀏覽主日選曲，
為每首曲目上傳 PDF 樂譜與 MusicXML，以五線譜＋簡譜＋歌詞三面板同步播放。

- **零依賴**：純靜態前端 + Python 標準庫伺服器，無需安裝任何套件、無建置步驟
- 曲目資料來源：台灣主教團禮儀及聖樂委員會聖樂組 主日彌撒選曲參考曲目
  （甲 65 主日／乙 65／丙 68，去重後 **519 首**唯一曲目）

## 快速開始

**一鍵啟動（推薦，不用打指令）：**

- **Windows**：雙擊 `啟動.cmd`
- **macOS**：雙擊 `啟動.command`（首次若被 Gatekeeper 阻擋，按右鍵 →「打開」）

啟動後會自動開伺服器並在瀏覽器開啟 http://127.0.0.1:8000/；關閉啟動視窗即停止。

**手動啟動：**

```bash
python3 serve.py 8000     # Windows 請用：python serve.py 8000
```

（建議用一般瀏覽器；內嵌 WebView 對未快取的大型 PDF 初次渲染可能較慢。）

### 各平台注意事項

| 平台 | 啟動指令 | 備註 |
| --- | --- | --- |
| Windows | `python serve.py 8000`（或 `py -3 serve.py 8000`） | 首次啟動會跳出 Windows 防火牆「允許 Python 存取」提示，請選「允許」；需先安裝 Python 3 並勾選 **Add Python to PATH** |
| macOS | `python3 serve.py 8000` | 需 Python 3（`xcode-select --install` 或官網安裝）；`啟動.command` 首次開啟用右鍵 →「打開」 |
| Linux | `python3 serve.py 8000` | 需 Python 3；某些發行版指令為 `python` |

- **OCR 預填簡譜僅支援 macOS**（使用 Apple Vision 框架＋sips）；其他平台按「📷 OCR 預填簡譜」會顯示中文錯誤提示，其餘功能不受影響。
- **不要直接雙擊 `index.html`**（file:// 開啟）——瀏覽器安全限制會擋掉資料載入，必須先啟動伺服器（一鍵啟動檔已處理）。

## 主要功能

> 介面為**中英雙語**（除了歌詞與曲目資料），且全站用語皆為**天主教用詞**（彌撒 Mass、主日 Sunday、禮儀年 Liturgical Year、常年期 Ordinary Time、聖神 Holy Spirit 等，不使用新教用語）。

| 畫面 | 功能 |
| --- | --- |
| 主頁 | 甲／乙／丙年＋全部曲目四大入口（含英文 Year A/B/C）、今天的主日/節日推薦、音樂庫統計、版權／免責聲明、留言板（🛠 操作問題／💡 功能建議／⚖ 侵權處理） |
| 主日／節日選卡 | 搜尋主日名稱，進入選曲 |
| 選曲參考曲目（條列式） | 勾選框＋曲名＋狀態徽章＋👁 預覽／🎚 參數／✏ 改名／🗑 刪除／➕ 添加 |
| 播放清單 | 跨主日勾選曲目，依序自動播放；僅可預覽的曲目自動切換為「看譜演唱」模式 |
| 參數設置 | 上傳／刪除 PDF 與 MusicXML、下載官方 PDF、樂器音色、音量、KEY、速度、重複、顯示面板 |
| 轉譜工具 | 簡譜文字 → MusicXML（即時預覽＋儲存）；或五線譜 OMR 外部匯入流程 |
| 播放頁 | alphaTab 播放＋五線譜／簡譜／歌詞三面板、播放高亮、自動捲動、浮動控制面板 |

- 曲名修改、刪除／還原曲目、自訂空白曲目以 `localStorage` 按主日持久化
- 播放清單（`massmusic.playlist`）、每曲參數也各自以 localStorage 持久化（重新整理不遺失）

## 鍵盤快捷鍵（Keyboard Shortcuts）

| 按鍵 | 功能 |
| --- | --- |
| `空白鍵` Space | 播放頁播放／暫停（等同 ▶ 播放按鈕）。游標在輸入框／按鈕上時**不**攔截，避免打字與無障礙鍵盤操作被佔用 |
| `Esc` | 從最上層依序關閉：確認對話框 → PDF 樂譜遮罩 → 🎚 浮動控制面板（收合回小按鈕） |

## 上傳 API（serve.py）

```
GET    /api/uploads?songId=<id>&kind=pdf|musicxml   （列表狀態）
POST   /api/upload?songId=<id>&kind=pdf|musicxml&name=<原檔名>  （body=檔案，上限 50MB）
DELETE /api/upload?songId=<id>&kind=pdf|musicxml    （刪除檔案）
POST   /api/official-pdf?songId=<id>                （官方 PDF 設為此曲樂譜）
POST   /api/jianpu-convert                          （簡譜文字 → MusicXML，body={"text": ...}）
POST   /api/ocr-prefill?songId=<id>                 （macOS：樂譜 PDF 第一頁 Vision OCR → tokens）
GET    /api/messages                                （留言列表，新的在前）
POST   /api/messages                                （新增留言，body={"category":...,"name":...,"content":...}）
DELETE /api/messages?id=<id>                        （刪除留言）
GET    /uploads/<id>/preview.pdf | play.musicxml    （讀取檔案）
```

上傳有格式驗證（PDF 需以 `%PDF` 開頭、MusicXML 需以 `<` 開頭）。
檔案存放於 `library/uploads/<songId>/`（`preview.pdf`、`play.musicxml`、`meta.json`）。
留言存於 `data/messages.json`（類別：操作問題／功能建議／侵權處理，內容上限 2000 字）。

## 工具管線（tools/）

| 工具 | 用途 |
| --- | --- |
| `parse_library.py` | 爬取官網三年度選曲表格 → `data/library.json`（連結文字過弱時自動取連結前文字為曲名） |
| `download_pdfs.py` | 下載全部曲目 PDF 到 `library/pdfs/<id>.pdf` 快取 |
| `convert_to_musicxml.py` | 重建 `library/index.json`（曲名覆寫表 `TITLE_OVERRIDES`＋MusicXML 連結） |
| `jianpu_to_musicxml.py` | **簡譜文字 → MusicXML** 轉檔引擎（CLI 或 Web 介面皆可用） |
| `render_pdf.py` | macOS 限定的 PDF→PNG 渲染（供 `/api/ocr-prefill` 把樂譜第一頁轉圖） |
| `ocr.swift` | macOS Vision OCR（轉譜工具「📷 OCR 預填簡譜」的辨識引擎） |
| `pdf_utils.py` | PDF 下載共用函式（serve.py 與 download_pdfs.py 共用，含 %PDF 驗證） |
| `daemonize.py` | 開發用：double-fork 脫離行程群組啟動伺服器（`[port] [logfile]` 可傳參，預設 8123） |

### 簡譜記譜格式（轉譜工具）

```
# 曲名
K:C         調號（C G D A E B F# F Bb Eb Ab Db Gb，預設 C）
M:4/4       拍號（預設 4/4）
T:84        速度 BPM（預設 90）
| 5 6 7 1' | 2' - 0 |     小節以 | 分隔
```

- 時值：`5`(1拍) `5-`(2拍) `5--`(3拍) `5---`(4拍) `5.`(附點) `5_`(八分) `5__`(十六分)；
  獨立延音線 `5 - - 6`（單獨 `-` 為前音延長 1 拍，與 `5--` 等價，台灣教會簡譜常見寫法）
- 八度：`1'`(高) `6,`(低，可疊加)；休止符 `0`；連音 `5~`；歌詞 `5{詞}`；多段歌詞 `5{詞1/詞2}`
- 裝飾音：`^5`(倚音，不佔拍) `5t`(顫音) `5>`(重音)
- 反覆：小節開頭 `|:`／`||:`（反覆起點）、結尾 `:|`／`:||`（反覆終點）

## 目錄結構

```
啟動.cmd / 啟動.command    # 一鍵啟動（Windows / macOS，雙擊即開伺服器＋瀏覽器）
serve.py                 # 靜態伺服器＋API（唯一入口）
index.html               # 六個畫面＋遮罩＋浮動控制面板
js/app.js                # 全部前端邏輯（狀態、導覽、播放、轉譜 UI）
js/utils.js              # 純函式（esc／fifthsToPc／degreeOf／OCR 預填分組，瀏覽器＋測試共用）
tests/logic.test.js      # 前端純函式單元測試（node tests/logic.test.js）
css/styles.css
data/library.json        # 爬取的主日／曲目資料（來源資料，勿手動改）
library/index.json       # 曲目索引（convert_to_musicxml.py 重建，含曲名覆寫）
library/pdfs/            # 官方 PDF 快取（可重新下載）
library/uploads/         # 使用者上傳（preview.pdf / play.musicxml / meta.json）
library/musicxml/        # seed／外部 OMR 匯入的 MusicXML（僅本機，不進版控）
vendor/alphaTab.min.js   # alphaTab 播放引擎（v1.8.4）
vendor/sonivox.sf2       # 播放音源
```

## 常見任務

- **某首曲要能播放**：到該曲「🎚 參數」上傳 MusicXML，或用「🎼 轉譜工具」
  輸入簡譜即時轉換並儲存。
- **曲目沒有 PDF 想先看譜**：「🎚 參數」→「⬇ 下載官方 PDF」（自訂曲目無此選項）。
- **修正顯示的曲名**：列表「✏ 改名」；若原始資料殘缺（如僅頁碼），可在
  `convert_to_musicxml.py` 的 `TITLE_OVERRIDES` 加入修正後重建索引。
- **播放清單遇到沒 MusicXML 的曲目**：會自動改為開啟樂譜 PDF 看譜演唱，
  看完按「⏭ 下一首」接續。
- **想快速轉譜**：轉譜工具「📷 OCR 預填簡譜」（macOS）會辨識樂譜 PDF 第一頁，
  依輸入框的 `M:` 拍號自動把數字分好小節（`| 5 6 7 1 | …`，並偵測第一小節弱起），
  你只需修正時值與高低音點。

## 禮儀年配色架構（開發者）

全站主題（甲年綠／乙年紅／丙年藍）由 CSS 自訂屬性集中管理，分三層：

1. **`:root` 主色**（`css/styles.css` 開頭）：`--cyc-a`（甲綠 `#4e8a3f`）、
   `--cyc-b`（乙紅 `#b04a41`）、`--cyc-c`（丙藍 `#3f6da3`）。
2. **`[data-cycle="甲年"]` 等三個色板區塊**：每個禮儀年定義 15 個角色變數
   （`--cyc-main` 主色、`--cyc-title` 標題、`--cyc-deep` 最深文字、`--cyc-sub`／`--cyc-note`
   次級文字、`--cyc-grad1/2` 漸層、`--cyc-line` 卡片邊框、`--cyc-soft`／`--cyc-softline`
   面板與彈窗底色／邊框、`--cyc-tint1/2`＋`--cyc-tintline` 主日列表淺色、`--cyc-row` 選曲色條、
   `--cyc-iconbg` 返回鈕底色）。
3. **`<body data-cycle>` 驅動**：`js/app.js` 的 `applySiteTheme()` 依偏好
   （自動 → 今天禮儀年；固定 → 該年）把 `data-cycle` 掛到 `<body>`，
   所有主題規則用 `body[data-cycle]` 後代選擇器引用角色變數，一個屬性全站生效。

**如何調色**：主色改 `:root` 的 `--cyc-a/b/c` 即可；若要調整某年的深淺色
（標題、漸層、邊框等），改該年 `[data-cycle]` 色板區塊對應的角色變數，全站同步。

**例外**：主頁三張年度卡片用 `#home-cards .card[data-cycle]` 顯示各年自己的顏色
（資訊性，不隨全站主題）；「所有主日」卡片無 `data-cycle`，維持中性色。

**主題偏好**：使用者可在主頁「🎨 主題配色」切換「🎯 自動跟隨今天／甲年／乙年／丙年」，
偏好存 `localStorage` 的 `massmusic.theme`（`auto` 或年份）。

## 測試

前端純函式（HTML 跳脫、調號→主音、簡譜音級與升降記號）零依賴單元測試：

```bash
node tests/logic.test.js
```

（`js/utils.js` 以 UMD 同時供瀏覽器 `window.MusicUtils` 與 Node 測試使用。）

簡譜轉檔引擎的格式擴充（反覆記號／倚音／顫音／重音／多段歌詞）測試：

```bash
python3 tests/test_jianpu.py
```

## 授權

本專案以 **MIT License** 授權（見 [LICENSE](LICENSE) 檔），可自由使用、修改與散布。
曲目資料與樂譜 PDF 之著作權屬原作者／台灣主教團禮儀及聖樂委員會聖樂組，僅供教會禮儀與個人學習用途，請勿用於商業販售或公開散布。alphaTab（MPL 2.0）與 sonivox.sf2 音源屬各自作者。

## 版本紀錄

### v1.0.3（2026-09-06）

2026/9/5 全專案複審後的修正與改進（複審細節見 `plan.md`「六、專案複審建議」）：

- **播放清單持久化**：跨重整保留勾選（`localStorage` key `massmusic.playlist`，勾選／移除／清空即時寫回）。
- **伺服器（serve.py）**：停用目錄列表（目錄請求回 404）、留言 `messages.json` 原子寫入＋並發鎖、OCR 暫存 PNG 改唯一暫檔避免碰撞、官方 PDF 以 id→url 對照表 O(1) 查詢並改串流傳送。
- **播放與轉譜**：修復 `applyInstrument` 音色套用（alphaTab 的 channel 為數字時不再誤設 `.program`，轉譜 MusicXML 也能選樂器）；播放頁新增鍵盤快捷鍵（空白鍵播放／暫停、Esc 依序關閉確認框→PDF 遮罩→浮動面板）。
- **前端清理**：移除 `window.__Player` 除錯掛鉤與未用變數；CSS／JS cache-busting 改由 `window.APP_VERSION` 自動帶入（改版只改 index.html 一行）；加入 inline data-URI favicon，消除 `/favicon.ico` 404 噪音。
- **工具與測試**：修正 `parse_library.py` 重新爬取寫空 HTML 的 bug、`daemonize.py` 背景日誌未寫入問題；新增 `tests/test_serve.py`（7 組端點測試：格式驗證、留言 CRUD 與並發、路徑穿越防護、目錄列表停用、OCR 暫檔唯一性）。

### v1.0.2（2026-08-17）

- 介面全面中英雙語化：除了歌詞與曲目資料外，所有選單文字（主頁、主日列表、選曲、參數、播放、轉譜、留言板、聲明、控制面板）都加上英文。
- 主日／節日名稱附天主教英文對照（167 個名稱全數涵蓋，含規律編號主日與固定節日）。
- 全站用語以天主教為準（彌撒 Mass、常年期 Ordinary Time、聖神 Holy Spirit 等），掃描確認無新教用詞。

### v1.0.1（2026-08-16）

- 新增一鍵啟動：Windows「`啟動.cmd`」／macOS「`啟動.command`」雙擊即啟動伺服器並自動開瀏覽器（自動找 Python、檢查 8000 埠）。
- README「快速開始」改為一鍵啟動優先，新增「各平台注意事項」（Windows 防火牆提示與 `python`/`py` 指令、macOS Gatekeeper 右鍵開啟、Linux 指令、OCR 僅支援 macOS、勿直接開 `index.html`）。
- 標題列版本徽章更新為 v1.0.1。

### v1.0.0（2026-08-16）
首個公開版本（GitHub: micfusyo/sunday-mass-music）。

- 音樂庫：519 首主日彌撒選曲（甲／乙／丙三年＋所有主日），官方 PDF 連結健康檢查全數通過。
- 播放：alphaTab 五線譜／簡譜／歌詞三面板、KEY／速度／音量調整、浮動控制面板、播放清單依序播放。
- 轉譜工具：簡譜輸入即時轉 MusicXML（反覆記號、裝飾音、多段歌詞、獨立延音線），macOS OCR 預填簡譜並自動分小節。
- 禮儀曆：「今天的主日/節日推薦」卡片自動推算並直跳選曲；主頁與播放頁依禮儀年自動配色（甲綠／乙紅／丙藍），可固定某一年。
- 資料管理：曲目改名／刪除／還原／自訂曲目、每曲播放參數、下載官方 PDF、本機資料一鍵清除。
- 社群：留言板（操作問題／功能建議／侵權處理）、版權與免責聲明。
- 工程：19 個 API 端點、純函式單元測試（node + python）、死連結自動檢查工具、完整 README。

開發歷程（1.0 之前的功能演進）記錄於 `plan.md`。
