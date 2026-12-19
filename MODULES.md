# TW-SunSurveyor 維護與驗證

2026-12-18 · M0–M2 基準 fd009b19f3015d1ef249395c85a62be8943f309a，備份分支 backup/pre-modules-20261218-v1。

## M3 地圖模組

2026-12-18 · 基準 a494760e4b855c73fa6bd5c2fc78501905cebaa7，備份 backup/pre-m3-map-20261218-v1。回復 M2 時保留 js/state.js、js/api 和 js/ui，從該分支還原 index.html、tests/regression.cjs 及本說明。

| 檔案 | 職責 |
| --- | --- |
| js/map/core.js | Leaflet 底圖、移動縮放事件、目標、工具列與模式切換 |
| js/map/astronomy.js | 太陽、月亮、銀心及地平線交會時間 |
| js/map/light.js | 視角、目標、地圖天體方位線、圖例和天體軌跡快取 |
| js/map/clouds.js | 單點預報、預報格點及其他氣象畫布、火燒雲光路取樣 |
| js/map/wind.js | 機位風向與動畫、區域預報共用取樣、請求與繪製排程 |

區域預報共用一份資料，wind.js 管理快取和排程，clouds.js 只在有座標且時段吻合時畫雲點。單點預報獨立查詢，不用鄰近時段或區域插值補缺。清空風場也會清空氣象畫布。上述檔案仍與入口共用傳統 script 作用域。

## 載入及相依關係

網站入口仍為 index.html。完整部署時一起上傳 js 目錄。以文件中 script 順序同步載入，共用現有傳統 script 作用域，以維持 HTML 事件與舊版入口。更新檔案時一併更新對應的版本參數。若要回到 M0 前的單檔版，使用 backup/pre-modules-20261218-v1 的 index.html。

| 檔案 | 職責 |
| --- | --- |
| js/state.js | planner 管理目前機位與台灣日期、分鐘。主畫面與地圖共用日期滑桿，compareDate 是獨立篩選條件。換位走 setLocation，收藏搜尋先用 saveDraft。 |
| js/api/cache.js | 快取、同座標請求、重試期限，忽略舊的兩位小數位置快取。 |
| js/api/cwa.js | 行政區定位、測站、週預報、12 小時區間與缺值。 |
| js/api/openmeteo.js | ECMWF、MET Norway 備援、逐時與比較資料。 |
| js/ui/cwa.js | 鄰站和鄉鎮卡、CWA 設定與重繪。 |
| js/ui/weather.js | 目前機位與光路的預報更新、請求版本判斷。 |
| index.html | 啟動、版面、98 筆機位與收藏、追景比較、搜尋、羅盤、衛星圖、TDX、CCTV。 |

## 測試

在隔離的專案副本根目錄，以 Node.js 和已安裝 Microsoft Edge 的環境執行。

```
npm install --no-save --ignore-scripts playwright-core@1.66.1 leaflet@1.9.4 taiwan-atlas@2021.9.20
node tests/regression.cjs
```

最終拆分版五輪均 PASS。每輪新建隔離瀏覽器，攔截所有請求，使用測試資料，不需授權碼。六地為瑞芳、北投、仁愛、阿里山、玉里及東河。今天、明天、第 3、7 天，晨昏各一次。390×844、844×390、1440×900。檢查比較卡、測站、水平溢出、機位切換、日出日落線與雲點資料、跨年、暫存收藏、缺值、無金鑰、授權失敗、限流、逾時、無效 JSON、網路失敗。此測試不代表手機實機、預報準確度或正式 API 連線驗證。

M3 最終版再跑五輪，每輪三種尺寸都測試第 8、14、20 級縮放的東向投影長度、低雲圖例、超出預報時段清除畫布、單點查詢及換時關閉、動態風場啟停。縮放檢查容許 3 個像素的投影差。測試資料由腳本攔截，地圖底圖不依賴外網。

正式站額外查驗發現預報卡座標被工具列遮擋。修正版查詢期間暫時收合地圖控制項，關閉後復原，另以五輪三尺寸檢查平移結束後的卡片標題點擊位置及控制項還原。備份 backup/m3-popup-20261218-v2。
