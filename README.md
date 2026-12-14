# 我們回來了

家人回家吃飯的點餐網頁。

- 孫子孫女：https://goodlife-techmj.github.io/women-huilaile/
- 爺爺奶奶：https://goodlife-techmj.github.io/women-huilaile/grandparents.html

## 資料存放

網頁放在 GitHub Pages，資料（名字、大頭貼、點餐）存在 Google 試算表，由 `apps-script/Code.gs` 負責存取。

## 設定 Google 試算表

1. 開一個新的 Google 試算表 → 擴充功能 → Apps Script
2. 把 `apps-script/Code.gs` 的內容貼上（取代原本內容）
3. 部署 → 新增部署作業 → 類型選「網頁應用程式」，執行身分：我，誰可以存取：所有人
4. 複製 `/exec` 結尾的網址，貼到 `config.js` 的 `window.API_URL = '...'`

`config.js` 留空白時是預覽模式，資料只存在自己的瀏覽器。

## 樣式

`config.js` 的 `window.THEME` 決定網站樣式，目前是 `market-ios`（菜市場 × iOS 26）。
其他可選：celadon、tile、banquet、letter、lamp、fridge、market、salon、retro、chalk。
網址後面加 `?theme=名稱` 可以先試看，例如 `?theme=banquet`。

## 圖示

`icons/` 裡的 9 張 PNG（home、announce、bowl、heart、takeout、pencil、refresh、chat、camera）。
換成同檔名的透明背景 PNG 即可；圖示顏色會跟著樣式自動上色。
