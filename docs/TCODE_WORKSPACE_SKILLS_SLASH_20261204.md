# TCode 開發任務：工作區、全域 Skill 與 Slash 指令

日期：2026-12-04

## 01 工作區管理
- 在目前專案的設定提供明確的「工作區資料夾」入口。
- 列出主要目錄與已授權的額外目錄；允許以絕對路徑新增及移除額外目錄。
- 權限以專案為單位持久化，無須重啟；不開放全磁碟或取消預設權限保護。
- 驗收：將 D:\ComfyUI 加到指定專案後，其檔案工具可存取該目錄；其他專案與未授權路徑仍受保護。

## 02 全域 Skill
- 確認既有全域 Skill 唯讀資源授權修正已在正式服務生效。
- 驗收：可讀取已載入的 SKILL.md 與其附屬檔案；不可藉由 Skill 寫入外部目錄或讀取未載入的 Skill。

## 03 Slash 指令
- 串接 /reload 至 Pi 原生 session reload，重新載入 Skill、提示模板、擴充功能與設定，不建立新對話。
- 修正原有內建指令的錯誤回饋，未知或未支援的指令不可默默送給模型。
- 保留 Skill、模板與擴充指令路由；更新指令選單。執行失敗保留輸入。
- 驗收：輸入及選取 /reload 都能執行；重新載入後看得到新資源；忙碌時明確提示；未支援指令提示而非聊天。

## 04 整合與部署
- 依序執行單元測試、型別檢查與 Headless 建置。
- 備份目前正式版本，確認無執行中的工作，再部署至既有 1200 服務。
- 驗證正式服務及新增 API，保留回復能力，不覆蓋使用者歷史、設定、Skill 或專案資料。
## 實作及驗收結果

- [x] 01：新增「設定 → 工作區」頁面及新增、移除、查詢 RPC；拒絕相對路徑、檔案、整個磁碟與家目錄。
- [x] 02：確認原有全域 Skill 唯讀保護；新增重新載入後可讀取新 Skill 的回歸測試。
- [x] 03：新增原生 /reload、/workspace、/new、/model、/thinking；保留既有 /compact、/name、/export、/settings 與動態指令。無效指令顯示錯誤並保留輸入。
- [x] 04：後端 50 項、前端 97 項相關測試通過；backend/desktop/headless 型別檢查、desktop/headless 正式建置通過。
- [x] 正式服務 1200 已備份及重新啟動。備份：C:\Users\user\.tcode-headless\backups\workspace-slash-20261204-004612。
- [x] 正式對話 D:\Project 已加入 D:\ComfyUI，並從工作區畫面確認。其他專案不受影響。
- [x] 正式 API：/reload 執行原生 reload，同一對話前後均為 31 則訊息；comfyui-media 仍在載入資源中。
- [x] 正式 Chrome 網頁驗收：輸入 /reload 按 Enter 發出一次 session:reload，零次 session:prompt；無效指令顯示錯誤且保留輸入；/workspace 顯示已授權資料夾。

備註：不支援的 Pi TUI 專用指令不會送給模型，這不是將全部終端機 UI 移植至網頁。所有變更均在本機專案完成，未推送至遠端。\r\n- [x] ComfyUI 正式 API 8189 已確認包含 MiniMaxH3ImageConditioning 與 MiniMaxH3ImageToVideo；8191 無監聽程序。\r\n