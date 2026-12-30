# 支援指南

[English](../../SUPPORT.md) · [简体中文](../zh-CN/SUPPORT.md) · **繁體中文**

先閱讀[開始使用](../readme/README.zh-TW.md#開始使用)、[最新版本說明](https://github.com/JamesGZM/miband-agent-buddy/releases)和[當前相容性限制](testing.md)。使用問題與可重現錯誤可提交到 [GitHub Issues](https://github.com/JamesGZM/miband-agent-buddy/issues)。

## 安裝

從 [GitHub Releases](https://github.com/JamesGZM/miband-agent-buddy/releases/latest) 選擇 macOS Apple Silicon／Intel 的 DMG／ZIP，或 Windows x64／ARM64 的 NSIS 安裝包。手環用於放在電腦旁作為桌面顯示屏。Windows 為實驗性版本，藍牙／SPP 仍需實機驗證；Linux 暫不支援。簽名和平台限制見[安裝說明](open-source/RELEASING.md)。

## 帳號與連線

使用與小米運動健康相同的小米帳號及服務地區，按照首次連線指引操作，並確認手環和電腦 上的配對提示。設定時將手環放在附近，斷開其他正在使用它的 App。

連線中斷時先查看**手環**頁面狀態，再重新連線。若手環仍無回應，可以正常重啟手環後重試。常規恢復不需要恢復出廠或解除小米帳號綁定。

Buddy 安裝與版本檢查都在**手環**頁面管理。報告該頁面顯示的準確消息；Buddy 休眠與沒有安裝屬於不同情況。

## AI 活動與亮屏

打開 **AI 接入**，按實際使用的工具完成設定，然後開始新任務，確認 App 收到事件。選擇角色主題不會配置 AI 工具。

**任務期間保持亮屏**需要開啟**活動同步**並收到實際任務事件。檢查任務是否仍在進行、連線是否正常，以及手環是否執行最新的 Buddy 版本。手動點按桌面 App 預覽可請求喚醒。報告熄屏問題時，請盡量記錄經過時間、當時任務狀態、最後同步時間及是否退出過 Buddy；API 回報成功不能證明螢幕實際亮著。

本地修復會在傳輸重連認證後、同步與任務亮屏都開啟且任務仍活動時，恢復一次喚醒；空閒、暫停、關閉或任務結束時不自動重開。

如果任務完成後仍顯示進行中，可能是工具沒有發送結束事件，可使用**設定 → 重置任務顯示**清除本機觀察狀態，不會取消 AI 任務。接入細節見 [Hooks 指南](development/hooks.md)。

## 報告問題

請提供：

- App 版本、作業系統版本和電腦架構（macOS／Windows、x64／ARM64）。
- 涉及手環時提供型號與韌體。
- 重現步驟、預期與實際結果。
- 是首次設定、更新後還是重連時發生。
- 脫敏截圖、錯誤文本，或脫敏診斷檔案 `health.json`／`events.jsonl` 中的相關片段（切勿上傳整個應用資料目錄），以及已找到的臨時解決方法。

不要附加憑據、帳號 cookies、設備密鑰、藍牙地址、原始設備流量、提示詞或對話。私密漏洞報告及診斷要求見[安全說明](SECURITY.md)。

支援由社區盡力提供，不保證響應時間或未列出設備的相容性。
