# 零件庫總管 — 第一版規格

把 MATRIX Store 從「型錄 + 後台編輯」擴充成零件資料的總管：後台看得出每筆零件缺什麼，
缺的內容有地方補、有流程審。此文件記錄 2026-12-01 討論後的決定與當時的資料狀況。

## 決定

| 項目 | 決定 |
|---|---|
| MOQ | **只提示、不強制。** +/− 每次 ±1、可輸入任意數量。數量低於 MOQ 時在商品卡、詳細頁、購物車顯示警示；匯出視窗選 Order Form 時列出未達 MOQ 的品項（不擋匯出）；BOM 匯出不提醒 |
| 缺 CAD | 三態：有 / 缺 / 不需要。零件可指定一或多個實際檔名；BUNDLE 與 CABLE 預設「不需要」 |
| 完整度檢查 | 後台標示並可篩選：缺 CAD、缺圖、缺描述、缺規格、價格 0。統計預設不含 EOL |
| 補資料 | Claude 草擬英文內容寫進 `draft`，站長在後台審；核准後才出現在前台。只草擬現役（非 EOL）零件 |
| Studio 2.0 | 不新增商品，只留對照表（見下） |

**不在這一版：** 新增 Studio 零件為商品、Studio 徽章/下載、批次匯入匯出、庫存、內部欄位（成本/供應商）、EOL 零件的草稿、後台上傳 STEP 檔。

## `products.json` 新增欄位（皆為選填）

| 欄位 | 型別 | 意義 |
|---|---|---|
| `cad` | `string[]` | `cad/` 內的實際檔名。有此欄位就取代預設的 `cad/<code>.step` / `.STEP` 查找；前台會把清單內每個檔都下載 |
| `cadNA` | `true` | 這個零件不需要 CAD。前台不顯示下載按鈕，後台不計入缺漏 |
| `draft` | `{ description?, specs? }` | 待審內容。**前台不讀這個欄位**；後台 Approve 時併入 `description` / `specs`（`specs` 逐鍵覆蓋）並刪除 `draft` |

注意：`products.json` 本身是公開檔案，`draft` 只是不會被前台頁面渲染，並非保密。

CAD 判定順序（前台 `attachStepDownload` 與後台 `cadStatus` 一致）：

1. `cadNA` → 不需要
2. 有 `cad` → 清單內每個檔都存在才算「有」
3. 否則找 `cad/<code>.step`，再找 `cad/<code>.STEP`

檔名比對區分大小寫（GitHub Pages 區分大小寫）。

## 目前資料狀況（寫入初始資料後）

313 筆零件，其中現役 243、EOL 70。

| | 全部 | 現役 |
|---|---|---|
| 有 CAD | 154 | — |
| 缺 CAD | 141 | 93 |
| 不需要 CAD | 18 | — |
| 有草稿待審 | 197 | 197 |

### 已寫入的 CAD 對應（13 筆）

| 料號 | `cad` |
|---|---|
| 07-0005 / 07-0006 / 07-0007 | `07-0005 .step` / `07-0006 .step` / `07-0007 .step`（檔名在副檔名前多一個空白） |
| 07-0008 | `07-0008 L.STEP`、`07-0008 R.STEP` |
| 11-6050-XXP / 11-6070-XXP / 11-6120-XXP | `11-6050_New.STEP` / `11-6070_New.STEP` / `11-6120_New.STEP` |
| 13-0001 | `13-0001(96mm Wheel).step` |
| 13-0009 | `13-0009(Wide Wheel).step`、`13-0009(no screw).step` |
| 13-0015 | `13-0015-L.STEP`、`13-0015-R.STEP` |
| 18650-HD | `HD-18650.STEP` |
| MGN09H / MGN15H | `MGN9.STEP` / `MGN15.STEP`（依尺寸推定，請確認） |

### 尚未指定給任何零件的 CAD 檔（21 個，請在後台指定）

`03-0004.step`、`03-0005.step`、`03-0031.step`、`03-0032.step`、`03-0033.step`、
`06-0302.step`、`06-0304.step`、`06-0309.step`、
`08-0002.step`、`08-0003.step`、`08-0005.step`、`08-0010.step`、`08-0019(screw).step`、
`10-0036.step`、`10-0068.step`、`10-0152.step`、
`25-1X480-1.STEP`、`25-1X480-2.STEP`、`DC-Motor-Encorder-logo.STEP`、`MGN12.STEP`、`New 07-0010-3DP.STEP`

可能的線索（未經確認，所以沒有自動寫入）：`03-0031/32/33` 可能對應缺 CAD 的 `03-0301/0302/0303`；
`03-0004/0005` 可能對應 `03-0002/0003`；`10-0036/68/152` 是 Studio 零件包裡有、目錄沒有的 D Shaft。

### 沒有草擬描述的現役零件（7 筆）

資料不足以寫出有內容的描述，沒有硬寫：
`WSC-2026`、`KNR-RS021910`、`KNR-MBS0214`、`15-0001`、`50-0004`、`14-0017`、`MTL-K1`

### 現役但價格為 0（4 筆）

`14-0017`、`14-0006`、`14-0007`、`MTL-K1` — 訂購單 PDF（202605 版）裡查不到這四個料號，價格需由站長提供。

### 草擬時注意到的既有資料疑點（未修改）

| 料號 | 疑點 |
|---|---|
| MJ5 | 規格 `Recommended Mode` 寫的是「The MJ2 supports…」（疑似從 MJ2 複製） |
| 08-0030 | 品名是 30mm，規格 `Length` 是 35mm |
| 13-0104 | 104 齒的 `Diameter` 是 57.5mm，與 56 齒的 13-0056 相同 |
| SCREWM4X10 | 料號是 M4X10，品名卻是「Screw M2.3X10 … for Matrix Controller」 |
| 11-3223 | 品名「Screw M3*2.3」；Studio 裡對應的 TT 馬達螺絲是「M3 Screw - 23mm」 |
| MRC-MG996R(-BK) | `Stall Current` (160–170 mA) 比 `No-Load Current` (1100–1300 mA) 小，疑似兩欄對調；`Operating Angle` 為 360° |
| MRC-TB2-180-2P | `No-Load Current` 寫成「≦150aM」 |

草稿中刻意避開了以上有疑點的數字。

## Studio 2.0 零件對照

來源：<https://github.com/Matrix-Robotics/MATRIX-Studio2.0-parts>（BrickLink Studio 2.0 的 MATRIX 自訂零件包）。
檔名規則 `MX<料號>.dat`，共 164 個零件，其中 140 個去掉 `MX` 後與目錄料號完全相同。其餘 24 個檔：

### 目錄裡沒有的零件（9 個零件、10 個檔）— 候選新商品

| Studio 檔 | Studio 內的名稱 | 備註 |
|---|---|---|
| MX10-0036 | 4mm D Shaft - 36mm | `cad/10-0036.step` 已存在 |
| MX10-0068 | 4mm D Shaft - 68mm | `cad/10-0068.step` 已存在 |
| MX10-0152 | 4mm D Shaft - 152mm | `cad/10-0152.step` 已存在 |
| MX11-3123 | M3 Screw - 23mm (TT Motor) | 可能就是目錄的 `11-3223`（料號差一碼），新增前請先確認 |
| MX11-4531 | M3 Hex Nut | 可能就是目錄的 `11-3501`，新增前請先確認 |
| MXGBP302 | KNR 15V High Speed Motor | |
| MXGBP303 | KNR 15V High Torque Motor | |
| MXMRC-MG18-150 | MATRIX RC Servo with metal gear box | |
| MXSI-TIRE_BK_Rim + MXSI-TIRE_BK_Tyre | MATRIX Silicone Wheel（輪框 + 輪胎） | 合為一個商品 `SI-TIRE_BK` |

### 既有料號的變體（14 個檔）

| Studio 檔 | 對應的目錄料號 |
|---|---|
| MX07-0008-L、MX07-0008-R | 07-0008（左右一組） |
| MX11-6050-New、MX11-6070-New、MX11-6120-New | 11-6050-XXP、11-6070-XXP、11-6120-XXP |
| MXHD-18650、MXBatteryBox18650x2 | 18650-HD |
| MXMA000、MXt_MA000_FCC（FCC 標籤子零件） | MA-000 V1 |
| MXMiniV2-4 | MR-000 V2-4 |
| MXTT-TIRE_B-Rim、MXTT-TIRE_B-Tyre | TT-TIRE_B |
| MXMRC-TB2-180 | MRC-TB2-180-2P（2-Pack 的單顆） |
| MXMS-018V2 | MS-018V2-JST / MS-018V2-RJ12（裸板） |
