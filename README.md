# 日本旅遊雙語地圖 PWA (`jp-zh-map-pwa`)

輕量化的純前端日本旅遊雙語地圖 PWA（Progressive Web App），無需任何 API Key，開啟手機瀏覽器即可即時切換「繁體中文」與「日文原名」地標。

## 功能特色

- **零依賴純靜態架構**：HTML + CSS + Vanilla JS，搭配 [MapLibre GL JS](https://maplibre.org/) 與免費公開的 [OpenFreeMap](https://openfreemap.org/) 向量圖磚。
- **即時中／日雙語切換**：點擊右上角 `中` / `日` 浮動切換鈕，不重載頁面即動態更新地圖圖層的 `text-field`：
  - 中文模式：`['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh'], ['get', 'name']]`
  - 日文模式：`['get', 'name']`
- **自訂景點與一鍵導航**：讀取 `data/places.json`，顯示自訂 Marker 與底部卡片，並提供跨平台 Google Maps 導航按鈕。
- **手機端優化與 PWA**：採用 `100dvh` 滿版與安全區域（safe-area）設計，內建 GPS 定位按鈕（`GeolocateControl`），支援離線開啟介面（`manifest.json` + `sw.js`）。

## 更新自訂景點

直接編輯 `data/places.json`，依照以下格式新增或修改景點即可：

```json
[
  {
    "id": "sakae-oasis21",
    "name_zh": "綠洲 21（名古屋榮）",
    "name_ja": "オアシス21",
    "category": "地標・購物",
    "lat": 35.1709,
    "lng": 136.9094,
    "note": "景點備註說明"
  }
]
```

## 本機預覽

```bash
python3 -m http.server 8080
```

開啟 `http://localhost:8080` 即可預覽。

## 部署至 Cloudflare Workers (Static Assets)

```bash
npx wrangler login
npx wrangler deploy
```
