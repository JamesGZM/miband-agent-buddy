# Local AI integration

**English** · [简体中文](../../zh-CN/development/hooks.md) · [繁體中文](../../zh-TW/development/hooks.md)

## Bundled CLI

For new integrations, copy the generic request from the installed App's **AI integration** page. It copies the complete integration guide and identifies MiBand Agent Buddy by application name/identity, without document links or installation paths. The setup AI resolves the verified installed application through the host or OS application registry, never by guessing or scanning the home directory. The setup AI independently chooses verified host lifecycle triggers that invoke the bundled CLI; users do not select a model/platform. Buddy bundles Node and all integration source, so no checkout, npm or external runtime is required. Never scan the home directory to discover a checkout.

New setup requests user-wide automatic reporting across local projects, new main conversations and later turns. The mechanism is host-dependent; Hooks are one option, not a prerequisite. Do not silently substitute project scope or finish after a CLI test. Complete feasible persistent configuration, then distinguish native activation and real different-project/later-turn verification from transport readiness. A minimal adapter may translate metadata when necessary, but do not build another installer by default or depend on the setup project or another App's private runtime. Prefer supported background observation with bounded, ordered delivery; 300ms bounds ingress only, not the full callback. Required synchronous handlers keep minimal bounded acceptance/handoff and preserve native behavior.

The desktop executable accepts `--buddy-cli guide`, `--buddy-cli status`, `--buddy-cli report` before desktop startup. The [bundled guide](../../../services/runtime/integration-guide.md) defines the shared anonymous source/session/run/seq/state contract. CLI submits to one existing runtime. Its loopback ingress is private implementation detail, not another public integration API.

Local ingress has a 300ms deadline. Hosts bound command launch and serialize each conversation; independent conversations may invoke CLI concurrently without unbounded process queues. Client scheduling/startup adds latency. No path waits for Bluetooth or band ACK. Failure must not block original work or trigger repeated retries. Per-conversation watermarks reject delayed runs, duplicate sequences and reopening terminal runs. Source identities isolate concurrent clients; generic watermarks are bounded to 128 until reset/restart. Native Hooks and generic reporting must not double-count the same conversation. Model-only reporting may miss cancellation; configure only question reminders with real resolution signals. See [ADR-016](../architecture/ADR-016-bundled-integration.md).

The remaining sections summarize the universal contract, reminder rules, privacy guarantees and nonblocking observation boundaries. All legacy per-host hook senders and source installers have been retired.

## Universal status contract

Invoke the verified installed application with `--buddy-cli`:

- `guide`: prints the bundled [integration guide](../../../services/runtime/integration-guide.md).
- `status`: returns aggregate runtime activity (`source: "buddy-activity"`, `scope: "aggregate"`, `activeSessions`, `sessionCounts`, `eventCount`, `lastEventAt`).
- `report`: submits an anonymous transition with `--source`, `--session`, `--run`, `--seq` and `--state`.

| State | Meaning |
| --- | --- |
| `thinking` | Beginning or resuming reasoning |
| `working` | Performing work such as tools or commands |
| `needs_user` | Real pending approval or input request with a reliable resolution lifecycle |
| `completed` | Execution finished successfully (brief completion display, then idle) |
| `cancelled` | Execution was interrupted or invalidated (idle; no completion vibration) |
| `failed` | Execution ended unsuccessfully (idle; no completion vibration) |

Each independent main conversation uses one stable anonymous `source` + `session` pair across turns, advancing `run` for each new execution and `seq` within a run. Subagents, delegated tasks and background child work belong to their parent logical task (one task on the band, not separate tasks): while a parent pauses waiting for live child work, keep its `session` and `run` active as `working` rather than emitting `completed`, roll child `needs_user` states up onto the parent `session` where observable, and emit `completed` once only after the final parent turn and all live child work finish. Prefer orchestrator-level thread callbacks when available; if only single-turn inner-provider callbacks exist, report async-child waiting as a limitation. During context handoff, compaction or provider fallback where the host switches to a new conversation identifier without delivering a terminal event for the old one, pass optional `--replaces <previous-session>` (and `--replaces-source <previous-source>` if the source also changed) so Buddy atomically retires the superseded session and blocks late packets from creating a duplicate task.

## Needs-user reminder selection

`needs_user` is Buddy's normalized **needs user** reminder: the whole outer ring turns yellow, even with multiple tasks. It does not answer or authorize anything. Resumption restores the ordinary task palette and retains host task counts. No extra icon or question text is shown.

The setup agent chooses optional approval/question integration from the host's real capabilities; copying the guide alone does not make all AI questions observable. Do not invent event names or tool matchers, inspect transcripts, or require the model to remember manual notifications each turn.

| Route | Requirement and clearing rule |
| --- | --- |
| Native approval | Map only verified host approval callbacks to `needs_user`; normal same-session resumption (`thinking`/`working`) or terminal states clear attention. Buddy emits no permission decision. |
| Optional blocking question | Verify a real start and answer/cancel lifecycle, and that the session cannot emit unrelated activity while waiting. Reuse the same `source`/`session` identity and existing reminder/resumption states. |
| Optional nonblocking question | A tool returning is submission, not an answer. Leave mapping disabled unless the host/adapter owns pending-request aggregation, real resolution/cancel/invalidation callbacks, and serialized reporting until the last request closes. |
| No reliable lifecycle | Keep activity reporting and explicitly report question reminders as unsupported/unverified. |

## Source compatibility command

The checkout-specific installers and legacy per-host hook senders have been retired. New setup uses the App's full setup instructions and lets the setup AI establish a verified host lifecycle trigger with bundled CLI delivery.

The existing npm command is retained as a read-only guide alias:

```sh
npm run hooks:install
```

It prints the bundled integration guide. It does not install, upgrade, remove or grant trust to any host Hooks; old provider/scope/uninstall flags are unsupported. When cleaning up an older host configuration, inspect the actual host settings and remove only the previous Buddy entries with a private backup, preserving other settings and later edits. Never restore an old whole-file backup over current settings. Host trust/loading and real automatic events must be verified separately from configuration.

## Privacy and multiple agents

Only anonymous hashed identities, numeric `run`/`seq` watermarks and enumerated states cross the private local ingress (`127.0.0.1:10731/internal/buddy-activity`). Prompts, tool arguments, transcripts and credentials are never forwarded or logged. The receiver rejects browser-origin requests, bounds request size, and stores state only in memory. CLI delivery fails open with a machine-readable receipt within a bounded deadline and never makes a tool permission decision.

Independent main conversations aggregate by urgency: needs user, working, thinking, complete, idle. `agent.activeSessions` counts active tasks; additive `agent.sessionCounts` splits `thinking`, `working` and `attention`. A task finishing or closing cannot clear another active task. Active sessions remain until a terminal state, atomic handoff replacement (`--replaces`), or explicit reset (**Settings → Clear activity**), and become stale after 15 minutes without events. Diagnostic `freshActiveSessions` and `staleSessions` split those active tasks by event age; stale status is a warning, not an idle or completion inference, and active display hold continues until terminal/reset. A new event refreshes the session. Disconnect/pause retains the band's bounded watchdog release. The session store retains at most 128 sessions. Always send terminal states from custom adapters, including on cancellation.

## Nonblocking observation

Prefer the host's verified background/observational execution mode where supported, while preserving per-conversation event order at the host boundary. The bundled CLI enforces a 300ms local ingress deadline and never waits for Bluetooth, screen wake or band ACK. Process startup and host scheduling add latency, so bound the complete callback path at the host/adapter boundary and preserve native non-veto responses on any required synchronous callback.

Terminal states (`completed`, `cancelled`, `failed`) must survive cancellation of background callbacks: retain unacknowledged endings under their original `source`/`session`/`run`/`seq` tuple until an `accepted` or `ignored` runtime receipt arrives, and use bounded synchronous submission or verified host handoff where background work can be cancelled on teardown. Continue original AI work on any reporting error without polling or endless retries.
