<div align="center">

<img src="../../apps/desktop/artwork/app-icon.png" width="80" alt="MiBand Agent Buddy icon">

# MiBand Agent Buddy

### 把小米手环，变成桌面的 AI 状态屏。

把小米手环 9 放在键盘旁，随时查看 AI 任务、动态 Buddy 与电脑资源用量。通过 **macOS 与 Windows 桌面 App** 连接手环，为你的桌面增加一块小屏幕。

<p align="center">
  <a href="https://github.com/JamesGZM/miband-agent-buddy/actions/workflows/check.yml"><img src="https://img.shields.io/github/actions/workflow/status/JamesGZM/miband-agent-buddy/check.yml?branch=main&amp;style=flat-square&amp;label=build" height="24" alt="构建状态"></a>
  <a href="https://github.com/JamesGZM/miband-agent-buddy/releases/latest"><img src="https://img.shields.io/github/v/release/JamesGZM/miband-agent-buddy?style=flat-square&amp;label=release&amp;color=7C6FF6" height="24" alt="最新版本"></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/github/license/JamesGZM/miband-agent-buddy?style=flat-square&amp;color=64748B" height="24" alt="许可证"></a>
</p>

<p align="center">
  <a href="#下载"><img src="https://img.shields.io/badge/macOS-Apple%20Silicon%20%7C%20Intel-007AFF?style=flat-square" height="24" alt="macOS：Apple Silicon 与 Intel"></a>
  <a href="#下载"><img src="https://img.shields.io/badge/Windows-x64%20%7C%20ARM64%20preview-D99A24?style=flat-square" height="24" alt="Windows：x64 与 ARM64 预览版"></a>
  <a href="#兼容性"><img src="https://img.shields.io/badge/Xiaomi-Smart%20Band%209%20%2F%209%20NFC-FF6900?style=flat-square" height="24" alt="小米手环 9 与 9 NFC"></a>
</p>

**[下载](https://github.com/JamesGZM/miband-agent-buddy/releases/latest)** · [开始使用](#开始使用) · [文档](../zh-CN/README.md) · [更新记录](../zh-CN/CHANGELOG.md)

[English](../../README.md) · **简体中文** · [繁體中文](README.zh-TW.md)

</div>

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="../images/hero.png">
  <img src="../images/hero.gif" width="100%" alt="MiBand Agent Buddy 桌面演示 — AI 任务与电脑资源">
</picture>
</p>

<p align="center"><sub>实际 App 前端搭配示例数据；代码绘制的手环预览并非设备实拍。</sub></p>

## 桌面多一块屏幕，进展一眼可见

| AI 有了小伙伴 | 多个任务，一眼看清 | 电脑状态，就在桌面 |
| --- | --- | --- |
| Gemini、ChatGPT、Claude、DeepSeek 动态 Buddy 主题。 | 多色圆环呈现独立任务，一个完成不遮住其他任务。 | 随时查看 CPU、内存和磁盘用量。 |

可选任务亮屏与完成振动 · 手环管理 · 桌面托盘控制

亮度、省电、任务亮屏和完成振动均可按需设置。控制方式与通知行为见[显示指南](../zh-CN/display.md)。

## 下载

从 [GitHub Releases](https://github.com/JamesGZM/miband-agent-buddy/releases/latest) 下载适合你电脑的安装包。

| 平台 | 架构 | 安装包 | 便携／App 内更新 |
| --- | --- | --- | --- |
| macOS | Apple Silicon | `MiBand-Agent-Buddy-macos-arm64.dmg` | `MiBand-Agent-Buddy-macos-arm64.zip` |
| macOS | Intel x64 | `MiBand-Agent-Buddy-macos-x64.dmg` | `MiBand-Agent-Buddy-macos-x64.zip` |
| Windows | x64 | `MiBand-Agent-Buddy-windows-x64-setup.exe` | — |
| Windows | ARM64 | `MiBand-Agent-Buddy-windows-arm64-setup.exe` | — |

macOS 打开 DMG 后，将 **MiBand Agent Buddy.app** 拖入 **Applications**；Windows 运行对应的 NSIS 安装包。每次发布均提供校验和与对应源码。

**Windows 已提供实验性预览版，蓝牙／SPP 尚未在 Windows 实机测试。** 构建成功不代表配对、手环通信或重连已验证。App 内更新目前支持 macOS，Windows 用户下载新版安装包更新。Linux 暂不支持。macOS 包尚未经 Apple 公证，Windows 安装包无签名。详见[安装与验证说明](../zh-CN/open-source/RELEASING.md)。

## 开始使用

1. 打开 App 并按照设置引导操作，登录与小米运动健康相同的小米账号和服务地区。
2. 选择手环并完成配对提示。设置时请让手环靠近电脑，并断开其他正在连接手环的 App。
3. 根据提示安装 Buddy，然后打开 **Buddy** 页面选择主题、查看电脑的状态。
4. 可选：打开 **AI 接入**，连接你的编程工具。未接入 AI 时也可以查看 电脑资源用量。

轻点手环屏幕可切换 Buddy 和资源页面，长按可退出 Buddy。点击 桌面 App 的预览可以唤醒手环。

**设置**中的**任务期间保持亮屏**默认关闭；开启后，所有任务结束才开始待机息屏倒数。**省电模式**同样默认关闭。Buddy 的安装与更新在**手环**页面管理；App 更新可通过**设置 → 关于**中的版本按钮检查。

> [!WARNING]
> **硬件与显示风险警告**：持续亮屏属于高负载使用方式，可能对小米手环 9 造成**电量快速消耗、机身发热、电池寿命衰减**以及 **AMOLED 屏幕残影／烧屏**等不可逆影响，长期连接充电器并高亮度常亮会进一步放大风险。**任务期间保持亮屏**默认关闭；建议配合较低亮度、**省电模式**（亮度 25、10 FPS）及较短的待机亮屏时长按需使用。开启长时间亮屏功能即表示你了解并自行承担相关硬件损耗风险。

**设置 → 任务通知**中的**任务完成震动**默认关闭。开启后，每个 AI 任务完成时震动一次，多个任务分别完成时分别通知；可选**短震**（默认）或**长震**，时长由手环系统控制。需要支持震动的 Buddy 及宿主真实的完成状态上报；工具结束、取消和等待确认不会触发。设置页按外观、运行与同步、手环显示、任务通知、关于分组。

## 桌面控制中心

| 手环管理 | AI 接入 |
| --- | --- |
| ![手环管理](../images/app-band.png) | ![AI 接入](../images/app-integrations.png) |

<details>
<summary>更多截图</summary>

| 账号 | 设置 |
| --- | --- |
| ![账号](../images/app-account.png) | ![设置](../images/app-settings.png) |
| **资源监控** | **显示与任务通知** |
| ![资源监控](../images/app-resources.png) | ![显示与任务通知](../images/app-settings-display.png) |


</details>

## 接入 AI 工具

在 **AI 接入**页面复制完整接入说明，粘贴到要接入的 AI 工具，要求跨项目和新对话的用户全局自动上报。机制按宿主能力选择，Hooks 只是选项；Buddy 内置 CLI 和指南，不需要源码或额外环境。宿主启用及真实自动开始／结束须单独验证，CLI 测通不代表接入完成。见 [本地 AI 接入](../zh-CN/development/hooks.md)。

| 工具 | 接入方式 |
| --- | --- |
| Codex、Claude Code | 在用户级别配置宿主支持的生命周期回调，由回调调用内置 CLI。 |
| Claude Desktop Code | 本地 Code 会话若支持 Claude Code 回调，可沿用其接入方式。 |
| 自定义工具，包括使用 Gemini 或 DeepSeek 的 harness | 通过本地接入接口发送任务生命周期事件 |

ChatGPT 和 Claude 的普通聊天目前不提供自动任务同步。自定义接入需要真实的任务生命周期事件。配置细节与支持的事件见[接入指南](../zh-CN/development/hooks.md)。

## 兼容性

| 设备 | 状态 |
| --- | --- |
| 小米手环 9 NFC 版 | 已实机测试；请参阅下方已知限制 |
| 小米手环 9 标准版 | 目标支持，实机验证尚未完成 |
| 小米手环 9 Pro／Active 及其他代际 | 暂不支持 |

## 已知问题

- **长亮期间 Vela 系统回收与主动安全回收**：Xiaomi Vela 对穿戴设备有严格的内存与功耗回收机制，不保证快应用无限常驻前台。长时间连续运行期间，Vela 可能将 Buddy 回收退回表盘，桌面运行时也会在单页累计较高消息／帧数时主动退出并延迟 8 秒自动重拉以避开固件内存上限，期间蓝牙保持在线。
- **蓝牙偶发断开**：使用期间手环与 Mac 的连接仍可能偶发中断，运行时会按有界退避自动重连。

此前反馈的卡死、重装重启与传输阻塞问题已在桌面版 **0.7.11–0.7.12** 与 Buddy **0.5.22–0.5.23** 中重点修复或缓解；若在你的固件上仍遇到整机重启，请参阅[测试与当前限制](../zh-CN/testing.md#当前限制)。

## 更新记录

桌面版 **0.7.12** 与 Buddy **0.5.23** 新增 Gemini 手环与桌面应用主题，通过精简回执、24 秒稳态同步、息屏静默同步与双层主动页面回收（8 秒退净与单次有界重拉）大幅提升多天连续运行稳定性，新增 `events.jsonl` 脱敏诊断日志并优化 Windows 桌面界面适配。[完整更新记录](../zh-CN/CHANGELOG.md)。

## 隐私

AI 接入只发送任务状态，不传输提示词、工具参数或对话内容。资源监测在本机进行，项目不包含分析或遥测服务。账号资料保存在本机；分享诊断前请阅读[安全与隐私说明](../zh-CN/SECURITY.md)。

## 参与贡献

欢迎提交问题报告、翻译、文档、设备测试结果和代码。请先阅读[贡献指南](../zh-CN/CONTRIBUTING.md)，再按照[开发文档](../zh-CN/development/README.md)准备环境。使用问题请参阅[支持指南](../zh-CN/SUPPORT.md)。

## 许可证

MiBand Agent Buddy 使用 [AGPL-3.0-only](../../LICENSE) 许可证。第三方组件保留各自的许可证，详见[第三方声明](../zh-CN/THIRD_PARTY_NOTICES.md)。

本项目由社区独立开发，与小米、Google、OpenAI、Anthropic 或 DeepSeek 无隶属关系。

## 致谢

- AstralSightStudios 与 AstroBox 贡献者：[Core](https://github.com/AstralSightStudios/AstroBox-NG-Module-Core)、[Account](https://github.com/AstralSightStudios/AstroBox-NG-Module-Account)、[Bluetooth](https://github.com/AstralSightStudios/AstroBox-NG-Module-Bluetooth) 和 [Classic SPP](https://github.com/AstralSightStudios/AstroBox-NG-Plugin-BtClassicSpp)。
- Dan Wahlin 的 [Agent Buddy](https://github.com/DanWahlin/agent-buddy)，为伴侣角色的交互理念提供了启发。
- [Tauri](https://tauri.app/)、[Xiaomi Vela](https://iot.mi.com/vela/quickapp/)，以及本项目所使用的开源依赖的维护者。
