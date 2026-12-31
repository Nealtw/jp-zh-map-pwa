# 日本旅遊雙語地圖 PWA (`jp-zh-map-pwa`)

輕量化的日本旅遊雙語地圖 PWA（Progressive Web App），無需任何付費地圖 API Key，手機開啟即可使用：

## 功能特色

- **即時中／日雙語切換**：點擊右上角 `中` / `日` 浮動切換鈕，不重載頁面即動態切換地圖圖層（`name:zh-Hant` / `name:zh` / `name`）與自訂景點標籤。
- **地點搜尋**：頂部搜尋列可同時搜尋「自訂景點」與免費 OpenStreetMap 地理資料（Photon / Nominatim），點選結果即可預覽並一鍵收藏。
- **自訂景點自由增減**：
  - 支援**長按地圖任一處**（電腦為右鍵）、搜尋結果一鍵收藏，或從景點清單「＋ 新增」。
  - 底部卡片可直接**編輯**與**刪除**，資料保存在瀏覽器 `localStorage`，並支援**匯出／匯入 `places.json`** 備份。
- **Google Maps 地點推入顯示**：
  - **Android PWA**：安裝到主畫面後，可直接在 Google Maps App 按「分享 → 日本雙語地圖」推過來顯示。
  - **iPhone (iOS)**：在 Google Maps 複製連結後點「🔗 匯入 Google Maps」貼上，或建立 iOS 捷徑開啟 `https://<你的網址>/?import=<連結>`。
  - 內建極輕量 Cloudflare Worker（`src/worker.js`），可自動展開 `https://maps.app.goo.gl/...` 短網址並解析名稱與經緯度。
- **手機端優化與 PWA**：採用 `100dvh` 滿版與安全區域設計，內建 GPS 定位按鈕（`GeolocateControl`），支援離線開啟介面。

## 專案結構

- `index.html` / `style.css` / `app.js`：純前端地圖與介面
- `src/worker.js`：Cloudflare Worker（提供 Static Assets 與 `/api/resolve-gmaps` 短網址解析）
- `data/places.json`：預設範例景點（名古屋／榮、高山）
- `manifest.json` / `sw.js` / `icons/`：PWA 清單（含 `share_target`）與離線快取
- `wrangler.toml` / `.assetsignore`：Cloudflare Workers 部署設定

## 本機預覽

```bash
python3 -m http.server 8080
```

> 本機純靜態伺服器下，完整 Google Maps 網址與經緯度座標可直接解析；`maps.app.goo.gl` 短網址展開功能會於部署至 Cloudflare Workers 後自動啟用。

## 部署至 Cloudflare Workers

在 Cloudflare Dashboard → **Workers & Pages** 連結此 GitHub Repository 即可自動讀取 `wrangler.toml` 部署，或於本機執行：

```bash
npx wrangler login
npx wrangler deploy
```
