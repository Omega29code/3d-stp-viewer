[README.md](https://github.com/user-attachments/files/36738010/README.md)
# 3D STEP CAD 檢視與分析工作台（CEI CED RF v0.8）

一套 **100% 本機離線執行**、採用 **免費且可商業使用開源套件** 建置的 **3D STEP CAD 檢視與分析桌面工作台**。介面參考 Creo Parametric 與 Glovius 風格（淺灰白工程 Ribbon 工具列 + 藍灰漸層 / 可自訂任意色 3D 視埠），並提供完整的全繁體中文操作體驗。

所有 `.stp` / `.step` 模型檔案均完全在本機處理，不離機、不上傳至任何外部伺服器。

---

## 核心功能

### 頂部 Ribbon 工具列（4 大分頁）
- **首頁**
  - **開啟檔案**：支援開啟任意本機 `.stp` / `.step` 檔案，或透過「本地模型」下拉選單快速載入程式同資料夾的模型（預設內建 `sample_assembly.stp`）。
  - **匯出**：
    - `匯出 PNG`：合成目前 3D 畫面、背景顏色（含自訂純色或預設漸層）與所有 2D 量測／標註標籤。
    - `匯出 BOM Excel`：產出含裝配階層、路徑、零件名稱、數量、體積（mm³）、表面積（mm²）、包圍盒尺寸（L×W×H mm）、RGB 色碼與可見狀態的格式化 `.xlsx`。
    - `匯出修改後 STP`：保留原始 B-Rep 幾何並套用各零件位移/旋轉與修改後色彩，可自選是否包含隱藏零件。
  - **視角預設**：`等角視圖`、`上視`、`前視`、`右視`、`垂直於選定面`（由後端 OCP 計算真實法向量）、`適應視窗`。
  - **顯示模式**：`著色含邊線`、`著色`、`線框`、`半透明`。
  - **背景色彩**：內建任意顏色選擇器、快速色票（純白／淺灰／深灰／純黑）與「預設漸層」還原按鈕，設定會自動記憶於本機。
  - **滑鼠操作模式**：`選取`、`旋轉`、`平移`、`縮放`。
- **剖面**
  - 啟用／關閉即時 GPU 動態剖切，支援 `XY`、`YZ`、`ZX` 及 `依選定面` 四種基準剖切面。
  - 即時位置滑桿（顯示 mm 數值）、`反轉方向`、Stencil 實心剖面填色與橘紅色（`#FF4500`）剖面輪廓高亮。
- **變換**
  - 啟用 3D `TransformControls` 座標軸（支援「移動」與「旋轉」模式切換），並以零件包圍盒中心作為旋轉軸心，與後端 OCP 變換一致。
  - 支援精確數值輸入（`ΔX, ΔY, ΔZ` mm 與 `Rx, Ry, Rz` °）及「重設此零件位置」／「重設全部位置」。
- **量測與工具**
  - **點對點距離**：於模型表面依序選取兩點，顯示精細端點、連線與 `總距離 mm (ΔX / ΔY / ΔZ)`。
  - **面到面最小距離**：保留 B-Rep Face ID 對應，由後端 OCP `BRepExtrema_DistShapeShape` 計算真實最小距離，並以琥珀黃／青藍雙色高亮被選取的幾何面。
  - **爆炸圖滑桿**：`0%–100%` 即時展開檢視裝配關係。
  - **3D 空間標註**：在模型表面任意點擊插入文字標籤，並集中管理於左側「3D 標註」清單。

### 導覽面板與視埠輔助
- **左側可收合組件結構樹（支援拖曳調整寬度）**：
  - 拖曳右緣把手可自由調整面板寬度（`180px`–`620px`）。
  - 提供即時零件搜尋框與「全部展開／全部收合／全部顯示」快捷按鈕。
  - 完整呈現 STEP XCAF 裝配體層級（Assembly → Sub-assembly → Part）與原始 RGB 色彩，支援三態顯示勾選框、雙向高亮、`Ctrl` 多選。
  - 支援樹狀節點與 3D 模型右鍵選單：`隱藏`、`顯示`、`隔離（僅顯示此件）`、`變更顏色`、`透明度`。
  - 底部可切換「零件樹」與「3D 標註」。
- **右側浮動屬性面板**：單選或多選零件時顯示，支援 Color Picker 改色、透明度滑桿（`0%–90%`）、重設原始顏色，以及體積、表面積、包圍盒尺寸統計。
- **左下角 XYZ 座標軸指示器**：與主相機即時連動，點擊軸向可快速切換標準視角。
- **底部狀態列**：顯示檔名、載入耗時（ms）、總三角面數、當前選取零件名稱與操作提示。

---

## 專案目錄結構

```text
3D Viewer/
├── backend/                  # FastAPI + OCP/CadQuery 後端引擎
│   ├── main.py               # REST API 與靜態 SPA 託管（支援 PyInstaller 打包路徑）
│   ├── models.py             # Pydantic v2 資料結構
│   ├── session_store.py      # 執行緒安全模型快取（保留 TopoDS_Shape 與 Faces）
│   ├── step_engine.py        # STEPCAFControl_Reader 解析層級、RGB、網格與 B-Rep 邊線
│   ├── geometry_ops.py       # 精確 B-Rep 面到面距離與法向量計算
│   └── exporters.py          # BOM Excel 與 Modified STP 匯出模組
├── frontend/                 # React 18 + TypeScript + Vite + Three.js 前端
│   ├── src/
│   │   ├── api/cadApi.ts     # 後端 API 呼叫與 pywebview 原生存檔對話框橋接
│   │   ├── components/       # RibbonToolbar, ModelTreePanel, PropertiesPanel 等
│   │   ├── three/            # CadViewportEngine, SectionManager, MeasureOverlay
│   │   ├── styles/app.css    # Creo/Glovius 風格樣式系統
│   │   ├── types/cad.ts      # 前後端共享型別定義
│   │   └── App.tsx
│   └── package.json
├── scripts/
│   └── generate_sample_stp.py # 自動生成三層級多色彩 sample_assembly.stp
├── tests/
│   └── test_backend_api.py   # 後端 pytest 自動化測試
├── launcher.py               # 原生桌面 GUI 入口（pywebview + Edge WebView2）
├── build_exe.spec            # PyInstaller 單檔 EXE 打包設定
├── start_viewer.bat          # Windows 一鍵啟動腳本（瀏覽器模式）
├── requirements.txt          # Python 相依套件清單
└── sample_assembly.stp       # 預設散熱模組範例裝配體（約 120×90×64.6 mm）
```

---

## 快速開始

### 方式 A：直接執行獨立桌面 GUI 程式（免安裝環境）
雙擊 `dist\3D_STP_Viewer_CEI_CED_RF_v0.8.exe`（可至 GitHub Releases 下載或自行依下方步驟打包）：
- 開啟原生 Windows 桌面視窗（無瀏覽器、無黑底命令列視窗），標題列顯示 `CEI CED RF v0.8 — 3D STEP CAD 檢視與分析工作台`。
- 關閉視窗時自動停止背景分析核心。
- 匯出 PNG／BOM Excel／STP 時會彈出 Windows 原生「另存新檔」對話框。
- 將其他 `.stp` / `.step` 檔案放在 `.exe` 同資料夾，即可由「本地模型」下拉選單直接開啟。

### 方式 B：一鍵啟動腳本（瀏覽器模式）
雙擊根目錄的 `start_viewer.bat`，腳本會自動：
1. 檢查並建立 `.venv` 虛擬環境、安裝 `requirements.txt`。
2. 若缺少 `sample_assembly.stp`，自動執行 `scripts\generate_sample_stp.py` 生成。
3. 啟動本機 FastAPI 伺服器並於瀏覽器開啟 `http://127.0.0.1:8000`。

### 方式 C：開發模式啟動
需求：**Windows 10/11**、**Python 3.11+**、**Node.js 18+**。

```powershell
# 1. 建立並啟用 Python 虛擬環境
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt

# 2. 若需要範例模型
.\.venv\Scripts\python.exe scripts\generate_sample_stp.py

# 3. 安裝並編譯前端（Windows PowerShell 請使用 npm.cmd）
cd frontend
npm.cmd install
npm.cmd run build
cd ..

# 4. 啟動後端（託管 frontend/dist）
.\.venv\Scripts\uvicorn.exe backend.main:app --host 127.0.0.1 --port 8000
```

若需要前端熱重載開發，可另開一個視窗執行 `cd frontend; npm.cmd run dev`（`vite.config.ts` 已設定 `/api` 代理至 `http://127.0.0.1:8000`）。

---

## 打包獨立桌面 GUI `.exe`

```powershell
# 1. 編譯最新前端靜態檔
cd frontend
npm.cmd run build
cd ..

# 2. 安裝 PyInstaller 與 pywebview（若尚未安裝）
.\.venv\Scripts\pip.exe install pyinstaller pywebview

# 3. 打包為單一無命令列視窗執行檔（輸出至 dist\3D_STP_Viewer_CEI_CED_RF_v0.8.exe）
.\.venv\Scripts\pyinstaller.exe --noconfirm --clean build_exe.spec
```

> `build_exe.spec` 會自動追蹤 `OCP.cp311-win_amd64.pyd` 的遞移 DLL 閉包，並排除未使用的 `vtk`、`casadi`、`scipy`、`pandas` 等大型套件，成品大小約 **101 MB**。

---

## 自動化測試

```powershell
.\.venv\Scripts\pytest.exe tests/test_backend_api.py -v
```

涵蓋健康檢查與本地清單、路徑遍歷防護、STEP 階層/RGB/邊線/體積/表面積解析、上傳 `.stp`、面到面最小距離、面法向量、BOM Excel 匯出驗證與 Modified STP 匯出回讀驗證。

---

## 技術棧與開源授權

| 套件 | 用途 | 授權條款 |
| :--- | :--- | :--- |
| FastAPI | 後端 REST API 與靜態資源服務 | MIT |
| Uvicorn | 本機 ASGI 伺服器 | BSD-3-Clause |
| OCP / OpenCascade | STEP XCAF 解析與 B-Rep 幾何核心 | Apache-2.0 / LGPL-2.1 |
| CadQuery | 範例裝配體參數化建模 | Apache-2.0 |
| openpyxl | BOM Excel（`.xlsx`）產生 | MIT |
| NumPy | 二進位幾何陣列處理 | BSD-3-Clause |
| pywebview | 原生 Windows 桌面視窗（Edge WebView2） | BSD-3-Clause |
| React / TypeScript / Vite | 前端框架與建置工具 | MIT / Apache-2.0 |
| Three.js | 硬體加速 WebGL 3D 渲染引擎 | MIT |
| Lucide React | 工程介面圖示 | ISC |
