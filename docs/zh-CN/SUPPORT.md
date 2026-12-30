# 支持指南

[English](../../SUPPORT.md) · **简体中文** · [繁體中文](../zh-TW/SUPPORT.md)

先阅读[开始使用](../readme/README.zh-CN.md#开始使用)、[最新版本说明](https://github.com/JamesGZM/miband-agent-buddy/releases)和[当前兼容性限制](testing.md)。使用问题与可复现错误可提交到 [GitHub Issues](https://github.com/JamesGZM/miband-agent-buddy/issues)。

## 安装

从 [GitHub Releases](https://github.com/JamesGZM/miband-agent-buddy/releases/latest) 选择 macOS Apple Silicon／Intel 的 DMG／ZIP，或 Windows x64／ARM64 的 NSIS 安装包。手环用于放在电脑旁作为桌面显示屏。Windows 为实验性版本，蓝牙／SPP 仍需实机验证；Linux 暂不支持。签名和平台限制见[安装说明](open-source/RELEASING.md)。

## 账号与连接

使用与小米运动健康相同的小米账号及服务地区，按照首次连接指引操作，并确认手环和电脑 上的配对提示。设置时将手环放在附近，断开其他正在使用它的 App。

连接中断时先查看**手环**页面状态，再重新连接。若手环仍无响应，可以正常重启手环后重试。常规恢复不需要恢复出厂或解除小米账号绑定。

Buddy 安装与版本检查都在**手环**页面管理。报告该页面显示的准确消息；Buddy 休眠与没有安装属于不同情况。

## AI 活动与亮屏

打开 **AI 接入**，按实际使用的工具完成设置，然后开始新任务，确认 App 收到事件。选择角色主题不会配置 AI 工具。

**任务期间保持亮屏**需要开启**活动同步**并收到实际任务事件。检查任务是否仍在进行、连接是否正常，以及手环是否运行最新的 Buddy 版本。手动点按桌面 App 预览可请求唤醒。报告熄屏问题时，请尽量记录经过时间、当时任务状态、最后同步时间及是否退出过 Buddy；API 回报成功不能证明屏幕实际亮着。

本地修复会在传输重连认证后、同步与任务亮屏都开启且任务仍活动时，恢复一次唤醒；空闲、暂停、关闭或任务结束时不自动重开。

如果任务完成后仍显示进行中，可能是工具没有发送结束事件，可使用**设置 → 重置任务显示**清除本机观察状态，不会取消 AI 任务。接入细节见 [Hooks 指南](development/hooks.md)。

## 报告问题

请提供：

- App 版本、操作系统版本和电脑架构（macOS／Windows、x64／ARM64）。
- 涉及手环时提供型号与固件。
- 复现步骤、预期与实际结果。
- 是首次设置、更新后还是重连时发生。
- 脱敏截图、错误文本，或脱敏诊断文件 `health.json`／`events.jsonl` 中的相关片段（切勿上传整个应用数据目录），以及已找到的临时解决方法。

不要附加凭据、账号 cookies、设备密钥、蓝牙地址、原始设备流量、提示词或对话。私密漏洞报告及诊断要求见[安全说明](SECURITY.md)。

支持由社区尽力提供，不保证响应时间或未列出设备的兼容性。
