# FCN V2 靜態相容版

這個 repository 是 `fcn-quote-app` 的公開靜態快照，使用 GitHub Pages 提供：

- 交易條件輸入頁與表格工具（複製、刪除、整欄套用）；
- 手動開啟郵件、複製 HTML 詢價表格與 Edge／Zimbra 網頁備援；
- 手動產生報價圖；
- 美股／日股熱門榜、今日休市提醒及公開市場資料連結；
- 手機／桌面響應式介面；
- 使用說明及網站說明。

## 開啟網站

- [GitHub Pages 靜態版](https://yintsun66-tech.github.io/fcnV2/)
- [網站與版本說明](https://yintsun66-tech.github.io/fcnV2/version-status.html)
- [Cloudflare 正式完整功能版](https://app.yintsun66.com/)

## 版本

- 內容由主專案 `main` 經允許清單同步，只包含公開的網頁檔案。
- 每次同步的 commit 訊息會寫明來源 commit，例如
  `chore(static): sync 3 allowlisted files from fcn-quote-app <commit>`；以本 repository 的
  `git log` 為準。
- 本文件刻意不記錄版本號，避免每次同步後過時。

## 重要邊界

GitHub Pages 版只有公開靜態檔案，不包含 Cloudflare Worker、登入、D1、Queue、Email
Worker、R2、後端自動寄信、回覆解析、正式排名或私人報價圖。

本 repository 不應放入密碼、API token、secret、D1 匯出、R2 內容、原始郵件、真實
RFQ、報價資料或個人資料。
