# TCode Pi 1.7.0 更新與驗收

基準：`headless-nas` / 59a4db2af08be04b0f68a9f5b01a871cfbe9e723。
2026-11-30：原候選工作區消失，依相同基準重建。新提交不是原 88d1a0b；以新提交的測試及 CI 結果作為發行依據。

| 需求 | 候選交付 |
|---|---|
| P0 Pi 1.7.0 | 精確鎖定 SDK 與 Headless Docker runtime、更新 lockfile |
| P0 Worker Session 恢復 | 原生 JSONL 懶恢復、同一 Session ID；權限先載入，禁止重播 Prompt |
| P0 API 重試/長任務 | Pi 原生 retry、abort、agent_settled；取消等待批准及 Dialog，忙碌期間禁止回收/重新載入；Trace 分批寫入 |
| P0 MCP Tasks | 原生 in-memory MCP 工具/資源驗證；未具備完整 Tasks 生命週期，暫不啟用 |
| P1 blockedKind | permission/question/auth 標記；auth 輸入遮罩；UUID 互動請求；Worker 持久權限 |
| P1 Skills over MCP | 驗證無 Session 時的本機 Skill 建立、探索、管理；遠端 Skills 等原生信任契約 |
| P2 Pi Durable、MCP File Uploads | 持續研究；不啟用未成熟機制 |

多 Session 並行效能不在本次範圍。Pi 為唯一 Agent Session / 決策核心。
```mermaid
flowchart TD
UI[Web / Electron] --> Worker[Worker：權限、互動、生命週期]
Worker --> Pi[Pi AgentSession 1.7.0]
Pi --> Disk[原生 Session JSONL]
Worker --> Policy[ui-state.json 權限]
Pi --> MCP[原生 MCP tools/resources]
Worker -->|Runtime snapshot| UI
```

## 恢復與安全

- Worker 重啟不會繼續 SIGKILL 已終止的工具；僅恢復落盤歷史。
- UI 重連同步 streaming、compacting、busy、retrying、stopping 與有效互動。
- 過期互動 UUID 作廢；新快照去重並清除失效請求。
- Worker 在 Agent 初始化前恢復 viewOnly/default/fullAccess。
- 通用 UI 設定不能覆蓋真實權限；損壞的明確權限降為 viewOnly，非法整體權限表不覆寫。
- blockedKind 只是展示，不授權工具。
- 401 不重試；429 由 Pi 原生退避。agent_settled 才表示整次執行完結。
- abort 先要求 Pi 停止，再取消等待中的批准與 Dialog。逾時保留原 Session。
- Trace 寫入每批最多 128 筆，關閉時排空；輪轉檔名避免碰撞。

## 上游導入門檻

Pi Durable：穩定 SDK、遷移、crash/replay、工具冪等。MCP File Uploads：正式協議與 Native Client，測試大小、內容類型、隔離及取消清理。MCP Tasks：原生生命週期與能力協商；不能用通用 RPC 假裝完整支援。Skills over MCP：原生遠端探索、來源信任、版本、快取及隔離；不得自動安裝任意 Resource。

證據：實際安裝的 `@earendil-works/pi-mcp@1.7.0` README、client.d.ts，以及 `packages/backend/test/pi-mcp-capabilities.test.ts`。
來源 https://github.com/earendil-works/pi/tree/main/packages/mcp ；https://modelcontextprotocol.io/specification/2025-11-25 。

## 驗收
```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --no-audit --no-fund
npm run typecheck
npm test
STEPS=build,scan,smoke,package packages/headless/scripts/release.sh
node packages/headless/scripts/smoke-pi-recovery.mjs
```
候選 CI 使用 Node 22，不發行。確認通過才允許推送 headless-nas，觸發原有正式發行流程。
Windows/NAS 使用隔離資料副本確認歷史、停止、批准與重連；保留正式版和資料備份，勿直接將新版使用過的資料降級。

CI Runner 固定為 Ubuntu 24.04：正式發行 #23 的實際日誌顯示 ubuntu-latest 已切換至 26.04，Playwright 1.58.2 無法安裝 Chromium。固定已支援的 Runner，保留所有瀏覽器驗收與發行安全掃描。

候選驗收增加 Windows 2025 / Node 22 實際解壓發行包、SHA-256、安裝原生依賴和 Worker 恢復測試；NAS 使用原 Dockerfile 建置 Node 22 映像，以非 root、唯讀根檔案系統與受限能力執行同一隔離測試。這些不取代實體機的部署驗收。
