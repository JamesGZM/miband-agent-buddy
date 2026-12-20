//! Owns the Node worker, stdio and sanitized health-file projection.
use crate::{
    protocol::{Connection, RuntimeCommand, RuntimeEvent, RuntimeState},
    services,
    state::Shared,
    vault,
};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

const EVENT_LOG_LIMIT: usize = 200;

fn now_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

#[derive(Default)]
pub struct RuntimeClient {
    child: Option<Child>,
    input: Option<ChildStdin>,
    shutting_down: Arc<AtomicBool>,
}
impl RuntimeClient {
    pub fn send(&mut self, command: RuntimeCommand) -> Result<(), String> {
        let input = self
            .input
            .as_mut()
            .ok_or("背景程序未啟動，請重新開啟 App")?;
        let frame = serde_json::to_string(&command).map_err(|_| "操作編碼失敗")?;
        writeln!(input, "{frame}").map_err(|_| "背景程序已停止".into())
    }
    pub fn shutdown(&mut self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        self.input.take();
        if let Some(mut child) = self.child.take() {
            for _ in 0..20 {
                if child.try_wait().ok().flatten().is_some() {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
fn numeric_evidence(value: &Value, keys: &[&str]) -> Value {
    Value::Object(
        keys.iter()
            .filter_map(|key| {
                value
                    .get(*key)
                    .and_then(Value::as_u64)
                    .filter(|n| *n <= 9_007_199_254_740_991)
                    .map(|n| ((*key).to_string(), json!(n)))
            })
            .collect(),
    )
}
fn enum_evidence(value: &Value, key: &str, allowed: &[&str]) -> Value {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| allowed.contains(s))
        .map_or(Value::Null, |s| json!(s))
}
fn health(state: &RuntimeState) -> Value {
    let ack = state.ack.as_ref();
    let field = |name: &str| {
        ack.and_then(|a| a.fields.get(name))
            .cloned()
            .unwrap_or(Value::Null)
    };
    let operation = state
        .fields
        .get("operation")
        .and_then(Value::as_object)
        .map(|value| {
            [
                "id",
                "kind",
                "status",
                "code",
                "at",
                "settledAt",
                "wakeConfirmed",
            ]
            .iter()
            .filter_map(|key| {
                value
                    .get(*key)
                    .map(|value| ((*key).to_string(), value.clone()))
            })
            .collect::<serde_json::Map<String, Value>>()
        });
    let raw_diagnostics = state.fields.get("diagnostics").unwrap_or(&Value::Null);
    let mut diagnostics = numeric_evidence(
        raw_diagnostics,
        &[
            "starts",
            "closes",
            "launches",
            "snapshotWakes",
            "ackTimeouts",
            "pingTimeouts",
            "pageRecycles",
            "at",
        ],
    );
    diagnostics["phase"] = enum_evidence(
        raw_diagnostics,
        "phase",
        &[
            "idle",
            "stopped",
            "opening",
            "authenticating",
            "waiting_buddy",
            "connected",
            "connect_timeout",
            "link_alive",
            "link_failed",
            "native_error",
            "transport_closed",
            "link_timeout",
            "buddy_unresponsive",
            "page_recycled",
        ],
    );
    let diagnostic_codes = &[
        "connect_timeout",
        "ack_timeout",
        "ping_timeout",
        "ping_failed",
        "auth_rejected",
        "timeout",
        "operation_failed",
        "event_lagged",
        "event_closed",
        "transfer_session_reset",
        "transfer_send_timeout",
        "transfer_ack_timeout",
        "transfer",
        "app_missing",
        "app_query_failed",
        "app_sync_failed",
        "app_launch_failed",
        "bluetooth_open_failed",
        "bluetooth_link_closed",
    ];
    diagnostics["lastCode"] = enum_evidence(raw_diagnostics, "lastCode", diagnostic_codes);
    diagnostics["recoveryLayer"] = enum_evidence(
        raw_diagnostics,
        "recoveryLayer",
        &["none", "application", "link", "transport"],
    );
    let raw_first = raw_diagnostics.get("firstAnomaly").unwrap_or(&Value::Null);
    if raw_first.is_object() {
        let mut first = numeric_evidence(raw_first, &["at", "transportStart", "bandAt"]);
        first["layer"] = enum_evidence(
            raw_first,
            "layer",
            &["application", "channel", "link", "transport"],
        );
        let mut first_codes = diagnostic_codes.to_vec();
        first_codes.extend_from_slice(&[
            "transport_closed",
            "transport_start_failed",
            "channel_closed",
            "channel_error",
            "channel_send_failed",
            "channel_ready_timeout",
            "channel_ready_closed",
            "channel_ready_failed",
        ]);
        first["code"] = enum_evidence(raw_first, "code", &first_codes);
        for (key, maximum) in [("exitCode", 255), ("bandCode", 65535)] {
            first[key] = raw_first
                .get(key)
                .and_then(Value::as_u64)
                .filter(|n| *n <= maximum)
                .map_or(Value::Null, |n| json!(n));
        }
        first["signal"] = enum_evidence(
            raw_first,
            "signal",
            &["SIGTERM", "SIGKILL", "SIGABRT", "SIGSEGV", "SIGBUS"],
        );
        diagnostics["firstAnomaly"] = first;
    }
    let raw_channel = raw_diagnostics
        .get("channelLifecycle")
        .unwrap_or(&Value::Null);
    let mut channel = numeric_evidence(
        raw_channel,
        &[
            "opens",
            "closes",
            "errors",
            "sendFailures",
            "replays",
            "readyChecks",
            "openedAt",
            "closedAt",
            "firstAt",
        ],
    );
    channel["state"] = enum_evidence(raw_channel, "state", &["unknown", "open", "closed"]);
    channel["firstReason"] = enum_evidence(
        raw_channel,
        "firstReason",
        &[
            "closed",
            "error",
            "send_failed",
            "ready_timeout",
            "ready_closed",
            "ready_failed",
        ],
    );
    channel["firstCode"] = raw_channel
        .get("firstCode")
        .and_then(Value::as_u64)
        .filter(|n| *n <= 65535)
        .map_or(Value::Null, |n| json!(n));
    for key in ["readySupported", "reconnected"] {
        channel[key] = raw_channel
            .get(key)
            .and_then(Value::as_bool)
            .map_or(Value::Null, |v| json!(v));
    }
    diagnostics["channelLifecycle"] = channel;
    diagnostics["exitCode"] = raw_diagnostics
        .get("exitCode")
        .and_then(Value::as_u64)
        .filter(|n| *n <= 255)
        .map_or(Value::Null, |n| json!(n));
    diagnostics["signal"] = enum_evidence(
        raw_diagnostics,
        "signal",
        &["SIGTERM", "SIGKILL", "SIGABRT", "SIGSEGV", "SIGBUS"],
    );
    let page_lifecycle = numeric_evidence(
        &field("pageLifecycle"),
        &[
            "createdAt",
            "created",
            "destroyed",
            "shows",
            "hides",
            "refreshes",
            "errors",
            "live",
            "visible",
        ],
    );
    let raw_drawing = field("drawing");
    let mut drawing = numeric_evidence(&raw_drawing, &["frames", "effectiveFps", "elapsedMs"]);
    let caps = raw_drawing.get("capabilities").unwrap_or(&Value::Null);
    drawing["renderer"] = enum_evidence(
        caps,
        "renderer",
        &["native-geometry", "native-border-probe", "native-border"],
    );
    drawing["animationEnabled"] = raw_drawing
        .get("animationEnabled")
        .and_then(Value::as_bool)
        .map_or(Value::Null, |v| json!(v));
    for key in [
        "queryAvailable",
        "div",
        "arc",
        "percent",
        "radius",
        "position",
        "canvas",
    ] {
        drawing[key] = caps
            .get(key)
            .and_then(Value::as_bool)
            .map_or(Value::Null, |v| json!(v));
    }
    let bounds: Vec<Value> = raw_drawing
        .get("bounds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(3)
        .map(|row| {
            let mut safe = json!({
                "kind": enum_evidence(row, "kind", &["stage", "rects", "arcs", "capsules"]),
                "status": enum_evidence(row, "status", &["pending", "ok", "unavailable", "error", "invalid", "timeout"])
            });
            for name in ["expected", "actual"] {
                if let Some(rect) = row.get(name) {
                    let mut dimensions = json!({});
                    for key in ["left", "top", "width", "height"] {
                        dimensions[key] = rect.get(key).and_then(Value::as_f64)
                            .filter(|n| n.is_finite() && n.abs() <= 2000.0
                                && (matches!(key, "left" | "top") || *n >= 0.0))
                            .map_or(Value::Null, |n| json!(n));
                    }
                    safe[name] = dimensions;
                }
            }
            safe
        })
        .collect();
    drawing["bounds"] = json!(bounds);
    let active_sessions = state
        .fields
        .get("agent")
        .and_then(|agent| agent.get("activeSessions"))
        .and_then(Value::as_u64)
        .filter(|n| *n <= 128);
    let agent_mode = state
        .fields
        .get("agent")
        .map(|agent| {
            enum_evidence(
                agent,
                "state",
                &[
                    "idle",
                    "thinking",
                    "working",
                    "attention",
                    "complete",
                    "offline",
                    "error",
                    "sleep",
                ],
            )
        })
        .unwrap_or(Value::Null);
    json!({"connection":state.connection,"wake":state.fields.get("wake"),"installation":state.installation,
        "operation":operation,"paused":state.paused,
        "powerSaving":field("powerSaving"),"buddyFps":field("buddyFps"),"wakeDisplay":field("wakeDisplay"),
        "desiredPowerSaving":state.fields.get("settings").and_then(|settings| settings.get("powerSaving")).and_then(Value::as_bool),
        "operationError":state.fields.get("operationError"),"progress":state.progress,
        "lastAckAt":state.fields.get("lastAckAt"),"battery":state.fields.get("battery"),
        "version":field("appVersion"),"received":field("received"),"page":field("page"),
        "buddyTheme":ack.and_then(|a| a.buddy_theme),"settingsRevision":ack.and_then(|a| a.settings_revision),
        "settingsApplied":ack.and_then(|a| a.settings_applied),"keepScreen":field("keepScreen"),
        "keepDiagnostics":field("keepDiagnostics"),"mode":field("mode"),
        "activeSessions":active_sessions,"agentMode":agent_mode,
        "diagnostics":diagnostics,"pageLifecycle":page_lifecycle,"drawing":drawing})
}

#[derive(Default)]
struct DiagnosticWatermark {
    initialized: bool,
    connection: Connection,
    phase: Value,
    last_code: Value,
    starts: u64,
    closes: u64,
    launches: u64,
    ack_timeouts: u64,
    ping_timeouts: u64,
    page_recycles: u64,
    standby_link_alive_logged: bool,
    channel_closes: Option<u64>,
    channel_errors: Option<u64>,
    channel_send_failures: Option<u64>,
    page_visible: Option<u64>,
    page_created_at: Option<u64>,
    page_destroyed: Option<u64>,
}

/// Bounded ring of sanitized transition and anomaly records persisted beside health.json.
struct DiagnosticEventLog {
    entries: VecDeque<String>,
    limit: usize,
    last: DiagnosticWatermark,
}

impl DiagnosticEventLog {
    fn new(limit: usize) -> Self {
        Self {
            entries: VecDeque::with_capacity(limit),
            limit: limit.max(1),
            last: DiagnosticWatermark::default(),
        }
    }

    fn load(path: &Path) -> Self {
        let mut log = Self::new(EVENT_LOG_LIMIT);
        if let Ok(Some(bytes)) = vault::read(path) {
            if let Ok(text) = String::from_utf8(bytes) {
                for line in text.lines() {
                    let trimmed = line.trim();
                    if !trimmed.is_empty() && trimmed.len() <= 2048 {
                        if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
                            if let Some(created_at) =
                                value.get("pageCreatedAt").and_then(Value::as_u64)
                            {
                                log.last.page_created_at = Some(created_at);
                            }
                        }
                        log.push_raw(trimmed.to_string());
                    }
                }
            }
        }
        log
    }

    fn push_raw(&mut self, line: String) {
        while self.entries.len() >= self.limit {
            self.entries.pop_front();
        }
        self.entries.push_back(line);
    }

    fn record(&mut self, state: &RuntimeState, at_ms: u64) -> Option<Value> {
        let view = health(state);
        let diag = &view["diagnostics"];
        let page = &view["pageLifecycle"];
        let channel = &diag["channelLifecycle"];
        let phase = diag["phase"].clone();
        let last_code = diag["lastCode"].clone();
        let starts = diag["starts"].as_u64().unwrap_or(0);
        let closes = diag["closes"].as_u64().unwrap_or(0);
        let launches = diag["launches"].as_u64().unwrap_or(0);
        let ack_timeouts = diag["ackTimeouts"].as_u64().unwrap_or(0);
        let ping_timeouts = diag["pingTimeouts"].as_u64().unwrap_or(0);
        let page_recycles = diag["pageRecycles"].as_u64().unwrap_or(0);
        let channel_closes = channel["closes"].as_u64();
        let channel_errors = channel["errors"].as_u64();
        let channel_send_failures = channel["sendFailures"].as_u64();
        let page_visible = page["visible"].as_u64();
        let page_created_at = page["createdAt"].as_u64();
        let page_destroyed = page["destroyed"].as_u64();

        let mut events: Vec<&'static str> = Vec::new();
        let mut prev_created_at: Option<u64> = None;

        if !self.last.initialized {
            if state.connection != Connection::Disconnected
                || starts > 0
                || closes > 0
                || ack_timeouts > 0
                || ping_timeouts > 0
                || !last_code.is_null()
            {
                events.push("session_start");
            }
        } else {
            if state.connection != self.last.connection {
                events.push("connection");
            }
            if starts > self.last.starts {
                events.push("transport_start");
            }
            if closes > self.last.closes {
                events.push("transport_close");
            }
            if launches > self.last.launches {
                events.push("launch");
            }
            if ack_timeouts > self.last.ack_timeouts {
                events.push("ack_timeout");
            }
            if ping_timeouts > self.last.ping_timeouts {
                events.push("ping_timeout");
            }
            if page_recycles > self.last.page_recycles {
                events.push("page_recycle");
            }
            if phase != self.last.phase && !phase.is_null() && events.is_empty() {
                events.push("phase");
            }
            if last_code != self.last.last_code && !last_code.is_null() {
                events.push("code");
            }
        }

        let mut page_restarted = false;
        if let Some(created_at) = page_created_at {
            if let Some(previous) = self.last.page_created_at {
                if created_at != previous {
                    page_restarted = true;
                    prev_created_at = Some(previous);
                    events.push("band_page_restarted");
                }
            }
            self.last.page_created_at = Some(created_at);
        }
        if let Some(destroyed) = page_destroyed {
            if !page_restarted
                && self
                    .last
                    .page_destroyed
                    .is_some_and(|prev| destroyed > prev)
            {
                events.push("band_page_destroyed");
            }
            self.last.page_destroyed = Some(destroyed);
        }
        if let Some(visible) = page_visible {
            if let Some(prev_visible) = self.last.page_visible {
                if visible != prev_visible {
                    events.push(if visible == 0 {
                        "band_hide"
                    } else {
                        "band_show"
                    });
                }
            }
            self.last.page_visible = Some(visible);
        }
        if let Some(c) = channel_closes {
            if !page_restarted && self.last.channel_closes.is_some_and(|prev| c > prev) {
                events.push("channel_close");
            }
            self.last.channel_closes = Some(c);
        }
        if let Some(e) = channel_errors {
            if !page_restarted && self.last.channel_errors.is_some_and(|prev| e > prev) {
                events.push("channel_error");
            }
            self.last.channel_errors = Some(e);
        }
        if let Some(f) = channel_send_failures {
            if !page_restarted && self.last.channel_send_failures.is_some_and(|prev| f > prev) {
                events.push("channel_send_failure");
            }
            self.last.channel_send_failures = Some(f);
        }

        let active_sessions = view["activeSessions"].as_u64().unwrap_or(0);
        let idle_standby_churn = self.last.initialized
            && state.connection == Connection::Standby
            && self.last.connection == Connection::Standby
            && active_sessions == 0
            && !events.is_empty()
            && events.iter().all(|e| matches!(*e, "ack_timeout" | "phase"))
            && matches!(phase.as_str(), Some("buddy_unresponsive" | "link_alive"))
            && matches!(
                self.last.phase.as_str(),
                Some("buddy_unresponsive" | "link_alive")
            )
            && (self.last.standby_link_alive_logged || phase.as_str() != Some("link_alive"));

        if state.connection != Connection::Standby
            || !matches!(phase.as_str(), Some("buddy_unresponsive" | "link_alive"))
        {
            self.last.standby_link_alive_logged = false;
        } else if phase.as_str() == Some("link_alive") && !idle_standby_churn {
            self.last.standby_link_alive_logged = true;
        }

        self.last.initialized = true;
        self.last.connection = state.connection;
        self.last.phase = phase.clone();
        self.last.last_code = last_code.clone();
        self.last.starts = starts;
        self.last.closes = closes;
        self.last.launches = launches;
        self.last.ack_timeouts = ack_timeouts;
        self.last.ping_timeouts = ping_timeouts;
        self.last.page_recycles = page_recycles;

        if events.is_empty() || idle_standby_churn {
            return None;
        }

        let mut record = serde_json::Map::new();
        record.insert("at".into(), json!(at_ms));
        record.insert("events".into(), json!(events));
        record.insert("connection".into(), json!(state.connection));
        if !phase.is_null() {
            record.insert("phase".into(), phase.clone());
        }
        let healthy_phase = matches!(phase.as_str(), Some("connected" | "page_recycled"));
        let include_last_code = !last_code.is_null()
            && ((!healthy_phase && state.connection != Connection::Connected)
                || events.iter().any(|e| {
                    matches!(
                        *e,
                        "code"
                            | "ack_timeout"
                            | "ping_timeout"
                            | "transport_close"
                            | "session_start"
                    )
                }));
        if include_last_code {
            record.insert("lastCode".into(), last_code);
        }
        if !diag["recoveryLayer"].is_null() {
            record.insert("recoveryLayer".into(), diag["recoveryLayer"].clone());
        }
        record.insert("starts".into(), json!(starts));
        record.insert("closes".into(), json!(closes));
        record.insert("launches".into(), json!(launches));
        record.insert("ackTimeouts".into(), json!(ack_timeouts));
        record.insert("pingTimeouts".into(), json!(ping_timeouts));
        if page_recycles > 0 {
            record.insert("pageRecycles".into(), json!(page_recycles));
        }
        if !diag["exitCode"].is_null() {
            record.insert("exitCode".into(), diag["exitCode"].clone());
        }
        if !diag["signal"].is_null() {
            record.insert("signal".into(), diag["signal"].clone());
        }
        let mode = enum_evidence(
            &view,
            "mode",
            &[
                "idle",
                "thinking",
                "working",
                "attention",
                "complete",
                "offline",
                "error",
                "sleep",
            ],
        );
        if !mode.is_null() {
            record.insert("mode".into(), mode);
        } else if !view["agentMode"].is_null() {
            record.insert("mode".into(), view["agentMode"].clone());
        }
        if let Some(active) = view["activeSessions"].as_u64() {
            record.insert("activeSessions".into(), json!(active));
        }
        if let Some(visible) = page_visible {
            record.insert("visible".into(), json!(visible));
        }
        if let Some(created_at) = page_created_at {
            record.insert("pageCreatedAt".into(), json!(created_at));
        }
        if let Some(prev) = prev_created_at {
            record.insert("prevPageCreatedAt".into(), json!(prev));
        }
        if let Some(received) = view["received"].as_u64() {
            record.insert("received".into(), json!(received));
        }
        if let Some(frames) = view["drawing"]["frames"].as_u64() {
            record.insert("frames".into(), json!(frames));
        }
        if let Some(c) = channel_closes {
            record.insert("channelCloses".into(), json!(c));
        }
        if let Some(e) = channel_errors {
            record.insert("channelErrors".into(), json!(e));
        }
        if let Some(f) = channel_send_failures {
            record.insert("channelSendFailures".into(), json!(f));
        }
        let entry = Value::Object(record);
        if let Ok(line) = serde_json::to_string(&entry) {
            self.push_raw(line);
        }
        Some(entry)
    }

    fn record_worker_stopped(&mut self, at_ms: u64) {
        let entry = json!({
            "at": at_ms,
            "events": ["worker_stopped"],
            "connection": Connection::Error,
            "starts": self.last.starts,
            "closes": self.last.closes,
        });
        if let Ok(line) = serde_json::to_string(&entry) {
            self.push_raw(line);
        }
    }

    fn to_bytes(&self) -> Vec<u8> {
        let mut out = String::new();
        for line in &self.entries {
            out.push_str(line);
            out.push('\n');
        }
        out.into_bytes()
    }
}
pub fn start(shared: Shared, app: tauri::AppHandle) {
    let (root, node) = runtime_paths();
    let mut command = Command::new(&node);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW for the private stdio worker.
    }
    let child = command
        .arg(root.join("services/runtime/bin/buddy-runtime.mjs"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    match child {
        Ok(mut child) => {
            let output = child.stdout.take().expect("piped stdout");
            let input = child.stdin.take().expect("piped stdin");
            let shutting_down = Arc::new(AtomicBool::new(false));
            let reader_shutting_down = shutting_down.clone();
            if let Ok(mut s) = shared.lock() {
                s.worker = RuntimeClient {
                    child: Some(child),
                    input: Some(input),
                    shutting_down,
                };
            }
            let reader_state = shared.clone();
            let tray_app = app.clone();
            let (health_path, events_path) = {
                let s = shared.lock().unwrap();
                (
                    s.config.with_file_name("health.json"),
                    s.config.with_file_name("events.jsonl"),
                )
            };
            std::thread::spawn(move || {
                let mut last_battery_notice = 0;
                let mut last_health =
                    std::time::Instant::now() - std::time::Duration::from_secs(10);
                let mut event_log = DiagnosticEventLog::load(&events_path);
                for line in BufReader::new(output).lines() {
                    let Ok(line) = line else {
                        break;
                    };
                    if line.len() > 65536 {
                        continue;
                    }
                    if let Ok(RuntimeEvent::State(state)) = serde_json::from_str(&line) {
                        let health_bytes = if last_health.elapsed().as_secs() >= 10 {
                            last_health = std::time::Instant::now();
                            serde_json::to_vec(&health(&state)).ok()
                        } else {
                            None
                        };
                        let event_bytes = event_log
                            .record(&state, now_epoch_ms())
                            .map(|_| event_log.to_bytes());
                        let Ok(mut s) = reader_state.lock() else {
                            break;
                        };
                        let alert = state.fields.get("lowBattery");
                        let sequence = alert
                            .and_then(|v| v.get("sequence"))
                            .and_then(Value::as_u64)
                            .unwrap_or(0);
                        let notice = alert.and_then(|v| v.get("active")).and_then(Value::as_bool)
                            == Some(true)
                            && sequence > last_battery_notice;
                        let percent = state
                            .fields
                            .get("battery")
                            .and_then(Value::as_u64)
                            .filter(|n| *n < 20);
                        let language = crate::i18n::current(&s.prefs.language);
                        services::accept_runtime(&mut s, state);
                        drop(s);
                        if let Some(bytes) = health_bytes {
                            let _ = vault::write(&health_path, &bytes);
                        }
                        if let Some(bytes) = event_bytes {
                            let _ = vault::write_with(&events_path, &bytes, false);
                        }
                        if notice {
                            last_battery_notice = sequence;
                            if let Some(percent) = percent {
                                if crate::notifications::low_battery(&tray_app, language, percent)
                                    .is_err()
                                {
                                    if let Ok(mut s) = reader_state.lock() {
                                        s.runtime
                                            .fields
                                            .insert("batteryNotificationError".into(), json!(true));
                                    }
                                }
                            }
                        }
                        crate::app::schedule_tray_refresh(&tray_app);
                    }
                }
                if !reader_shutting_down.load(Ordering::SeqCst) {
                    event_log.record_worker_stopped(now_epoch_ms());
                    let _ = vault::write_with(&events_path, &event_log.to_bytes(), false);
                }
                if let Ok(mut s) = reader_state.lock() {
                    s.worker.input = None;
                    s.runtime = RuntimeState {
                        connection: Connection::Error,
                        error: Some("背景程序已停止，請重新開啟 App".into()),
                        ..Default::default()
                    };
                }
                crate::app::schedule_tray_refresh(&tray_app);
            });
            if let Ok(mut s) = shared.lock() {
                // Commands are consumed in order: restore pause before auto-connect
                // can authenticate and request its initial Buddy launch.
                let paused = !s.prefs.sync_enabled;
                let _ = s.worker.send(RuntimeCommand::Pause { value: paused });
                if let Some(index) = s.prefs.selected {
                    let _ = services::connect(&mut s, index);
                }
            }
        }
        Err(_) => {
            if let Ok(mut s) = shared.lock() {
                s.runtime = RuntimeState {
                    connection: Connection::Error,
                    error: Some("無法啟動 Node 22，請依建置文件設定環境".into()),
                    ..Default::default()
                };
            }
        }
    }
}

pub(crate) fn runtime_paths() -> (std::path::PathBuf, std::path::PathBuf) {
    // Release bundles retain the source layout inside Resources, so shared imports
    // and compatibility paths work after the .app is moved to another Mac.
    if let Ok(executable) = std::env::current_exe() {
        #[cfg(target_os = "macos")]
        if let Some(contents) = executable.parent().and_then(|p| p.parent()) {
            let root = contents.join("Resources/runtime");
            let node = root.join("bin/node");
            if node.is_file()
                && root
                    .join("services/runtime/bin/buddy-runtime.mjs")
                    .is_file()
            {
                return (root, node);
            }
        }
        #[cfg(windows)]
        if let Some(directory) = executable.parent() {
            let root = directory.join("runtime");
            let node = root.join("bin/node.exe");
            if node.is_file()
                && root
                    .join("services/runtime/bin/buddy-runtime.mjs")
                    .is_file()
            {
                return (root, node);
            }
        }
    }
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(3)
        .expect("workspace root")
        .to_owned();
    (root, option_env!("BUDDY_NODE").unwrap_or("node").into())
}

#[cfg(test)]
mod tests {
    use super::{DiagnosticEventLog, health};
    use crate::protocol::{BandAck, Connection, RuntimeState};
    use crate::vault;
    use serde_json::json;

    #[test]
    fn whole_border_renderer_and_animation_receipt_are_allowlisted() {
        let state = RuntimeState {
            ack: Some(BandAck {
                fields: serde_json::from_value(json!({"drawing":{"animationEnabled":true,"capabilities":{"renderer":"native-border","private":"synthetic-private-value"}}})).unwrap(),
                ..Default::default()
            }),
            ..Default::default()
        };
        let view = health(&state);
        assert_eq!(view["drawing"]["renderer"], "native-border");
        assert_eq!(view["drawing"]["animationEnabled"], true);
        assert!(!view.to_string().contains("synthetic-private-value"));
    }

    #[test]
    fn native_bounds_evidence_is_bounded_and_does_not_copy_arbitrary_device_fields() {
        let state = RuntimeState {
            ack: Some(BandAck {
                fields: serde_json::from_value(json!({"drawing":{"animationEnabled":false,"capabilities":{"renderer":"native-border-probe"},"bounds":[
                    {"kind":"rects","status":"ok","expected":{"left":4,"top":241,"width":8,"height":157,"private":"synthetic-private-value"},"actual":{"left":-1,"top":241,"width":7,"height":157,"private":"synthetic-private-value"},"id":"synthetic-private-value"},
                    {"kind":"synthetic-private-value","status":"synthetic-private-value","actual":{"left":9999,"top":"synthetic-private-value","width":-1,"height":8}},
                    {"kind":"arcs","status":"timeout"},
                    {"kind":"stage","status":"ok","private":"synthetic-private-value"}
                ]}})).unwrap(),
                ..Default::default()
            }),
            ..Default::default()
        };
        let view = health(&state);
        let rows = view["drawing"]["bounds"].as_array().unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(view["drawing"]["animationEnabled"], false);
        assert_eq!(view["drawing"]["renderer"], "native-border-probe");
        assert_eq!(rows[0]["actual"]["width"], 7.0);
        assert_eq!(rows[0]["expected"]["width"], 8.0);
        assert_eq!(rows[0]["actual"]["left"], -1.0);
        assert!(rows[1]["kind"].is_null());
        assert!(rows[1]["status"].is_null());
        assert!(rows[1]["actual"]["left"].is_null());
        assert!(rows[1]["actual"]["top"].is_null());
        assert!(rows[1]["actual"]["width"].is_null());
        assert!(!view.to_string().contains("synthetic-private-value"));
    }

    #[test]
    fn first_anomaly_and_channel_health_preserve_only_bounded_evidence() {
        let mut state = RuntimeState::default();
        state.fields.insert("diagnostics".into(), json!({
            "recoveryLayer":"transport", "firstAnomaly":{"at":100,"transportStart":2,"layer":"link","code":"bluetooth_link_closed","exitCode":1,"signal":"SIGTERM","bandCode":1006,"private":"synthetic-private-value"},
            "channelLifecycle":{"state":"closed","closes":2,"firstReason":"closed","firstCode":1006,"readySupported":true,"private":"synthetic-private-value"}
        }));
        let view = health(&state);
        assert_eq!(
            view["diagnostics"]["firstAnomaly"]["code"],
            "bluetooth_link_closed"
        );
        assert_eq!(view["diagnostics"]["firstAnomaly"]["exitCode"], 1);
        assert_eq!(view["diagnostics"]["channelLifecycle"]["firstCode"], 1006);
        assert!(!view.to_string().contains("synthetic-private-value"));
        state.fields.get_mut("diagnostics").unwrap()["firstAnomaly"] = json!({"at":-1,"layer":"synthetic-private-value","code":"synthetic-private-value","bandCode":65536,"exitCode":999,"signal":"synthetic-private-value"});
        let view = health(&state);
        assert!(view["diagnostics"]["firstAnomaly"].get("at").is_none());
        assert!(view["diagnostics"]["firstAnomaly"]["bandCode"].is_null());
        assert!(!view.to_string().contains("synthetic-private-value"));
    }
    #[test]
    fn health_reports_safe_power_and_operation_evidence_without_extra_fields() {
        let mut state = RuntimeState {
            paused: true,
            ack: Some(BandAck {
                settings_applied: Some(true),
                fields: serde_json::from_value(json!({
                    "powerSaving":true,
                    "wakeDisplay":{"id":"wake-fixture","remainingMs":0,"active":false},
                    "unexpected":"synthetic-private-value",
                    "pageLifecycle":{"created":1,"live":1,"unexpected":"synthetic-private-value"},
                    "drawing":{"frames":42,"unexpected":"synthetic-private-value","capabilities":{"renderer":"native-geometry","canvas":false,"div":true,"unexpected":"synthetic-private-value"}}
                }))
                .unwrap(),
                ..Default::default()
            }),
            ..Default::default()
        };
        state.fields.insert(
            "settings".into(),
            json!({"powerSaving":true,"unexpected":"synthetic-private-value"}),
        );
        state.fields.insert("diagnostics".into(), json!({"starts":2,"launches":3,"snapshotWakes":5,"phase":"connected","lastCode":"synthetic-private-value","signal":"synthetic-private-value","unexpected":"synthetic-private-value"}));
        state.fields.insert("operation".into(), json!({
            "id":"op-fixture","kind":"power_saving","status":"failed","code":"display_unconfirmed",
            "at":10,"settledAt":20,"wakeConfirmed":false,
            "target":{"unexpected":"synthetic-private-value"}
        }));
        let view = health(&state);
        assert_eq!(view["powerSaving"], true);
        assert_eq!(view["desiredPowerSaving"], true);
        assert_eq!(view["paused"], true);
        assert_eq!(view["diagnostics"]["starts"], 2);
        assert_eq!(view["diagnostics"]["launches"], 3);
        assert_eq!(view["diagnostics"]["snapshotWakes"], 5);
        assert_eq!(view["diagnostics"]["phase"], "connected");
        assert!(view["diagnostics"]["lastCode"].is_null());
        assert_eq!(view["pageLifecycle"]["live"], 1);
        assert_eq!(view["drawing"]["div"], true);
        assert_eq!(view["drawing"]["canvas"], false);
        assert_eq!(view["wakeDisplay"]["remainingMs"], 0);
        assert_eq!(view["operation"]["code"], "display_unconfirmed");
        assert_eq!(view["operation"]["settledAt"], 20);
        assert!(view["operation"].get("target").is_none());
        assert!(!view.to_string().contains("synthetic-private-value"));
        assert!(health(&RuntimeState::default())["operation"].is_null());
    }

    #[test]
    fn event_log_records_only_sanitized_transitions_and_detects_band_restart_across_gaps() {
        let mut log = DiagnosticEventLog::new(4);
        let mut state = RuntimeState {
            connection: Connection::Connected,
            ack: Some(BandAck {
                fields: serde_json::from_value(json!({
                    "mode": "working",
                    "received": 10,
                    "pageLifecycle": {"createdAt": 1000, "created": 1, "destroyed": 0, "visible": 1},
                    "drawing": {"frames": 50},
                    "private": "synthetic-private-value"
                }))
                .unwrap(),
                ..Default::default()
            }),
            ..Default::default()
        };
        state.fields.insert(
            "agent".into(),
            json!({"state": "working", "activeSessions": 4, "private": "synthetic-private-value"}),
        );
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 0, "pingTimeouts": 0,
                "phase": "connected", "recoveryLayer": "none",
                "channelLifecycle": {"closes": 0, "errors": 0, "sendFailures": 0}
            }),
        );

        let first = log
            .record(&state, 100)
            .expect("initial active session recorded");
        assert_eq!(first["activeSessions"], 4);
        assert_eq!(first["mode"], "working");
        assert_eq!(first["pageCreatedAt"], 1000);
        assert!(!first.to_string().contains("synthetic-private-value"));

        // Steady-state heartbeats with only received/frames advancing must not spam the log.
        state
            .ack
            .as_mut()
            .unwrap()
            .fields
            .insert("received".into(), json!(11));
        assert!(log.record(&state, 102).is_none());

        // Disconnect clears ack temporarily, then reconnect receives a brand-new band createdAt.
        state.connection = Connection::Retrying;
        state.ack = None;
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 1, "launches": 1, "ackTimeouts": 0, "pingTimeouts": 0,
                "phase": "transport_closed", "lastCode": "bluetooth_link_closed", "exitCode": 1,
                "recoveryLayer": "transport"
            }),
        );
        let drop_event = log.record(&state, 200).expect("disconnect recorded");
        assert_eq!(drop_event["lastCode"], "bluetooth_link_closed");
        assert_eq!(drop_event["exitCode"], 1);
        assert_eq!(drop_event["activeSessions"], 4);

        state.connection = Connection::Connected;
        state.ack = Some(BandAck {
            fields: serde_json::from_value(json!({
                "mode": "working",
                "received": 1,
                "pageLifecycle": {"createdAt": 2000, "created": 1, "destroyed": 0, "visible": 1},
                "drawing": {"frames": 5}
            }))
            .unwrap(),
            ..Default::default()
        });
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 2, "closes": 1, "launches": 2, "ackTimeouts": 0, "pingTimeouts": 0,
                "phase": "connected", "recoveryLayer": "none"
            }),
        );
        let restart_event = log.record(&state, 300).expect("restart recorded");
        let events = restart_event["events"].as_array().unwrap();
        assert!(events.iter().any(|e| e == "band_page_restarted"));
        assert_eq!(restart_event["prevPageCreatedAt"], 1000);
        assert_eq!(restart_event["pageCreatedAt"], 2000);

        // Ring buffer stays bounded to limit and persists across reload with createdAt continuity.
        for step in 0..5 {
            state.ack.as_mut().unwrap().fields.insert(
                "pageLifecycle".into(),
                json!({"createdAt": 2000, "created": 1, "destroyed": 0, "visible": step % 2}),
            );
            log.record(&state, 400 + step);
        }
        assert_eq!(log.entries.len(), 4);

        let dir = std::env::temp_dir().join(format!("buddy-events-test-{}", std::process::id()));
        let path = dir.join("events.jsonl");
        vault::write_with(&path, &log.to_bytes(), false).unwrap();
        let mut reloaded = DiagnosticEventLog::load(&path);
        assert_eq!(reloaded.entries.len(), 4);
        state.ack.as_mut().unwrap().fields.insert(
            "pageLifecycle".into(),
            json!({"createdAt": 3000, "created": 1, "destroyed": 0, "visible": 1}),
        );
        let post_reload = reloaded
            .record(&state, 500)
            .expect("restart detected after reload");
        assert!(
            post_reload["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e == "band_page_restarted")
        );
        assert_eq!(post_reload["prevPageCreatedAt"], 2000);
        assert_eq!(post_reload["pageCreatedAt"], 3000);
        let _ = vault::delete(&path);
        let _ = std::fs::remove_dir(dir);
    }

    #[test]
    fn event_log_baselines_historical_channel_counters_records_channel_errors_and_suppresses_stale_last_code()
     {
        let mut log = DiagnosticEventLog::new(10);
        // Initial disconnected frame initializes watermark before any ACK arrives.
        assert!(log.record(&RuntimeState::default(), 10).is_none());

        // First ACK carrying historical channel counters must not fire false channel_close/send_failure events.
        let mut state = RuntimeState {
            connection: Connection::Connected,
            ack: Some(BandAck {
                fields: serde_json::from_value(json!({
                    "mode": "idle",
                    "received": 605,
                    "pageLifecycle": {"createdAt": 1000, "created": 1, "destroyed": 0, "visible": 1},
                    "drawing": {"frames": 100}
                }))
                .unwrap(),
                ..Default::default()
            }),
            ..Default::default()
        };
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 0, "pingTimeouts": 0,
                "phase": "connected", "lastCode": "ack_timeout", "recoveryLayer": "none",
                "channelLifecycle": {"closes": 2, "errors": 1, "sendFailures": 3}
            }),
        );
        let first = log.record(&state, 20).expect("connection event recorded");
        let first_events = first["events"].as_array().unwrap();
        assert!(!first_events.iter().any(|e| e == "channel_close"));
        assert!(!first_events.iter().any(|e| e == "channel_error"));
        assert!(!first_events.iter().any(|e| e == "channel_send_failure"));

        // A real subsequent channel error increment records channel_error and channelErrors.
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 0, "pingTimeouts": 0,
                "phase": "connected", "lastCode": "ack_timeout", "recoveryLayer": "none",
                "channelLifecycle": {"closes": 2, "errors": 2, "sendFailures": 3}
            }),
        );
        let err_event = log
            .record(&state, 30)
            .expect("channel error increment recorded");
        assert!(
            err_event["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e == "channel_error")
        );
        assert_eq!(err_event["channelErrors"], 2);

        // Healthy band_hide while connected must not repeat a stale historical lastCode.
        state.ack.as_mut().unwrap().fields.insert(
            "pageLifecycle".into(),
            json!({"createdAt": 1000, "created": 1, "destroyed": 0, "visible": 0}),
        );
        let hide_event = log.record(&state, 40).expect("band_hide recorded");
        assert!(
            hide_event["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e == "band_hide")
        );
        assert!(hide_event.get("lastCode").is_none());
    }

    #[test]
    fn event_log_suppresses_repetitive_idle_standby_churn_and_records_page_recycles() {
        let mut log = DiagnosticEventLog::new(20);
        let mut state = RuntimeState {
            connection: Connection::Connected,
            ..Default::default()
        };
        state.fields.insert(
            "agent".into(),
            json!({"activeSessions": 0, "state": "idle"}),
        );
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 0, "pingTimeouts": 0,
                "pageRecycles": 0, "phase": "connected", "lastCode": "ack_timeout", "recoveryLayer": "none"
            }),
        );
        assert!(log.record(&state, 10).is_some());

        // Healthy waiting transition while phase is still connected must not echo stale lastCode.
        state.connection = Connection::Waiting;
        let wait_event = log.record(&state, 15).expect("waiting transition recorded");
        assert!(wait_event.get("lastCode").is_none());

        // Proactive page recycle records page_recycle without stale lastCode.
        state.connection = Connection::Standby;
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 0, "pingTimeouts": 0,
                "pageRecycles": 1, "phase": "page_recycled", "lastCode": "ack_timeout", "recoveryLayer": "none"
            }),
        );
        let recycle = log.record(&state, 20).expect("page_recycle recorded");
        assert!(
            recycle["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e == "page_recycle")
        );
        assert_eq!(recycle["pageRecycles"], 1);
        assert!(recycle.get("lastCode").is_none());

        // Initial ack_timeout + first link_alive in standby are recorded; repeated idle cycles are suppressed.
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 1, "pingTimeouts": 0,
                "pageRecycles": 1, "phase": "buddy_unresponsive", "lastCode": "ack_timeout", "recoveryLayer": "link"
            }),
        );
        assert!(log.record(&state, 30).is_some());
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 1, "pingTimeouts": 0,
                "pageRecycles": 1, "phase": "link_alive", "lastCode": "ack_timeout", "recoveryLayer": "application"
            }),
        );
        let first_alive = log.record(&state, 32).expect("first link_alive recorded");
        assert_eq!(first_alive["phase"], "link_alive");

        for i in 2..=6 {
            state.fields.insert(
                "diagnostics".into(),
                json!({
                    "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": i, "pingTimeouts": 0,
                    "pageRecycles": 1, "phase": "buddy_unresponsive", "lastCode": "ack_timeout", "recoveryLayer": "link"
                }),
            );
            assert!(log.record(&state, 35 + i * 10).is_none());
            state.fields.insert(
                "diagnostics".into(),
                json!({
                    "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": i, "pingTimeouts": 0,
                    "pageRecycles": 1, "phase": "link_alive", "lastCode": "ack_timeout", "recoveryLayer": "application"
                }),
            );
            assert!(log.record(&state, 37 + i * 10).is_none());
        }

        // A real link_failed in idle standby is never suppressed, and subsequent link_alive recovery is recorded once.
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 6, "pingTimeouts": 0,
                "pageRecycles": 1, "phase": "link_failed", "lastCode": "ping_failed", "recoveryLayer": "link"
            }),
        );
        let failed = log.record(&state, 200).expect("link_failed recorded");
        assert_eq!(failed["lastCode"], "ping_failed");
        assert_eq!(failed["ackTimeouts"], 6);
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 7, "pingTimeouts": 0,
                "pageRecycles": 1, "phase": "buddy_unresponsive", "lastCode": "ack_timeout", "recoveryLayer": "link"
            }),
        );
        assert!(log.record(&state, 205).is_some());
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 7, "pingTimeouts": 0,
                "pageRecycles": 1, "phase": "link_alive", "lastCode": "ack_timeout", "recoveryLayer": "application"
            }),
        );
        let recovered_alive = log
            .record(&state, 207)
            .expect("first link_alive after link_failed recorded");
        assert_eq!(recovered_alive["phase"], "link_alive");

        // An ack_timeout while an AI session is active is never suppressed.
        state.fields.insert(
            "agent".into(),
            json!({"activeSessions": 1, "state": "working"}),
        );
        state.fields.insert(
            "diagnostics".into(),
            json!({
                "starts": 1, "closes": 0, "launches": 1, "ackTimeouts": 8, "pingTimeouts": 0,
                "pageRecycles": 1, "phase": "buddy_unresponsive", "lastCode": "ack_timeout", "recoveryLayer": "link"
            }),
        );
        let active_to = log.record(&state, 210).expect("active timeout recorded");
        assert_eq!(active_to["activeSessions"], 1);
        assert_eq!(active_to["ackTimeouts"], 8);
    }
}
