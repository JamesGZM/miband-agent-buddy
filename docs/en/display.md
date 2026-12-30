# Band brightness and battery status

**English** · [简体中文](../zh-CN/display.md) · [繁體中文](../zh-TW/display.md)

Use the Band brightness slider in Settings → Band display (0–255). Before a brightness choice is saved, the app preserves the native mode; unavailable readings stay unknown. Power saving uses exactly 25 and 10 FPS; switching it off restores the saved brightness and frame rate. The Mac shows “Charging” beside the battery. Below 20%, it displays an in-app warning and requests a Mac system notification once per low-battery cycle, including while charging. Repeated samples/reconnections do not repeat it; reaching 20% rearms the alert. System notification delivery follows macOS notification settings. Battery/charging changes are forwarded from device-state events, with an initial 5-second polling query that backs off to 30 seconds in steady state when the link is available; installation, waking and transport work can delay them.

Desktop appearance (System, Light, Dark, Gemini) and band Buddy themes (Gemini, ChatGPT, Claude, DeepSeek) are configured independently of each other and of the connected AI tools. Newer band themes are capability-gated by the installed Buddy build.

Automatic brightness has its own App switch and disables the manual slider. Power saving temporarily uses manual mode at 25, then restores the selected mode and manual value. An unverified initial zero is shown as unknown instead of becoming a saved default. Brightness operations check native mode/value readback; success callbacks alone do not establish applied brightness.

## Prolonged screen-on warning

> [!WARNING]
> **Hardware and display wear**: Keeping the screen on continuously is a high-load usage pattern that can cause **rapid battery drain, device heating, accelerated battery wear**, and irreversible **AMOLED image retention or burn-in** on Xiaomi Smart Band 9—especially when displaying static elements at high brightness or while continuously connected to a charger.

- **Keep awake during tasks** is off by default; enable it only when you actively need continuous visibility.
- Lower **Band brightness** or enable **Power saving** (fixed at brightness 25 and 10 FPS) during long sessions, and keep the idle wake duration short.
- By enabling extended screen-on features, you acknowledge and accept the associated battery and display wear risks.
