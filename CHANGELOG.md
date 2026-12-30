# Changelog

**English** · [简体中文](docs/zh-CN/CHANGELOG.md) · [繁體中文](docs/zh-TW/CHANGELOG.md)

Notable changes are documented here. Desktop and Buddy versions are maintained independently.

## [0.7.12] - 2026-12-30

### Added

- Add the **Gemini** band theme (four-point star glyph with Gemini periwinkle/indigo palette, placed first in the band theme list and capability-gated via `themes`) and a matching **Gemini** desktop app appearance theme, with a responsive 4-card band theme strip.
- Persist a bounded 200-entry sanitized `events.jsonl` diagnostic transition log alongside `health.json` (recording page restarts and proactive recycles while suppressing repetitive idle standby churn).

### Improved

- Buddy **0.5.23 / code 48** hardens long-running multi-task stability: caps multi-color pet rendering at 10 FPS, raises the heavy/over-budget frame-yield floor to 32 ms, hides the non-loading breathing border during loading modes, and advertises `compactAck`, `maxStaleMs`, and `idleSync` with a debounced `{v:1,type:'hello'}` wake-sync hint.
- Negotiate compact steady-state ACKs, throttle unchanged visible pet-page sync up to 24 seconds (with a 60-second band staleness bound and matching desktop preview freshness), pause hidden-idle snapshots completely on `idleSync`-capable bands, and back off idle standby probes (30 s to 5 min) and steady battery polls (30 s).
- Add two-tier proactive page recycling via `command: 'exit'` to keep the Quick App below firmware memory ceilings: invisible hidden-idle recycle after 15 s once a page reaches 200 messages or 20,000 frames, and bounded foreground safety recycle once an active pet page reaches 450 messages or 40,000 frames (8-second teardown settle, automatic relaunch, at most one bounded 8-second retry on dropped/failed launch before settling into quiet standby, and a 5-minute anti-loop cooldown).
- Adapt desktop UI chrome, fonts, scrollbars and tray behavior for Windows, and document prolonged screen-on hardware wear guidance and Vela foreground reclamation behavior.

### Verification limits

- Local checks passed with 431 Node tests, architecture boundaries (143 source files), 52 desktop Rust tests, 18 transport Rust tests and patched SAR tests. A ~6-day 22-hour local endurance run on Smart Band 9 NFC firmware 3.1.32 using the same runtime and band source (prior to the final `0.5.23 / code 48` version bump) observed 110 proactive page recycles, 4 ACK timeouts, 0 ping timeouts and 0 channel errors (`starts: 6`, `closes: 5` across host reconnects); fresh RPK installation of `0.5.23 / code 48` across additional devices and every host's automatic callbacks remain unverified.
- Mac packages remain ad-hoc signed and not Apple-notarized. Windows installers remain unsigned and experimental; Windows Bluetooth/SPP has not been tested on real Windows hardware.

## [0.7.11] - 2026-12-08

### Improved

- Consolidate the runtime core into a single pure coordinator (`services/runtime/src/core/runtime.mjs`) and retire the legacy per-host hook senders (`mac/codex-hook.mjs`, `agent-hook.mjs`, `cursor-hook.mjs`, `codex-hook.mjs`, `deliver-hook.mjs`) and `/api/codex-event` route in favor of the single universal `--buddy-cli` contract.
- Add optional `--replaces` and `--replaces-source` flags on `--buddy-cli report` so context handoff, compaction or provider fallback atomically retires the superseded session without completion vibration and ignores delayed packets from the old session.
- Clarify multi-agent orchestration rules in the bundled integration guide: prefer orchestrator-level thread lifecycle callbacks when available, suppress premature `completed` reports while a parent turn waits for live subagents/children (`waiting_for_children`), and roll observable child `needs_user` states up onto the parent session.
- Buddy **0.5.22 / code 45** preserves the approved visual design while enabling production JS minification (`pages/index/index.js` reduced from ~227 KB to ~52 KB) and PNG8 launcher-icon compression (`common/icon.png` reduced from ~31 KB to ~14 KB), removes the production `boundsProbe` native IPC probe, skips redundant CSS string writes on hidden loading clip windows, enforces a 16 ms minimum frame-yield floor, and closes channel/sub-controllers cleanly on exit.
- Extend the pre-install Buddy exit settle grace from 600 ms to 2000 ms (3000 ms fallback) and add 6-second command timeouts around native `send_message` and `launch` calls to prevent unbounded transport stalls.

### Verification limits

- Local checks passed with 407 Node tests, architecture boundaries (143 source files), 46 desktop Rust tests, 18 transport Rust tests and patched SAR tests. Local device testing confirmed single-attempt RPK reinstallation without reboot and live cross-source `--replaces` handoff; sustained multi-day band endurance and every host's automatic callbacks remain unverified.
- Mac packages remain ad-hoc signed and not Apple-notarized. Windows installers remain unsigned and experimental; Windows Bluetooth/SPP has not been tested on real Windows hardware.

## Documentation update (2026-11-18)

- Updated the AI setup instructions and macOS screenshots, and documented reports of band disconnections and occasional freezes followed by a restart.

## [0.7.10] - 2026-11-13

### Improved

- Buddy **0.5.21 / code 44** observes interconnect channel open/close/error events, bounds optional readiness checks, and replays only the latest ACK once after channel recovery. Older firmware without the readiness API remains supported.
- Probe the device immediately after a missing Buddy ACK, allow one quick fresh-snapshot retry, and give the first failed probe a snapshot response opportunity before a second probe can rebuild the transport. Explicit user actions supersede background probes; unique probe IDs reject late results.
- Preserve the first observed anomaly, timestamp, layer and original worker exit evidence across automatic reconnects. Expose only allowlisted channel counters and sanitized error codes in local health diagnostics.
- Clarify stable conversation identities, duplicate-report handling and recoverable terminal delivery in the bundled AI setup instructions. Completion/cancellation must not depend solely on background callbacks that the host can cancel.

### Verification limits

- Local checks passed with 427 Node tests, architecture boundaries, 46 desktop Rust tests and 18 transport Rust tests. The local channel build was installed and returned channel-open/application ACK evidence; sustained device stability and the cause of the reported foreground exit remain unverified.
- Mac packages remain ad-hoc signed and not Apple-notarized. Windows installers remain unsigned and experimental; Windows Bluetooth/SPP has not been tested on real Windows hardware.

## [0.7.9] - 2026-11-13

### Improved

- Request user-wide automatic reporting through the host's supported mechanism, with cross-project/later-turn verification. Keep setup minimal and observational: no default installer framework, project-bound execution dependencies or synchronous foreground delivery merely for ordering. Separate CLI ingress deadlines from whole-callback latency.
- Bundle a self-contained CLI integration guide and reporting entrypoint in the desktop app. The AI connections page can display and copy setup instructions for host-managed lifecycle callbacks without a source checkout or external Node installation.
- Accept bounded, content-free activity reports through the running runtime. Anonymous conversation identities, run/sequence watermarks, terminal guards and rate limits preserve independent concurrent tasks and reject stale deliveries.
- Retire the repository Hook installers and bundled setup skill. Keep existing runtime Hook compatibility; `npm run hooks:install` now prints the integration guide without changing host configuration. Existing host callbacks remain in place; setup changes require the host's own configuration flow.
- Share explicit production resource staging between Mac and Windows builds, excluding development scripts and fixtures while retaining the current guide and third-party legal notices.

### Fixed

- Resolve CLI and runtime entrypoint identity through symbolic links. A relocated App under a linked temporary directory now executes its CLI instead of silently exiting with empty output; imported modules still do not start services.
- Wake an opted-in sleeping Buddy when a new generic task first reports `working`. Same-run thinking/tool updates no longer masquerade as a new task start.
- Label aggregate activity honestly without attributing generic or legacy reports to a particular AI provider.

### Verification limits

- Supersedes the failed, unpublished v0.7.8 release attempt. Its tag is retained; the relocated-package check caught the entrypoint issue before publication.
- Buddy remains **0.5.20 / code 42**; this release does not require a new band package. The user confirmed a short physical wake after the CLI-first-working fix and a manual retest of the revised App setup instructions. Automatic callbacks from every host and long-duration device stability remain unverified.
- Mac packages remain ad-hoc signed and not Apple-notarized. Windows installers remain unsigned and experimental; Windows Bluetooth/SPP has not been tested on real Windows hardware.

## [0.7.8] - 2026-11-13

Release attempt unpublished; superseded by **0.7.9**.

### Improved

- Request user-wide automatic reporting through the host's supported mechanism, with cross-project/later-turn verification. Keep setup minimal and observational: no default installer framework, project-bound execution dependencies or synchronous foreground delivery merely for ordering. Separate CLI ingress deadlines from whole-callback latency.
- Bundle a self-contained CLI integration guide and reporting entrypoint in the desktop app. The AI connections page can display and copy setup instructions for host-managed lifecycle callbacks without a source checkout or external Node installation.
- Accept bounded, content-free activity reports through the running runtime. Anonymous conversation identities, run/sequence watermarks, terminal guards and rate limits preserve independent concurrent tasks and reject stale deliveries.
- Retire the repository Hook installers and bundled setup skill. Keep existing runtime Hook compatibility; `npm run hooks:install` now prints the integration guide without changing host configuration. Existing host callbacks remain in place; setup changes require the host's own configuration flow.
- Share explicit production resource staging between Mac and Windows builds, excluding development scripts and fixtures while retaining the current guide and third-party legal notices.

### Fixed

- Wake an opted-in sleeping Buddy when a new generic task first reports `working`. Same-run thinking/tool updates no longer masquerade as a new task start.
- Label aggregate activity honestly without attributing generic or legacy reports to a particular AI provider.

### Verification limits

- Buddy remains **0.5.20 / code 42**; this release does not require a new band package. The user confirmed a short physical wake after the CLI-first-working fix and a manual retest of the revised App setup instructions. Automatic callbacks from every host and long-duration device stability remain unverified.
- Mac packages remain ad-hoc signed and not Apple-notarized. Windows installers remain unsigned and experimental; Windows Bluetooth/SPP has not been tested on real Windows hardware.

## [0.7.7] - 2026-11-12

### Fixed

- Show a full yellow outer ring for needs-user reminders, restoring task colors on resumption. Let the installation agent select optional question callbacks from verified host lifecycles; do not infer asynchronous answers from tool returns.
- Coalesce simultaneous AI Hooks into one bounded display transaction. Fresh foreground/held Buddy receipts use snapshots instead of redundant native launches; hidden-page races retain one bounded fallback.
- Buddy **0.5.20 / code 42** paints only the latest host-prepared plan on the next animation tick during snapshot bursts. ACKs, display leases, completion notifications and page switches remain immediate.
- Preserve verified downloads until the installation helper starts successfully. Clean partial sibling stages on failure and permit validated install retries without downloading again.
- Deliver observational Codex/Claude Hooks in bounded background workers, upgrade owned async handlers, preserve event ordering guards and add a nonblocking Cursor adapter. Synchronous-only lifecycle hooks retain bounded ingress.

### Improved

- Check versions and stream Mac installers through `buddy-updates.ailaogong.men`, with direct official GitHub fallback on service, transfer, size or checksum failure. Keep archive, architecture, bundle identity and code-signature validation.
- Reorganize documentation by language, keep one root README, move translated homepages to `docs/readme`, and add framed opaque preview artwork and clearer navigation.

### Verification limits

- Regression suites, signed local builds, local Buddy installation, live Worker package validation and CI have passed. Physical dual-agent endurance, firmware memory use and panel FPS remain unverified; this release does not claim the reported device reboot cause is established.
- Mac arm64/x64 DMG and ZIP packages remain ad-hoc signed and not Apple-notarized. Windows x64/ARM64 installers remain unsigned and experimental; Windows Bluetooth/SPP has not been tested on real Windows hardware.
- Update metadata may be cached for ten minutes. GitHub remains the release source; the project Worker is an additional trusted metadata intermediary. See [update delivery](docs/en/development/updates.md).

## [0.7.6] - 2026-11-12

### Improved

- Buddy 0.5.18 draws the character-page contour with whole native borders, cached task-color windows, one breathing overlay and fixed loading slots. Tight glyph bounds and in-place style updates limit model writes without scaling animation work with task count.
- Negotiate activity holds up to 120 seconds while retaining the legacy 15-second fallback. Previously confirmed active displays advertising the full 120-second capability receive a snapshot first on reconnect; missing replies trigger a bounded recovery wake, while hidden-page receipts cancel it.

### Fixed

- Preserve the first pending snapshot when the new connection reports its initial app inventory, while still invalidating receipts after a known installation change.
- Match the static two-color border probe in the desktop preview, restore breathing for legacy renderer previews and remove an unused observed glyph offset.
- Include pinned upstream WebView2 license notices and corresponding sources for experimental Windows builds.

### Verification limits

- Includes normal Buddy **0.5.18 / code 40**; use the Band page to update an older installation. The local same-version review-fix package was explicitly reinstalled before this release.
- Short visual feedback accepted the restored effects with two real tasks. Firmware memory use, physical panel FPS, six-task stability, long-duration illumination and restart avoidance remain unverified. Compilation, unit tests, layout bounds and ACKs do not establish those results; see [verification and compatibility](docs/en/testing.md).
- GitHub macOS packages remain certificate-free ad-hoc signed and are not Apple-notarized. Windows installers remain unsigned and experimental; Windows Bluetooth/SPP has not been tested on real Windows hardware.

### Release automation

- Add Mac arm64/x64 DMG installers with an Applications shortcut and SHA-256 files; preserve portable ZIP downloads and existing updater behavior.
- Stable tags automatically build Mac arm64/x64 and Windows x64/ARM64 from the same tag; publication waits for all four jobs. Windows compilation and packaging run on GitHub Actions, not on the local Mac.
- Publish Windows NSIS installers, hashes and corresponding sources alongside Mac downloads. Validate all 20 release assets and their checksums before publishing. Manual Windows diagnostics remain available with read-only permissions.
- Supersedes the cancelled, unpublished v0.7.4 and v0.7.5 release attempts; existing tags are retained.

## [0.7.3] - 2026-11-12

### Fixed

- Recover an opted-in active task when reconnection fails before Buddy is launched. Fresh installed metadata and a successful current link probe authorize at most two preparation retries within 60 seconds, without waiting for another Hook. Missing or post-launch results cannot trigger duplicate launches.
- Prioritize the first confirmed display lease ahead of background device queries. Cancel queued/in-flight recovery when task intent or connection ownership changes.
- Includes the native ACK forwarding, actual link-loss handling, bounded response recovery and local-certificate/CI signing separation prepared in the cancelled v0.7.1/v0.7.2 releases.

### Documentation and builds

- Add a live App homepage GIF and screenshots of Band, AI connections, Account, Settings and resource/display views to all README languages.
- Add experimental certificate-free Windows x64/ARM64 NSIS builds, user-scoped DPAPI storage, packaged runtime and corresponding source artifacts. Windows installation and device behavior remain unverified.
- Local macOS packages use an existing user certificate; GitHub packages remain certificate-free. Short physical keep-awake observation passed; long-duration and actual-outage recovery verification remain documented limitations.

## [0.7.2] - 2026-11-12

### Added

- Real macOS App screenshots in all README languages.
- Experimental certificate-free Windows x64/ARM64 NSIS installer workflow, with native runtime packaging, user-scoped DPAPI storage and corresponding sources. Windows device behavior and installation remain unverified.

### Fixed

- Show automatic recovery wake and acknowledgement phases explicitly; radio reconnection, launch enqueueing and Buddy confirmation remain separate states.
- Includes the bounded response recovery, actual link-loss handling and local-certificate/CI signing separation prepared for the cancelled v0.7.1 release.

## [0.7.1] - 2026-11-12

### Fixed

- Keep forwarding Buddy acknowledgements while native device queries are pending; bound independent queries concurrently and reuse known app metadata for later wakes.
- Report actual Bluetooth open/close failures immediately instead of treating a lost link as a sleeping band. Standby now says Buddy is not responding and leaves screen state unconfirmed.
- Retry opted-in active-task delivery promptly after a missed acknowledgement. A successful link probe can request one bounded recovery wake; repeated failures cannot continually reopen Buddy.
- Cancel queued and in-flight recovery when tasks end, settings change or the connection owner stops; late launch results cannot create a display lease.

### Build and signing

- Local builds require an existing signing certificate and use fixed App/Node/transport identifiers, preserving stable certificate-based code identity across rebuilds.
- GitHub builds explicitly use certificate-free ad-hoc signing. They do not read the local keychain, accept local signing identities, or create/import temporary certificates.
- Add regression coverage and three-language signing and verification guidance. Local certificate authorization persistence and a manual wake receipt were verified; physical automatic recovery and extended screen-on reliability still require device testing.

Buddy remains **0.5.10**; no band reinstall is required.

## [0.7.0] - 2026-11-11

### Added

- Automatic-brightness switch, disabled manual control in auto mode, native readback verification and restoration after power saving.
- Band brightness slider (0–255), power-saving brightness fixed at 25, explicit charging status and low-battery Mac notifications plus an in-app warning below 20%.
- Opt-in task completion vibration, off by default: short/long choices (default short), one vibration for each observed AI task completion, including concurrent tasks, with durable notification deduplication.
- Settings grouped into appearance, startup/sync, band display, task notifications and about.
- Buddy frame-rate input from 10 to 30 FPS; power saving uses 10 FPS while retaining the selected rate.
- English, Simplified Chinese and Traditional Chinese contributor documentation with language-preserving navigation and Quick App development guidance.

### Improved

- Code-drawn Buddy characters and resource rings preserve the existing design. The band package contains only its launcher icon as an image, reducing local transfer size.
- Multi-AI state and task colors are compiled on the Mac. Stable native widgets, cached geometry/color levels and frame-time budgeting reduce animation work.
- Mac previews share native geometry, effective frame rate and animation timing with Buddy.

### Fixed

- Tolerate a transient status-query failure and restore an active Buddy once after a charging overlay.
- Gracefully exit a responsive running Buddy before replacing its package, with bounded fallback and cancellation.
- Resource-ring junctions, doubled strokes and accumulating CPU arc gaps during updates.
- Brightness-request failure handling, stalled sampling and active-task reconnect recovery, with bounded callbacks and retries.
- Page/controller ownership and diagnostics distinguish hidden pages, missing receipts and transport failures.

Includes stable Buddy **0.5.10** without a test suffix. Physical panel FPS, battery impact and extended screen-on reliability remain unmeasured; see the [verification guide](docs/en/testing.md).

## [0.6.0] - 2026-11-11

### Added

- Guided first launch, from Xiaomi account sign-in to connecting a band and setting up AI activity.
- Project-scoped Hooks setup for Codex, Claude Code and compatible AI harnesses.
- GitHub update checks and installation for the macOS app.
- Portable Apple Silicon and Intel downloads, with checksums and corresponding source archives.
- Optional task keep-awake and power-saving controls.

### Improved

- Startup and theme previews wait for complete frames before displaying new artwork.
- Concurrent tasks share the original Buddy ring through colored segments.
- Animations move across all supported Buddy themes and activity states.
- Manual band controls show waking, applying and confirmed states.
- Buddy installation and update management live on the Band page.
- First-run guidance no longer appears just because an existing device reconnects.

### Fixed

- Saved preferences reverting after delayed state refreshes or writes.
- Incorrect storage-meter fill and stale version-update prompts.
- Premature wake failures when an application response arrives before its display is ready.
- Lost transport acknowledgements when sequence numbers wrap during large transfers.

This release includes Buddy 0.5.5. See the [verification guide](docs/en/testing.md) for compatibility and current limitations.

[0.6.0]: https://github.com/JamesGZM/miband-agent-buddy/releases/tag/v0.6.0
[0.7.0]: https://github.com/JamesGZM/miband-agent-buddy/releases/tag/v0.7.0
