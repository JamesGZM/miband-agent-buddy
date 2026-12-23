import wire from '../../../../packages/buddy-shared/protocol/runtime.js';
import activityRing from '../../../../packages/buddy-shared/presentation/activity-ring.js';
import snapshotProtocol from '../../../../packages/buddy-shared/protocol/snapshot.js';

const { matchesAck } = snapshotProtocol;

// --- Unified pure runtime core helpers (activity, wake, completion, package, battery, ack) ---

const ACTIVITY_MODES = { thinking: 'thinking', working: 'working', needs_user: 'attention', completed: 'complete', cancelled: 'idle', failed: 'idle' };
const ACTIVITY_ENDED = new Set(['completed', 'cancelled', 'failed']);
const ACTIVE_MODES = new Set(['thinking', 'working', 'attention']);
const STALE_AFTER = 15 * 60 * 1000;

export function createActivityTracker({ now = Date.now, onEvent = () => {}, capacity = 128, rate = 30 } = {}) {
  const sessions = new Map();
  let lastEventAt = null, eventCount = 0;

  function evictSuperseded() {
    for (const [id, item] of sessions) {
      if (item.superseded) { sessions.delete(id); return true; }
    }
    return false;
  }

  // Universal CLI activity ingress with ordered run/seq watermarks and atomic context handoff.
  function report(value) {
    if (!value || typeof value.session !== 'string' || value.session.length !== 64 ||
        !/^[a-f0-9]{64}$/.test(value.session) || !Object.hasOwn(ACTIVITY_MODES, value.state) ||
        !Number.isSafeInteger(value.run) || value.run < 1 || !Number.isSafeInteger(value.seq) || value.seq < 1 ||
        (value.replaces !== undefined && (typeof value.replaces !== 'string' || !/^[a-f0-9]{64}$/.test(value.replaces)))) {
      return { accepted: false, code: 'invalid_activity' };
    }
    const old = sessions.get(value.session), at = now();
    if (old?.superseded) return { accepted: false, code: 'ignored' };
    if (old && (value.run < old.run || (value.run === old.run && (value.seq <= old.seq || ACTIVITY_ENDED.has(old.state))))) {
      return { accepted: false, code: 'ignored' };
    }
    const count = old && at - old.windowAt < 1000 ? old.count + 1 : 1;
    // Endings may pass the activity rate limit so busy senders can still close.
    if (count > rate && (!ACTIVITY_ENDED.has(value.state) || count > rate + 1)) {
      return { accepted: false, code: 'rate_limited' };
    }
    const replaces = value.replaces && value.replaces !== value.session ? value.replaces : null;
    const replacing = replaces ? sessions.get(replaces) : null;
    if (!old && sessions.size >= capacity && !replacing && !evictSuperseded()) {
      return { accepted: false, code: 'capacity' };
    }
    let cancelEvent = null;
    if (replaces) {
      if (replacing) {
        if (ACTIVE_MODES.has(replacing.mode)) {
          cancelEvent = { state: 'cancelled', session: replaces, at, run: replacing.run, seq: replacing.seq, runStart: false };
        }
        if (!old && sessions.size >= capacity) {
          sessions.delete(replaces);
        } else {
          sessions.set(replaces, { ...replacing, at, mode: 'idle', state: 'cancelled', superseded: true });
        }
      } else if ((old ? sessions.size : sessions.size + 1) < capacity) {
        sessions.set(replaces, { at, mode: 'idle', state: 'cancelled', superseded: true, run: 0, seq: 0, windowAt: at, count: 0 });
      }
    }
    const runStart = !old || value.run > old.run;
    const event = { state: value.state, session: value.session, at, run: value.run, seq: value.seq, runStart };
    sessions.set(value.session, {
      at, mode: ACTIVITY_MODES[value.state],
      run: value.run, seq: value.seq, state: value.state, windowAt: count === 1 ? at : old.windowAt, count,
    });
    lastEventAt = at; eventCount++;
    if (cancelEvent) onEvent(cancelEvent, replacing);
    onEvent(event, old);
    return { accepted: true, code: 'accepted' };
  }

  function status() {
    const at = now();
    let selected = null;
    const rank = { attention: 4, working: 3, thinking: 2, complete: 1, idle: 0 };
    for (const [id, item] of sessions) {
      if (at - item.at > STALE_AFTER && !ACTIVE_MODES.has(item.mode)) { sessions.delete(id); continue; }
      const mode = item.mode === 'complete' && at - item.at > 4000 ? 'idle' : item.mode;
      if (!selected || rank[mode] > rank[selected.state] || (rank[mode] === rank[selected.state] && item.at > selected.at)) {
        selected = { state: mode, at: item.at, stale: at - item.at > STALE_AFTER };
      }
    }
    const sessionCounts = { thinking: 0, working: 0, attention: 0 };
    let freshActiveSessions = 0, staleSessions = 0;
    for (const item of sessions.values()) {
      if (Object.hasOwn(sessionCounts, item.mode)) {
        sessionCounts[item.mode]++;
        if (at - item.at > STALE_AFTER) staleSessions++; else freshActiveSessions++;
      }
    }
    return {
      connected: lastEventAt !== null, state: selected?.state ?? 'idle', source: 'buddy-activity', scope: 'aggregate',
      stale: staleSessions > 0, lastEventAt, eventCount,
      activeSessions: freshActiveSessions + staleSessions, freshActiveSessions, staleSessions, sessionCounts,
    };
  }

  function reset() { sessions.clear(); }
  return { report, status, reset };
}

// Events and bounded recovery evidence, never elapsed task time or metrics, request a wake.
export function createWakePolicy({ now = Date.now, cooldown = 10000, ttl = 60000 } = {}) {
  let pending = null, lastLaunch = -Infinity;
  return {
    observe(event, previous, { coalesce = false } = {}) {
      let reason = null, mode = null;
      if (event.runStart && (event.state === 'thinking' || event.state === 'working')) { reason = 'start'; mode = event.state; }
      if (event.state === 'needs_user' && previous?.mode !== 'attention') { reason = 'attention'; mode = 'attention'; }
      if (event.state === 'completed' && (!previous || ACTIVE_MODES.has(previous.mode))) { reason = 'complete'; mode = 'complete'; }
      if (pending?.session === event.session && ACTIVITY_ENDED.has(event.state)) pending = null;
      if (pending?.session === event.session && pending.reason === 'attention' && (event.state === 'thinking' || event.state === 'working')) pending = null;
      if (coalesce) return;
      if (reason && !(pending?.user && now() - pending.at <= ttl)) {
        const next = { session: event.session, reason, mode, at: now() };
        if (!pending || now() - pending.at > ttl || pending.session === event.session || pending.reason !== 'attention' || reason === 'attention') pending = next;
      }
    },
    requestConnection(reason = 'connection') {
      if (!pending || now() - pending.at > ttl) pending = { reason, mode: 'idle', at: now() };
    },
    clearConnection(reason) { if (pending?.reason === reason && !pending.user && !pending.session) pending = null; },
    requestUser(kind, operation) { pending = { reason: 'user', kind, operation, mode: null, user: true, at: now() }; },
    take(enabled) {
      if (!enabled) { pending = null; return null; }
      if (pending && now() - pending.at > ttl) pending = null;
      if (!pending || (!pending.user && now() - lastLaunch < cooldown)) return null;
      const next = pending; pending = null; lastLaunch = now(); return next;
    },
    clear() { pending = null; },
    clearEvents() { if (pending?.session) pending = null; },
  };
}

export function createCompletionQueue({ now, makeId }) {
  const TERMINAL = new Set(['accepted', 'error']);
  const TTL = 60000, LIMIT = 128;
  let waiting = [], flight = null;
  function expire() {
    const at = now();
    waiting = waiting.filter(time => at >= time && at - time < TTL);
    if (flight && (at < flight.at || at - flight.at >= TTL)) flight = null;
  }
  return {
    observe(event, previous, enabled) {
      expire();
      if (enabled && event.state === 'completed' && ACTIVE_MODES.has(previous?.mode) &&
          waiting.length + (flight?.count || 0) < LIMIT) waiting.push(now());
    },
    plan(supported) {
      expire();
      if (!supported) return null;
      if (!flight && waiting.length) { flight = { id: makeId(), count: waiting.length, at: waiting[0] }; waiting = []; }
      return flight ? { id: flight.id, count: flight.count } : null;
    },
    acknowledge(receipt) {
      if (flight && receipt?.id === flight.id && TERMINAL.has(receipt.status)) flight = null;
    },
    hasPending() {
      expire();
      return !!(flight || waiting.length);
    },
    clear() { waiting = []; flight = null; },
  };
}

export function createBatteryAlert() {
  let low = false, sequence = 0;
  return {
    observe(percent) {
      if (!Number.isInteger(percent) || percent < 0 || percent > 100) return;
      if (percent < 20) { if (!low) sequence++; low = true; } else low = false;
    },
    reset() { low = false; },
    snapshot() { return { active: low, sequence }; },
  };
}

export function initialBuddyState(available = null) {
  return {
    status: 'unknown', installed: null, installedVersionCode: null, installedVersion: null,
    availableVersion: available?.versionName ?? null, availableVersionCode: available?.versionCode ?? null,
    checkedAt: null, error: null,
  };
}

function installedStatus(previous, versionCode, versionName) {
  const matchesBundled = typeof versionName === 'string' && versionName.length > 0 && versionName === previous.availableVersion;
  if (Number.isInteger(versionCode) && Number.isInteger(previous.availableVersionCode)) {
    if (versionCode > previous.availableVersionCode) return 'newer';
    if (versionCode === previous.availableVersionCode || matchesBundled) return 'current';
    return 'update_available';
  }
  return matchesBundled ? 'current' : 'installed';
}

export function checkedBuddyState(previous, { installed, versionCode }, at) {
  const installedVersion = installed && previous.installedVersionCode === versionCode ? previous.installedVersion : null;
  const status = installed ? installedStatus(previous, versionCode, installedVersion) : 'not_installed';
  return { ...previous, installed, installedVersionCode: installed ? versionCode ?? null : null, installedVersion, status, checkedAt: at, error: null };
}

export function acknowledgedBuddyState(previous, versionName) {
  if (typeof versionName !== 'string' || !versionName.length) {
    return { ...previous, installed: true, status: ['unknown', 'not_installed'].includes(previous.status) ? 'installed' : previous.status };
  }
  const status = ['checking', 'installing'].includes(previous.status) ? previous.status
    : installedStatus(previous, previous.installedVersionCode, versionName);
  return { ...previous, installed: true, installedVersion: versionName, status, error: null };
}

export function confirmedSettings(ack, settings) {
  return ack?.settingsApplied === true && ack.buddyTheme === settings.buddyTheme && ack.settingsRevision === settings.revision;
}
export function acceptAck(ack, pending) { return !!pending && matchesAck(ack, pending); }
export function reconnectDelay(attempt) { return attempt > 8 ? null : Math.min(30000, 1000 * 2 ** attempt); }
export function canRetryTransportError(code) { return code !== 'auth_rejected' && code !== 'conflict'; }
export function channelEvidence(ack) {
  const value = ack?.capabilities?.channelLifecycle === true ? ack.channelLifecycle : null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = {};
  for (const key of ['opens', 'closes', 'errors', 'sendFailures', 'replays', 'readyChecks', 'openedAt', 'closedAt', 'firstAt']) {
    if (Number.isSafeInteger(value[key]) && value[key] >= 0) result[key] = value[key];
  }
  if (['unknown', 'open', 'closed'].includes(value.state)) result.state = value.state;
  if (['closed', 'error', 'send_failed', 'ready_timeout', 'ready_closed', 'ready_failed'].includes(value.firstReason)) result.firstReason = value.firstReason;
  if (Number.isInteger(value.firstCode) && value.firstCode >= 0 && value.firstCode <= 65535) result.firstCode = value.firstCode;
  for (const key of ['readySupported', 'reconnected']) if (typeof value[key] === 'boolean') result[key] = value[key];
  return result;
}

export const DEFAULT_TIMINGS = Object.freeze({
  sample: 2000, ack: 8000, probe: 30000, probeMax: 300000, connect: 55000,
  wake: 15000, launch: 1000, failedSend: 10000, install: 310000,
  cooldown: 10000, ttl: 60000, operation: 25000, device: 300000, battery: 5000, batterySteady: 30000,
  hiddenIdle: 8000, activeSteady: 24000, steadyStale: 60000,
  recycleReceived: 200, recycleFrames: 20000, recycleIdleDelay: 15000,
  recycleActiveReceived: 450, recycleActiveFrames: 40000,
  recycleExit: 3000, recycleSettle: 8000, recycleCooldown: 300000,
  buddy: 30000, probeRetry: 5000, charging: 2000,
});
function petDeliveryKey(p) {
  return JSON.stringify([
    p.mode, p.character, p.buddyTheme, p.settingsRevision, p.keepScreen,
    p.activityHoldMs ?? null, p.idleHoldMs ?? null, p.activityRing ?? null, p.sessionCounts ?? null,
    p.bandAutoBrightness ?? null, p.bandBrightness ?? null, p.buddyFps ?? null, p.powerSaving ?? null,
    p.completionVibration ?? null, p.completionVibrationMode ?? null,
  ]);
}
const COMPACT_ACK_STICKY = [
  'appVersion', 'capabilities', 'exitReady', 'pageLifecycle', 'keepDiagnostics',
  'channelLifecycle', 'brightness', 'powerSaving', 'buddyFps', 'bandBrightness',
  'bandAutoBrightness', 'completionVibration', 'completionVibrationMode',
];
function mergeCompactAck(ack, previous) {
  if (!previous || previous.session !== ack.session || previous.capabilities?.compactAck !== true) return ack;
  const merged = { ...ack };
  for (const key of COMPACT_ACK_STICKY) {
    if (merged[key] === undefined && previous[key] !== undefined) merged[key] = previous[key];
  }
  if (merged.drawing && previous.drawing?.capabilities && merged.drawing.capabilities === undefined) {
    merged.drawing = { ...merged.drawing, capabilities: previous.drawing.capabilities };
  }
  return merged;
}
export function installationTimeout(sizeBytes) {
  if (!Number.isInteger(sizeBytes) || sizeBytes < 0 || sizeBytes >= 16 * 1024 * 1024) return DEFAULT_TIMINGS.install;
  // Match native install_timeout, with ten seconds to receive its final result.
  return (Math.max(300, Math.min(900, 120 + Math.ceil(sizeBytes / (12 * 1024)))) + 10) * 1000;
}
const LEGACY_WAKE_HOLD_MS = 30000;
const MAX_WAKE_HOLD_MS = 1800000;
const LEGACY_ACTIVITY_HOLD_MS = 15000;
const ACTIVITY_HOLD_MS = snapshotProtocol.MAX_ACTIVITY_HOLD_MS;
const RESPONSE_RECOVERY = 'activity_unresponsive';
const PREPARE_RECOVERY = 'activity_prepare_retry';
const PAGE_RECYCLE_WAKE = 'page_recycle';
const LINK_READY = ["connected", "waiting", "standby"];
const OPERATION_ACTIVE = ["waking", "applying"];

/**
 * One selected band and one in-flight snapshot. All platform effects are injected.
 * Transport handles implement start(credentials), write(command), kill(), stop().
 * Factory creation/import is inert; start owns sampling, stop releases all work.
 */
export function createRuntime({createTransport, sample, makeId, packagePath, bandPackage = null,
  now = Date.now, schedule = setTimeout, cancel = clearTimeout,
  emit = () => {}, timings: overrides = {}}) {
  const timings = {...DEFAULT_TIMINGS, install: installationTimeout(bandPackage?.sizeBytes), ...overrides};
  let timer = null, connectionDeadline = null, closing = false, started = false;
  let sampleFlight = null, sampleValue = null, sampleAt = null;
  const diagnostics = {starts:0,closes:0,launches:0,snapshotWakes:0,ackTimeouts:0,pingTimeouts:0,pageRecycles:0,phase:'idle',lastCode:null,exitCode:null,signal:null,firstAnomaly:null,recoveryLayer:'none'};
  const diagnosticCodes = ['auth_rejected','timeout','operation_failed','event_lagged','event_closed','transfer_session_reset','transfer_send_timeout','transfer_ack_timeout','transfer','app_missing','app_query_failed','app_sync_failed','app_launch_failed','bluetooth_open_failed','bluetooth_link_closed'];
  function diagnose(phase, code) {
    diagnostics.phase = phase; diagnostics.at = now();
    if (code) diagnostics.lastCode = code;
  }
  function anomaly(layer,code,extra={}) {
    if(!diagnostics.firstAnomaly)diagnostics.firstAnomaly={at:now(),layer,code,transportStart:diagnostics.starts,...extra};
  }
  let commands = Promise.resolve(), stopping = null;
  const wakePolicy = createWakePolicy({now, cooldown: timings.cooldown, ttl: timings.ttl});
  const batteryAlert=createBatteryAlert();
  let batteryAt=0,batteryPolled=false,batteryDevice=null,chargingKnown=null,chargingTimer=null,probeFailures=0,buddyDisplayed=false,unresponsive=false;
  let lastSnapshotAt=0,lastAckedPetKey=null,pendingPetKey=null,syncRequested=false,standbyIdleProbes=0;
  let recycleExit=null,recycleTimer=null,recycleSettleTimer=null,recycleRetryTimer=null,recycledIdle=false,recycleRelaunch=false,recycleRelaunchRetries=0;
  let hiddenIdleSince=null,lastForegroundRecycleAt=null,lastRecycledPageAt=null;
  let responseRecoveryTimer=null,responseRecoveryAttempted=false;
  let prepareRecovery=null,deviceAfterWake=false;
  let reconnectWakeTimer=null,bridgeReconnect=false;
  const completions = createCompletionQueue({now,makeId});
  const agent = createActivityTracker({now,onEvent(event, previous) {
      if (desired && !paused && state.connection !== "installing") {
        wakePolicy.observe(event, previous, {coalesce:!!wakeFlight});
        if(wakeFlight && !wakeFlight.user)wakeFlight.mode=agent.status().state;
        completions.observe(event,previous,settings.completionVibration);
        if(agent.status().activeSessions>0){
          standbyIdleProbes=0;
        }
        if(agent.status().activeSessions===0){
          cancelResponseRecovery();
          if(ACTIVE_MODES.has(previous?.mode) && LINK_READY.includes(state.connection) &&
            (ACTIVE_MODES.has(state.ack?.mode) || state.ack?.wakeDisplay?.active===true)){
            // Push the active->idle transition promptly instead of waiting behind a 30 s standby probe backoff.
            retryAt=Math.min(retryAt,now());
            standbyIdleProbes=0;
            unresponsive=false;
          }
        }
      }
    }});
  let wakeFlight = null, wakeDeadline = null, pingDeadline = null, pingRequest = null, pingSequence = 0;
  let installExit=null,installStart=null;
  let operation = null, operationDeadline = null;
  let transport = null,
    credential = null,
    desired = false,
    failures = 0,
    retryTimer = null,
    deadline = null,
    installDeadline = null;
  let retryAt = 0, launchOnConnect = false;
  let capabilities = null, deviceAt = 0, buddyDeadline = null, buddyFromLaunch = false;
  let seq = 0,
    session = makeId(),
    pending = null,
    paused = false,
    metrics = null,
    settings = { buddyTheme: "chatgpt", revision: 0, keepScreen: false, wakeHoldMs: 20000, activityKeepAwake: false, powerSaving: false, buddyFps: 10, completionVibration: false, completionVibrationMode: 'short' };
  let state = {
    connection: "disconnected",
    ack: null,
    error: null,
    progress: null,
    installed: false,
    buddy: initialBuddyState(bandPackage),
  };
  const publish = () =>
    emit({
      event: "state",
      ...state,
      metrics,
      lowBattery:batteryAlert.snapshot(),
      agent: agent.status(),
      paused,
      settings,
      operation,
      diagnostics,
    });
  function clearProbe(){cancel(pingDeadline);pingDeadline=null;pingRequest=null;}
  function probeLink(){
    if(!transport||pingDeadline!==null||!desired)return;
    const owner=transport;
    diagnostics.recoveryLayer='link';
    const request=pingRequest='link-ping-'+(++pingSequence);
    pingDeadline=schedule(()=>failedProbe(owner,true,request),timings.ack);
    if(!owner.write({op:'ping',id:request}))failedProbe(owner,false,request);
  }
  function clearChargingRecovery(){cancel(chargingTimer);chargingTimer=null;}
  function clearResponseRecovery(){
    cancel(responseRecoveryTimer);responseRecoveryTimer=null;
    wakePolicy.clearConnection(RESPONSE_RECOVERY);
  }
  function clearPrepareRecovery(){
    prepareRecovery=null;
    wakePolicy.clearConnection(PREPARE_RECOVERY);
  }
  function clearReconnectWake(){cancel(reconnectWakeTimer);reconnectWakeTimer=null;}
  function activeDisplay(ack){
    return ack?.keepScreen==='on' && ack.wakeDisplay?.active===true && ack.pageLifecycle?.visible===1;
  }
  function activityHold(){
    const maximum=capabilities?.maxActivityHoldMs;
    return Number.isInteger(maximum) && maximum>=1000 ? Math.min(ACTIVITY_HOLD_MS,maximum) : LEGACY_ACTIVITY_HOLD_MS;
  }
  function cancelResponseRecovery(){
    clearResponseRecovery();
    clearPrepareRecovery();
    clearReconnectWake();
    if([RESPONSE_RECOVERY,PREPARE_RECOVERY].includes(wakeFlight?.reason)){
      state.wake={...state.wake,status:'cancelled'};
      clearWake();clearPending();
    }
  }
  function prepareRecoveryActive(){
    return prepareRecovery && prepareRecovery.owner===transport && now()<prepareRecovery.expiresAt &&
      desired && transport && !paused && settings.activityKeepAwake && agent.status().activeSessions>0 &&
      LINK_READY.includes(state.connection) && state.connection!=='connected';
  }
  function prepareRecoveryEligible(){
    // After reconnection no current-generation ACK exists yet. Fresh native
    // inventory plus a successful link probe is the required evidence instead.
    return prepareRecoveryActive() && prepareRecovery.remaining>0 &&
      state.buddy.installed===true && state.buddy.checkedAt!==null &&
      prepareRecovery.probedAt!==null && now()-prepareRecovery.probedAt<=timings.ack;
  }
  function rememberPrepareFailure(flight,code){
    if(flight?.user || !['app_query_failed','app_sync_failed'].includes(code))return;
    if(flight.reason===PREPARE_RECOVERY)return; // Retain the original budget and TTL.
    if(!paused && settings.activityKeepAwake && agent.status().activeSessions>0)
      prepareRecovery={owner:transport,remaining:2,expiresAt:now()+timings.ttl,probedAt:null};
  }
  function responseRecoveryEligible(){
    return desired && transport && !paused && settings.activityKeepAwake && agent.status().activeSessions>0 &&
      state.installed===true && capabilities?.activityHold===true && state.ack?.pageLifecycle?.visible===1 &&
      LINK_READY.includes(state.connection) && state.connection!=='connected';
  }
  function scheduleResponseRecovery(){
    if(responseRecoveryAttempted || responseRecoveryTimer!==null || wakeFlight || operationActive() || !responseRecoveryEligible())return;
    const owner=transport;
    // Let the retry snapshot answer first; a single lost ACK must not reopen Buddy.
    responseRecoveryTimer=schedule(()=>{
      responseRecoveryTimer=null;
      if(owner!==transport || wakeFlight || operationActive() || !responseRecoveryEligible())return;
      responseRecoveryAttempted=true;
      diagnostics.recoveryLayer='application';
      wakePolicy.requestConnection(RESPONSE_RECOVERY);launchPendingWake();
    },timings.sample);
  }
  function observeCharging(value){
    if(typeof value!=='boolean')return;
    const previous=chargingKnown;chargingKnown=value;
    if(!value){clearChargingRecovery();return;}
    if(previous!==false||paused||!settings.activityKeepAwake||agent.status().activeSessions===0||
      !transport||!LINK_READY.includes(state.connection)||!buddyDisplayed)return;
    const owner=transport;
    clearChargingRecovery();
    chargingTimer=schedule(()=>{
      chargingTimer=null;
      if(transport!==owner||!desired||paused||chargingKnown!==true||!settings.activityKeepAwake||agent.status().activeSessions===0)return;
      wakePolicy.requestConnection('charging_recovery');launchPendingWake();
    },timings.charging);
  }
  function failedProbe(owner,timedOut,request=pingRequest){
    if(owner!==transport||request===null||request!==pingRequest)return;
    clearProbe();probeFailures++;
    if(timedOut)diagnostics.pingTimeouts++;
    diagnose(timedOut?'link_timeout':'link_failed',timedOut?'ping_timeout':'ping_failed');
    anomaly('link',timedOut?'ping_timeout':'ping_failed');
    if(probeFailures>=2){diagnostics.recoveryLayer='transport';owner.kill();}
    else{retryAt=now()+timings.probeRetry;publish();}
  }
  function operationActive() {
    return OPERATION_ACTIVE.includes(operation?.status);
  }
  function negotiatedStaleMs() {
    const max = capabilities?.maxStaleMs;
    return Number.isInteger(max) && max >= 10000 ? Math.min(timings.steadyStale, max) : null;
  }
  function activeSteadyInterval(hasActivityHold) {
    const stale = negotiatedStaleMs();
    if (!stale || stale < timings.sample * 2 + timings.ack) return timings.sample;
    const cap = Math.min(timings.activeSteady, Math.max(timings.sample, stale - timings.ack * 2));
    if (!hasActivityHold) return cap;
    return Math.min(cap, Math.max(timings.sample, Math.floor(activityHold() / 2)));
  }
  function idleStandbyDelay() {
    if (standbyIdleProbes <= 1) return timings.probe;
    return Math.min(timings.probeMax, timings.probe * 2 ** Math.min(6, standbyIdleProbes - 1));
  }
  function deliveryRetry() {
    return !paused && settings.activityKeepAwake && agent.status().activeSessions > 0 ? timings.sample : idleStandbyDelay();
  }
  function configureKind(value) {
    if (value.buddyTheme !== undefined) return "theme";
    if (value.activityKeepAwake !== undefined) return "activity_keep_awake";
    if (value.bandAutoBrightness !== undefined) return "band_auto_brightness";
    if (value.bandBrightness !== undefined) return "band_brightness";
    if (value.buddyFps !== undefined) return "buddy_fps";
    if (value.powerSaving !== undefined) return "power_saving";
    if (value.completionVibration !== undefined) return "completion_vibration";
    if (value.completionVibrationMode !== undefined) return "completion_vibration_mode";
    return "wake_hold";
  }
  function settleOperation(status, code = null) {
    if (!operationActive()) return;
    cancel(operationDeadline); operationDeadline = null;
    operation = {...operation, status, code, settledAt: now()};
  }
  function ownsWake(flight) {
    return operationActive() && !!flight && flight.operation === operation.id;
  }
  function beginOperation(request, kind, target) {
    clearProbe();
    clearResponseRecovery();
    clearPrepareRecovery();
    clearReconnectWake();
    clearRecycleRetry();
    recycledIdle = false;
    standbyIdleProbes = 0;
    settleOperation("cancelled", "superseded");
    operation = {id: request, kind, status: "waking", code: null, at: now(), target};
    if (!transport || !desired || !LINK_READY.includes(state.connection)) settleOperation("failed", "not_connected");
    else {
      wakePolicy.requestUser(kind, request);
      operationDeadline = schedule(() => { settleOperation("failed", "timeout"); publish(); }, timings.operation);
      // The user's launch supersedes an event wake; snapshots still carry the agent mode.
      if (wakeFlight) clearWake();
      launchPendingWake();
    }
    publish();
  }
  function launchPendingWake() {
    if (!transport || !desired || (paused && !operationActive()) || wakeFlight || pingDeadline || recycleExit || recycleSettleTimer || !LINK_READY.includes(state.connection)) return;
    const wake = wakePolicy.take(true);
    if(wake?.reason===PREPARE_RECOVERY){
      if(!prepareRecoveryEligible())return;
      prepareRecovery.remaining--;
      prepareRecovery.probedAt=null;
    }
    if(wake?.reason===RESPONSE_RECOVERY && !responseRecoveryEligible())return;
    if (["activity_reconnect","charging_recovery"].includes(wake?.reason) && (paused || !settings.activityKeepAwake || agent.status().activeSessions === 0)) return;
    if (wake?.reason === PAGE_RECYCLE_WAKE && (paused || agent.status().activeSessions === 0 || state.installed === false)) return;
    if(wake?.reason==='charging_recovery'&&chargingKnown!==true)return;
    if (wake) launchWake(wake, !!wake.session && displayedBuddyIsFresh());
  }
  function displayedBuddyIsFresh() {
    const age=now()-state.lastAckAt;
    const steady=activeSteadyInterval(false);
    const freshWindow=state.ack?.page===0 && steady>timings.sample
      ? steady + timings.ack
      : timings.ack;
    return state.connection==='connected' && Number.isFinite(state.lastAckAt) && age>=0 && age<=freshWindow &&
      state.ack?.pageLifecycle?.visible===1 && state.ack.keepScreen==='on' &&
      Number.isFinite(state.ack.wakeDisplay?.remainingMs) && state.ack.wakeDisplay.remainingMs>age;
  }
  function wakeForPreference() {
    // Changing an option is a user action, not periodic permission to reopen Buddy.
    if (transport && desired && !paused && LINK_READY.includes(state.connection) && !operationActive())
      beginOperation("settings-" + makeId(), "wake", {});
  }
  // Older Buddy builds reject leases above 30 s; newer ones advertise their own limit.
  function wakeHold() {
    const max = capabilities?.maxWakeHoldMs;
    const limit = Number.isInteger(max) && max >= 1000 ? Math.min(max, MAX_WAKE_HOLD_MS) : LEGACY_WAKE_HOLD_MS;
    return Math.min(settings.wakeHoldMs ?? 20000, limit);
  }
  function supportsTheme(theme) {
    return theme == null || ["chatgpt", "claude"].includes(theme) || (Array.isArray(capabilities?.themes) && capabilities.themes.includes(theme));
  }
  function requestDevice() {
    if (!transport || !LINK_READY.includes(state.connection)) return;
    deviceAt = now();
    write({op: "device_status", id: "device-status"});
  }
  function clearBuddyCheck() {
    cancel(buddyDeadline); buddyDeadline = null; buddyFromLaunch = false;
  }
  function beginBuddyCheck() {
    state.buddy = {...state.buddy, status: "checking", error: null};
    buddyDeadline = schedule(() => {
      buddyDeadline = null; buddyFromLaunch = false;
      state.buddy = {...state.buddy, status: "error", error: "timeout"};
      publish();
    }, timings.buddy);
  }
  function requestBuddy() {
    if (!transport || !LINK_READY.includes(state.connection) || buddyDeadline !== null) return;
    beginBuddyCheck();
    write({op: "buddy_status", id: "buddy-status"});
    publish();
  }
  function missingBuddy() {
    clearBuddyCheck();
    clearRecycleRetry();
    state.installed = false;
    state.buddy = checkedBuddyState(state.buddy, {installed: false, versionCode: null}, now());
  }
  function clearWake() {
    cancel(wakeDeadline); wakeDeadline = null; wakeFlight = null;
  }
  function sendWakeLaunch(flight) {
    diagnostics.launches=Math.min(1000000,diagnostics.launches+1);
    write({op: "launch_buddy", id: flight.id});
  }
  function launchWake(event, inPlace = false) {
    recycledIdle = false;
    standbyIdleProbes = 0;
    clearReconnectWake();
    if(event.reason!==PAGE_RECYCLE_WAKE)clearRecycleRetry();
    if(event.reason!==RESPONSE_RECOVERY)clearResponseRecovery();
    if(event.reason!==PREPARE_RECOVERY)clearPrepareRecovery();
    clearPending();
    wakeFlight = { ...event, id: "wake-" + makeId(), queued: inPlace, inPlace };
    state.wake = { reason: event.reason, status: inPlace ? "awaiting_ack" : "sending", at: now() };
    if(inPlace)diagnostics.snapshotWakes=Math.min(1000000,diagnostics.snapshotWakes+1);
    else sendWakeLaunch(wakeFlight);
    const owner = transport;
    wakeDeadline = schedule(() => {
      const failed = wakeFlight;
      if(failed?.reason===PREPARE_RECOVERY)clearPrepareRecovery();
      const code = failed?.acknowledged ? "display_unconfirmed" : "no_response";
      state.wake = { ...state.wake, status: code === "no_response" ? "unconfirmed" : "display_unconfirmed" };
      if (ownsWake(failed)) settleOperation("failed", code);
      clearWake(); clearPending();
      state.connection = "standby";
      if (failed?.reason === PAGE_RECYCLE_WAKE && code === "no_response") handleFailedRecycleWake(owner, true);
      retryAt = now() + deliveryRetry();
      publish();
    }, timings.wake);
  }
  function clearInstallExit(){cancel(installStart);installStart=null;installExit=null;}
  function clearRecycleRetry(){
    cancel(recycleRetryTimer);recycleRetryTimer=null;
    recycleRelaunchRetries=0;
    wakePolicy.clearConnection(PAGE_RECYCLE_WAKE);
  }
  function scheduleRecycleRetry(owner){
    cancel(recycleRetryTimer);
    recycleRetryTimer=schedule(()=>{
      recycleRetryTimer=null;
      if(owner!==transport || closing || !desired || paused || operationActive() || wakeFlight ||
          recycleExit || recycleSettleTimer || state.installed===false ||
          !LINK_READY.includes(state.connection) || agent.status().activeSessions===0) return;
      wakePolicy.requestConnection(PAGE_RECYCLE_WAKE);
      launchPendingWake();
    },timings.recycleSettle);
  }
  function handleFailedRecycleWake(owner, allowRetry){
    if(owner!==transport || closing || !desired)return;
    recycledIdle=true;
    if(allowRetry && recycleRelaunchRetries>0 && !paused && !operationActive() &&
        state.installed!==false && LINK_READY.includes(state.connection) && agent.status().activeSessions>0){
      recycleRelaunchRetries--;
      scheduleRecycleRetry(owner);
    }else{
      clearRecycleRetry();
    }
  }
  function clearRecycleExit(){
    cancel(recycleTimer);recycleTimer=null;
    cancel(recycleSettleTimer);recycleSettleTimer=null;
    clearRecycleRetry();
    recycleExit=null;
    recycleRelaunch=false;
  }
  function finishRecycleExit(owner, settle, allowRelaunch = true) {
    if (owner !== transport || !recycleExit) return;
    const shouldRelaunch = allowRelaunch && recycleRelaunch;
    cancel(recycleTimer); recycleTimer = null;
    recycleExit = null;
    recycleRelaunch = false;
    hiddenIdleSince = null;
    diagnostics.pageRecycles = Math.min(1000000, diagnostics.pageRecycles + 1);
    diagnose('page_recycled');
    diagnostics.recoveryLayer = 'none';
    clearPending();
    const recycledAck = state.ack ? {
      ...state.ack,
      keepScreen: 'off',
      ...(state.ack.wakeDisplay ? { wakeDisplay: { ...state.ack.wakeDisplay, remainingMs: 0, active: false } } : {}),
      ...(state.ack.pageLifecycle ? { pageLifecycle: { ...state.ack.pageLifecycle, visible: 0 } } : {}),
    } : null;
    state = { ...state, connection: 'standby', ack: recycledAck, error: null, operationError: null };
    lastAckedPetKey = null;
    lastSnapshotAt = 0;
    buddyDisplayed = false;
    unresponsive = false;
    probeFailures = 0;
    standbyIdleProbes = 0;
    syncRequested = false;
    recycledIdle = true;
    publish();
    const resumeAfterRecycle = () => {
      if (owner !== transport || closing || !desired) return;
      if (shouldRelaunch && !paused && !operationActive() && state.installed !== false &&
          LINK_READY.includes(state.connection) && agent.status().activeSessions > 0) {
        recycleRelaunchRetries = 1;
        wakePolicy.requestConnection(PAGE_RECYCLE_WAKE);
      }
      launchPendingWake();
    };
    if (settle) {
      recycleSettleTimer = schedule(() => {
        recycleSettleTimer = null;
        resumeAfterRecycle();
      }, timings.recycleSettle);
    } else {
      resumeAfterRecycle();
    }
  }
  function startInstallTransfer(){
    clearInstallExit();
    if(transport && desired && state.connection==='installing')write({op:'install',id:'install',path:packagePath});
  }
  function clearPending() {
    cancel(deadline);
    deadline = null;
    pending = null;
    pendingPetKey = null;
  }
  async function stop() {
    deviceAfterWake=false;
    bridgeReconnect=false;
    batteryPolled=false;lastSnapshotAt=0;lastAckedPetKey=null;syncRequested=false;standbyIdleProbes=0;recycledIdle=false;
    hiddenIdleSince=null;lastForegroundRecycleAt=null;lastRecycledPageAt=null;
    cancelResponseRecovery();
    completions.clear();clearChargingRecovery();buddyDisplayed=false;
    diagnose('stopped');
    desired = false;
    launchOnConnect = false;
    settleOperation("cancelled", "disconnected");
    wakePolicy.clear();
    clearWake();
    clearProbe();
    cancel(retryTimer);
    cancel(connectionDeadline);
    cancel(installDeadline);
    clearInstallExit();
    clearRecycleExit();
    clearBuddyCheck();
    clearPending();
    const child = transport;
    transport = null;
    credential = null;
    if (child) {
      await child.stop();
    }
    state = {
      connection: "disconnected",
      ack: null,
      error: null,
      progress: null,
      installed: false,
      buddy: initialBuddyState(bandPackage),
    };
  }
  function write(command) {
    return transport ? transport.write(command) : false;
  }
  function retry() {
    if (!desired || !credential) return;
    failures++;
    if (failures > 8) {
      desired = false;
      state.connection = "error";
      state.error = "多次連線失敗，請檢查手環後手動重試";
      publish();
      return;
    }
    state.connection = "retrying";
    publish();
    retryTimer = schedule(connect, reconnectDelay(failures));
  }
  function connect() {
    if (!desired || !credential) return;
    cancelResponseRecovery();responseRecoveryAttempted=false;
    deviceAfterWake=false;
    const child = createTransport({
      onEvent: handleEvent,
      onError: handleError,
      onClose: handleClose,
    });
    transport = child;probeFailures=0;unresponsive=false;batteryPolled=false;lastSnapshotAt=0;
    diagnostics.starts++; diagnostics.channelLifecycle=null; diagnose('opening');
    session = makeId();
    seq = 0;
    clearPending();
    clearWake();
    clearProbe();
    clearRecycleExit();
    lastAckedPetKey = null;
    syncRequested = false;
    standbyIdleProbes = 0;
    recycledIdle = false;
    hiddenIdleSince = null;
    lastForegroundRecycleAt = null;
    lastRecycledPageAt = null;
    retryAt = 0;
    state.connection = "connecting";
    state.ack = null;
    state.buddy = initialBuddyState(bandPackage);
    clearBuddyCheck();
    capabilities = null;
    state.error = null;
    state.operationError = null;
    publish();
    cancel(connectionDeadline);
    let watchdog = connectionDeadline = schedule(() => {diagnose('connect_timeout','connect_timeout');anomaly('transport','connect_timeout');diagnostics.recoveryLayer='transport';child.kill();}, timings.connect);
    let authenticated = false;
    function handleEvent(event) {
      if (child !== transport) return;
      try { wire.decodeTransportEvent(event); } catch { return; }
      if (event.event === 'transport') {diagnose('authenticating');publish();return;}
      if (event.event === "authenticated") {
        if (authenticated) return;
        authenticated = true;
        diagnose('waiting_buddy');
        cancel(watchdog);
        const restoreActivity = settings.activityKeepAwake && agent.status().activeSessions > 0;
        const checkFromLaunch = !paused && (launchOnConnect || restoreActivity);
        if(checkFromLaunch){
          if(!launchOnConnect && restoreActivity && bridgeReconnect){
            // New Buddy can retain an active display during this reconnect.
            // Let a fresh snapshot confirm it before reopening the page.
            const owner=transport;
            reconnectWakeTimer=schedule(()=>{
              reconnectWakeTimer=null;
              if(owner!==transport || !desired || paused || !settings.activityKeepAwake ||
                agent.status().activeSessions===0 || !LINK_READY.includes(state.connection) || activeDisplay(state.ack))return;
              wakePolicy.requestConnection('activity_reconnect');launchPendingWake();
            },timings.ack);
          }else wakePolicy.requestConnection(launchOnConnect ? "connection" : "activity_reconnect");
        }
        launchOnConnect = false;
        state.connection = "waiting";
        state.error = null;
        state.operationError = null;
        batteryAt=now();
        // Device queries are serialized by native transport. Establish the
        // display lease first so a slow info request cannot delay recovery.
        deviceAfterWake=checkFromLaunch;
        if(checkFromLaunch)deviceAt=now();else requestDevice();
        // Launch already fetches this inventory. Do not put another query ahead of it.
        if (checkFromLaunch) {beginBuddyCheck(); buddyFromLaunch = true;}
        else requestBuddy();
        publish();
      }
      if (event.event === "battery") {
        state.battery = event.percent;
        batteryAt=now();batteryPolled=true;probeFailures=0;batteryAlert.observe(event.percent);observeCharging(event.charging);
        state.device = {...state.device, battery:event.percent, ...(typeof event.charging === "boolean" ? {charging:event.charging}: {})};
        publish();
      }
      if (event.event === "device") {
        const {battery, charging, firmware, model, storageTotal, storageFree} = event;
        state.device = {battery, charging, firmware, model, storageTotal, storageFree, at: now()};
        if (Number.isInteger(battery)){state.battery=battery;batteryAt=now();batteryPolled=true;probeFailures=0;batteryAlert.observe(battery);}observeCharging(charging);
        publish();
        return;
      }
      if (event.event === "result" && event.id === "device-status") return;
      if (event.event === "buddy") {
        if (state.connection === "installing") return;
        clearBuddyCheck();
        if (state.buddy.installed !== null && (state.buddy.installed !== event.installed || state.buddy.installedVersionCode !== event.versionCode)) {
          // An older in-flight application reply must not relabel a newly observed package.
          clearPending(); state.ack = null; state.lastAckAt = null; capabilities = null; lastAckedPetKey = null;
        }
        state.buddy = checkedBuddyState(state.buddy, event, now());
        state.installed = event.installed;
        if (operationActive() && operation.kind === "check_buddy" && operation.target.inventoryRequested)
          settleOperation("done");
        publish(); return;
      }
      if (event.event === "result" && event.id === "buddy-status") {
        if (state.connection === "installing") return;
        clearBuddyCheck();
        if (!event.ok || state.buddy.status === "checking") {
          state.buddy = {...state.buddy, status: "error", error: event.code || "operation_failed"};
          if (operationActive() && operation.kind === "check_buddy" && operation.target.inventoryRequested)
            settleOperation("failed", event.code || "operation_failed");
          publish();
        }
        return;
      }
      if (event.event === "progress") {
        state.progress = Math.max(0, Math.min(100, event.progress * 100));
        publish();
      }
      if(event.event==='ack' && installExit && acceptAck(event.ack,installExit)){
        if(event.ack.exitReady===true){
          cancel(installStart);installExit=null;
          installStart=schedule(startInstallTransfer,2000);
        }
        return;
      }
      if(event.event==='ack' && recycleExit && acceptAck(event.ack,recycleExit)){
        finishRecycleExit(child,true);
        return;
      }
      if(event.event==='ack' && event.ack?.v===1 && event.ack?.type==='hello'){
        if(!paused && desired && LINK_READY.includes(state.connection) && !recycleExit){
          clearRecycleRetry();
          recycledIdle=false;
          standbyIdleProbes=0;
          unresponsive=false;
          syncRequested=true;
          retryAt=Math.min(retryAt,now());
          lastSnapshotAt=0;
        }
        return;
      }
      if (event.event === "ack" && pending && acceptAck(event.ack, pending)) {
        const firstReply=state.ack===null;
        const ackedPetKey=pendingPetKey;
        let launchFallback=null;
        const ack = mergeCompactAck(event.ack, state.ack);
        clearResponseRecovery();
        clearPrepareRecovery();
        clearRecycleRetry();
        if(ack.keepScreen==='on' && ack.pageLifecycle?.visible===1)responseRecoveryAttempted=false;
        diagnose('connected');probeFailures=0;unresponsive=false;standbyIdleProbes=0;recycledIdle=false;clearProbe();
        diagnostics.recoveryLayer='none';
        if(ack.pageLifecycle?.visible===1)buddyDisplayed=true;
        const channel=channelEvidence(ack);
        if(channel){
          diagnostics.channelLifecycle=channel;
          if(channel.firstReason)anomaly('channel','channel_'+channel.firstReason,{bandAt:channel.firstAt??null,bandCode:channel.firstCode??null});
        }
        bridgeReconnect=activeDisplay(ack) && ack.capabilities?.activityHold===true &&
          Number.isInteger(ack.capabilities?.maxActivityHoldMs) && ack.capabilities.maxActivityHoldMs>=ACTIVITY_HOLD_MS;
        if(activeDisplay(ack) || ack.pageLifecycle?.visible===0)clearReconnectWake();
        if(pending.completion&&ack.completion?.id===pending.completion.id)completions.acknowledge(ack.completion);
        capabilities = ack.capabilities && typeof ack.capabilities === "object" ? ack.capabilities : null;
        if (wakeFlight?.queued && pending.wakeId === wakeFlight.id) {
          wakeFlight.acknowledged = true;
          const held = ack.wakeDisplay?.id === wakeFlight.id && ack.wakeDisplay?.remainingMs > 0;
          const owned = ownsWake(wakeFlight);
          if (held && ack.keepScreen === "on") {
            state.wake = {...state.wake, status: "confirmed"};
            if (owned) operation = {...operation, wakeConfirmed: true};
            clearWake();
          } else if (ack.keepScreen === "error") {
            state.wake = {...state.wake, status: "display_unconfirmed"};
            if (owned) settleOperation("failed", "display_unconfirmed");
            clearWake();
          } else if(wakeFlight.inPlace && (ack.pageLifecycle?.visible===0 || ack.keepScreen==='off')) {
            // The page may hide after the receipt used for snapshot-first delivery.
            wakeFlight.inPlace=false;wakeFlight.queued=false;launchFallback=wakeFlight;
            state.wake={...state.wake,status:'sending'};
          }
          // A pre-show ACK can have no lease yet. Retry the same wake ID with
          // fresh sequence numbers until the original deadline, without relaunching.
        }
        // The first receipt can discover support before powerSaving was sent.
        // Keep a paused manual transaction alive until the saved choice is durable.
        const fpsApplied = capabilities?.buddyFps !== true ||
          (pending.buddyFps === settings.buddyFps && ack.buddyFps === settings.buddyFps && ack.settingsApplied === true);
        const powerApplied = capabilities?.powerSaving !== true ||
          (pending.powerSaving === settings.powerSaving && ack.powerSaving === settings.powerSaving && ack.settingsApplied === true);
        const brightnessRequired=capabilities?.bandBrightness===true && (settings.powerSaving||settings.bandBrightness!==undefined||settings.bandAutoBrightness!==undefined||ack.bandBrightness!=null||ack.bandAutoBrightness!=null||['band_brightness','band_auto_brightness','power_saving'].includes(operation?.kind));
        const autoWanted=settings.powerSaving?false:(settings.bandAutoBrightness??ack.bandAutoBrightness??(ack.brightness?.mode===1));
        const autoApplied=capabilities?.bandAutoBrightness!==true || settings.bandAutoBrightness===undefined || (pending.bandAutoBrightness===settings.bandAutoBrightness&&ack.bandAutoBrightness===settings.bandAutoBrightness&&ack.settingsApplied===true&&ack.brightness?.mode===(autoWanted?1:0));
        const brightnessApplied=!brightnessRequired || (autoWanted&&ack.brightness?.mode===1&&['applied','unchanged'].includes(ack.brightness?.status)) || (!settings.powerSaving&&settings.bandBrightness===undefined&&ack.bandBrightness==null&&ack.brightness?.status==='unchanged') || (ack.brightness?.status==='applied' && ack.brightness.value===(settings.powerSaving?25:(settings.bandBrightness??ack.bandBrightness)));
        if (operationActive() && operation.wakeConfirmed && brightnessRequired && ack.brightness?.status==='error') settleOperation("failed","brightness_failed");
        if (operationActive() && operation.wakeConfirmed && powerApplied && fpsApplied && brightnessApplied && autoApplied) {
          const target = operation.target;
          switch (operation.kind) {
            case "theme":
              if (confirmedSettings(ack, target)) settleOperation("done");
              else if (ack.settingsRevision == null) settleOperation("failed", "unsupported");
              break;
            case "page":
              if (pending.page === target.page) settleOperation(ack.page === target.page ? "done" : "failed", ack.page === target.page ? null : "unsupported");
              break;
            case "band_auto_brightness":
              if(capabilities?.bandAutoBrightness!==true)settleOperation("failed","unsupported");
              else if(pending.bandAutoBrightness===target.bandAutoBrightness&&ack.bandAutoBrightness===target.bandAutoBrightness&&ack.settingsApplied===true)settleOperation("done");
              break;
            case "band_brightness":
              if(capabilities?.bandBrightness!==true)settleOperation("failed","unsupported");
              else if(pending.bandBrightness===target.bandBrightness&&ack.bandBrightness===target.bandBrightness&&ack.settingsApplied===true)settleOperation("done");
              break;
            case "buddy_fps":
              if (capabilities?.buddyFps !== true) settleOperation("failed", "unsupported");
              else if (pending.buddyFps === target.buddyFps && ack.buddyFps === target.buddyFps && ack.settingsApplied === true) settleOperation("done");
              break;
            case "power_saving":
              if (capabilities?.powerSaving !== true) settleOperation("failed", "unsupported");
              else if (pending.powerSaving === target.powerSaving && ack.powerSaving === target.powerSaving && ack.settingsApplied === true) settleOperation("done");
              break;
            case "completion_vibration":
              if(capabilities?.completionVibration!==true)settleOperation("failed","unsupported");
              else if(pending.completionVibration===target.completionVibration&&ack.completionVibration===target.completionVibration&&ack.settingsApplied===true)settleOperation("done");
              break;
            case "completion_vibration_mode":
              if(!Array.isArray(capabilities?.completionVibrationModes)||!capabilities.completionVibrationModes.includes(target.completionVibrationMode))settleOperation("failed","unsupported");
              else if(pending.completionVibrationMode===target.completionVibrationMode&&ack.completionVibrationMode===target.completionVibrationMode&&ack.settingsApplied===true)settleOperation("done");
              break;
            case "activity_keep_awake":
              if (capabilities?.activityHold !== true) settleOperation("failed", "unsupported");
              else if (pending.activityHoldMs != null && ack.wakeDisplay?.active === (pending.activityHoldMs > 0)) settleOperation("done");
              break;
            case "check_buddy":
              if (!target.inventoryRequested) {
                target.inventoryRequested = true;
                clearBuddyCheck();
                requestBuddy();
              }
              break;
            case "wake": case "wake_hold": case "reset_activity": case "install":
              settleOperation("done");
              break;
          }
        }
        clearPending();
        lastAckedPetKey = ackedPetKey;
        failures = 0;
        state = {
          ...state,
          connection: "connected",
          error: null,
          operationError: null,
          ack,
          lastAckAt: now(),
          installed: true,
          buddy: acknowledgedBuddyState(state.buddy, ack.appVersion),
        };
        if(launchFallback===wakeFlight && launchFallback)sendWakeLaunch(launchFallback);
        if(!wakeFlight && reconnectWakeTimer===null && (firstReply || deviceAfterWake)){
          deviceAfterWake=false;requestDevice();
        }
        publish();
      }
      if (event.event === "result" && event.id === pingRequest && pingRequest!==null) {
        if(pingDeadline===null)return;
        if(event.ok){
          clearProbe();
          probeFailures=0;diagnose('link_alive');diagnostics.recoveryLayer='application';scheduleResponseRecovery();
          if(prepareRecoveryActive()){
            prepareRecovery.probedAt=now();
            if(prepareRecoveryEligible())wakePolicy.requestConnection(PREPARE_RECOVERY);
          }
        }
        else failedProbe(child,false);
        return;
      }
      if (event.event === "result" && event.id === wakeFlight?.id) {
        if (event.ok) {
          if(wakeFlight.reason===PREPARE_RECOVERY)clearPrepareRecovery();
          wakeFlight.queued = true;
          if (ownsWake(wakeFlight)) operation = {...operation, status: "applying"};
          state.wake = {...state.wake, status: "awaiting_ack"};
          state.connection = "waiting";
          retryAt = now() + timings.launch;
        } else {
          const failed = wakeFlight;
          if(failed.reason!==PAGE_RECYCLE_WAKE)rememberPrepareFailure(failed,event.code);
          diagnose('native_error',diagnosticCodes.includes(event.code)?event.code:'operation_failed');
          state.wake = {...state.wake, status: "failed", code: event.code};
          if (ownsWake(failed)) {
            // A missing package is a valid inventory result, and cannot be woken.
            if (operation.kind === "check_buddy" && event.code === "app_missing") settleOperation("done");
            else settleOperation("failed", event.code || "launch_failed");
          }
          if (event.code === "app_missing") {
            missingBuddy();
          }
          clearWake();
          if (failed.reason === PAGE_RECYCLE_WAKE) handleFailedRecycleWake(child, event.code !== "app_missing");
        }
        publish(); return;
      }
      if (event.event === "result" && event.id === "install") {
        cancel(installDeadline);
        state.connection = "waiting";
        state.progress = null;
        if (event.ok) state.installed = true;
        state.installation = {
          ok: event.ok,
          code: event.code || null,
          at: now(),
        };
        state.ack = null;
        state.lastAckAt = null;
        capabilities = null;
        lastAckedPetKey = null;
        state.error = null;
        state.buddy = {...state.buddy, status: event.ok ? "unknown" : "error", error: event.ok ? null : event.code || "install_failed",
          ...(event.ok ? {installed: true, installedVersion: null, installedVersionCode: null} : {})};
        if (event.ok) {
          beginBuddyCheck(); buddyFromLaunch = true;
          beginOperation("install-" + makeId(), "install", {});
        }
        publish();
      } else if (event.event === "result" && !event.ok && event.id === recycleExit?.seq) {
        if (event.code === "app_missing") missingBuddy();
        finishRecycleExit(child, false, event.code !== "app_missing");
        return;
      } else if (event.event === "result" && !event.ok && event.id === pending?.seq) {
        clearPending();
        retryAt = now() + timings.failedSend;
        state.connection = "waiting";
        state.operationError = event.code;
        if (event.code === "app_missing") missingBuddy();
        else state.error = "Buddy 暫未回應，請稍後重試";
        publish();
      }
      if (event.event === "conflict") {
        desired = false;
        state.error = "裝置正被另一個客戶端使用，請中斷其他連線後重試";
        child.kill();
      }
      if (event.event === "error") {
        const code=diagnosticCodes.includes(event.code)?event.code:'operation_failed';
        diagnose('native_error',code);
        anomaly(code.startsWith('bluetooth_')?'link':'transport',code);
        state.operationError = event.code;
        state.error = event.message;
        if (!canRetryTransportError(event.code)) {
          desired = false;
          state.connection = "error";
          state.error = "手環拒絕認證，請重新登入小米帳號並確認手環綁定";
        }
        publish();
      }
    }
    function handleError() {
      if (child !== transport) return;
      anomaly('transport','transport_start_failed');
      state.error = "無法啟動傳輸程式，請先完成 native/transport 建置";
    }
    function handleClose(info) {
      cancel(watchdog);
      if (child !== transport) return;
      cancelResponseRecovery();
      clearChargingRecovery();
      diagnostics.closes++;
      diagnostics.exitCode = Number.isInteger(info?.code) ? info.code : null;
      diagnostics.signal = ['SIGTERM','SIGKILL','SIGABRT','SIGSEGV','SIGBUS'].includes(info?.signal) ? info.signal : null;
      anomaly('transport','transport_closed');
      if(diagnostics.firstAnomaly.transportStart===diagnostics.starts && diagnostics.firstAnomaly.exitCode===undefined){
        diagnostics.firstAnomaly={...diagnostics.firstAnomaly,exitCode:diagnostics.exitCode,signal:diagnostics.signal};
      }
      diagnostics.recoveryLayer='transport';
      diagnose('transport_closed');
      transport = null;
      settleOperation("failed", "link_lost");
      cancel(installDeadline);
      clearInstallExit();
      clearRecycleExit();
      clearBuddyCheck();
      clearWake();
      clearProbe();
      clearPending();
      lastAckedPetKey = null;
      syncRequested = false;
      standbyIdleProbes = 0;
      recycledIdle = false;
      hiddenIdleSince = null;
      lastForegroundRecycleAt = null;
      lastRecycledPageAt = null;
      state.progress = null;
      state.connection = !desired && state.error ? "error" : "disconnected";
      publish();
      retry();
    }
    child.start(credential);
  }
  async function command(c) {
    switch (c.op) {
      case "connect":
        await stop();
        if (closing) return;
        diagnostics.firstAnomaly=null;
        diagnostics.channelLifecycle=null;
        diagnostics.recoveryLayer='none';
        if(batteryDevice!==c.address){batteryAlert.reset();batteryDevice=c.address;chargingKnown=null;}
        credential = { address: c.address, key: c.key };
        desired = true;
        launchOnConnect = true;
        failures = 0;
        settings = { ...settings, ...c.settings };
        connect();
        break;
      case "disconnect":
        await stop();
        publish();
        break;
      case "pause":
        cancelResponseRecovery();
        clearChargingRecovery();
        if(c.value){clearRecycleRetry();completions.clear();syncRequested=false;}
        const checkAfterPause = !!c.value && buddyFromLaunch && !operationActive();
        const resuming = paused && !c.value;
        paused = !!c.value;
        if (operationActive()) wakePolicy.clearEvents();
        else {wakePolicy.clear(); clearWake(); clearPending();}
        if (checkAfterPause) {clearBuddyCheck(); requestBuddy();}
        if (resuming && settings.activityKeepAwake && agent.status().activeSessions > 0) wakeForPreference();
        publish();
        break;
      case "reset_activity":
        cancelResponseRecovery();
        clearRecycleRetry();
        completions.clear();clearChargingRecovery();
        agent.reset();
        wakePolicy.clearEvents();
        if (wakeFlight?.session) {
          state.wake = {...state.wake, status: "cancelled"};
          clearWake();
        }
        if (!operationActive()) clearPending();
        if (c.request) beginOperation(c.request, "reset_activity", {});
        else publish();
        break;
      case "configure":
        if(c.settings.activityKeepAwake===false)cancelResponseRecovery();
        if(c.settings.activityKeepAwake===false)clearChargingRecovery();
        if (!supportsTheme(c.settings.buddyTheme)) {
          if (c.request) {
            settleOperation("cancelled", "superseded");
            operation = {id: c.request, kind: "theme", status: "failed", code: "unsupported", at: now(), settledAt: now(),
              target: {buddyTheme: c.settings.buddyTheme, revision: c.settings.revision}};
          }
          publish();
          break;
        }
        const enablingActivityHold = c.settings.activityKeepAwake === true && !settings.activityKeepAwake;
        settings = { ...settings, ...c.settings };
        if(!settings.completionVibration)completions.clear();
        if (c.request) beginOperation(c.request, configureKind(c.settings), {...c.settings});
        else {
          if (enablingActivityHold) wakeForPreference();
          publish();
        }
        break;
      case "show_page":
        beginOperation(c.request, "page", {page: c.page});
        break;
      case "wake":
        beginOperation(c.request, "wake", {});
        break;
      case "refresh_device":
        requestDevice();
        break;
      case "check_buddy":
        if (c.request) beginOperation(c.request, "check_buddy", {});
        else requestBuddy();
        break;
      case "install": {
        cancelResponseRecovery();
        completions.clear();clearChargingRecovery();
        if (!transport || !["connected", "waiting", "standby"].includes(state.connection)) {
          state.error = "請先連線手環";
          publish();
          break;
        }
        const exitWindow = state.ack?.pageLifecycle?.visible === 0 && capabilities?.idleSync === true
          ? Infinity
          : Math.max(10000, negotiatedStaleMs() || 10000);
        const alreadyExiting = !!(recycleExit || recycleSettleTimer);
        const canExit = !alreadyExiting && state.connection === 'connected' && state.ack?.exitReady === true &&
          Number.isFinite(state.lastAckAt) && now() >= state.lastAckAt && now() - state.lastAckAt < exitWindow;
        clearPending();
        clearInstallExit();
        clearRecycleExit();
        recycledIdle = false;
        hiddenIdleSince = null;
        settleOperation("cancelled", "install");
        wakePolicy.clear(); clearWake();
        clearProbe();
        clearBuddyCheck();
        state.connection = "installing";
        state.buddy = {...state.buddy, status: "installing", error: null};
        state.installation = null;
        state.operationError = null;
        state.progress = 0;
        state.error = null;
        publish();
        if(alreadyExiting){
          installStart=schedule(startInstallTransfer,2000);
        }else if(canExit){
          // Let the current page release its interconnect and finish Vela teardown before replacing its package.
          installExit={v:1,type:'snapshot',session,seq:++seq,text:'',value:0,cpu:-1,command:'exit'};
          installStart=schedule(startInstallTransfer,3000);
          write({op:'snapshot',id:installExit.seq,payload:{...installExit}});
        }else startInstallTransfer();
        installDeadline = schedule(() => {
          state.installation = {ok: false, code: "timeout", at: now()};
          state.buddy = {...state.buddy, status: "error", error: "timeout"};
          transport?.kill();
        }, timings.install);
        break;
      }
    }
  }
  async function tick() {
    // A slow filesystem must not block task/watchdog delivery. Keep one sampler
    // in flight and retire stale metrics while it finishes in the background.
    if (!sampleFlight) {
      try {
        const flight = Promise.resolve(sample());
        sampleFlight = flight;
        flight.then(value => {
          if (closing || sampleFlight !== flight) return;
          sampleValue = value; sampleAt = now(); sampleFlight = null;
        }, () => {
          if (closing || sampleFlight !== flight) return;
          sampleValue = null; sampleAt = null; sampleFlight = null;
        });
      } catch { sampleValue = null; sampleAt = null; }
    }
    await Promise.resolve();
    if (closing) return;
    metrics = sampleAt !== null && now() >= sampleAt && now() - sampleAt <= timings.sample * 2 ? sampleValue : null;
    if (!desired || (paused && !operationActive()) || state.connection === "installing") wakePolicy.clear();
    if(!responseRecoveryEligible())clearResponseRecovery();
    if(prepareRecovery && !prepareRecoveryActive())clearPrepareRecovery();
    launchPendingWake();
    if (transport && !paused && !deviceAfterWake && !wakeFlight && LINK_READY.includes(state.connection) && now() - deviceAt >= timings.device) requestDevice();
    const batteryInterval = batteryPolled ? timings.batterySteady : timings.battery;
    if(transport && !pingDeadline && !wakeFlight && !pending && !recycleExit && LINK_READY.includes(state.connection) && now()-deviceAt>=timings.sample && now()-batteryAt>=batteryInterval){batteryAt=now();batteryPolled=true;write({op:"ping",id:"battery-poll"});}
    const activity = agent.status();
    const hasPendingCompletion = settings.completionVibration && completions.hasPending();
    const nextMode = activity.activeSessions > 0 ? activity.state : wakeFlight?.mode || activity.state;
    const nextCharacter = settings.buddyTheme === "claude" ? "claude" : "codex";
    const nextActivityHoldMs = capabilities?.activityHold === true
      ? (!paused && settings.activityKeepAwake && activity.activeSessions > 0 ? activityHold() : 0)
      : undefined;
    const nextIdleHoldMs = capabilities?.activityHold === true ? (settings.wakeHoldMs ?? 20000) : undefined;
    const nextActivityRing = capabilities?.activityRing === true
      ? activityRing.colors(settings.buddyTheme, nextMode, activity.sessionCounts)
      : undefined;
    const nextSessionCounts = capabilities?.activityHold === true && capabilities?.activityRing !== true
      ? { ...activity.sessionCounts }
      : undefined;
    const nextAutoBrightness = capabilities?.bandAutoBrightness === true && settings.bandAutoBrightness !== undefined
      ? settings.bandAutoBrightness : undefined;
    const nextBrightness = capabilities?.bandBrightness === true && settings.bandBrightness !== undefined
      ? settings.bandBrightness : undefined;
    const nextBuddyFps = capabilities?.buddyFps === true ? settings.buddyFps : undefined;
    const nextPowerSaving = capabilities?.powerSaving === true ? settings.powerSaving : undefined;
    const nextCompletionVibration = capabilities?.completionVibration === true ? settings.completionVibration : undefined;
    const nextCompletionMode = capabilities?.completionVibration === true &&
      Array.isArray(capabilities.completionVibrationModes) &&
      capabilities.completionVibrationModes.includes(settings.completionVibrationMode)
      ? settings.completionVibrationMode : undefined;
    const candidatePetKey = petDeliveryKey({
      mode: nextMode,
      character: nextCharacter,
      buddyTheme: settings.buddyTheme,
      settingsRevision: settings.revision,
      keepScreen: false,
      activityHoldMs: nextActivityHoldMs,
      idleHoldMs: nextIdleHoldMs,
      activityRing: nextActivityRing,
      sessionCounts: nextSessionCounts,
      bandAutoBrightness: nextAutoBrightness,
      bandBrightness: nextBrightness,
      buddyFps: nextBuddyFps,
      powerSaving: nextPowerSaving,
      completionVibration: nextCompletionVibration,
      completionVibrationMode: nextCompletionMode,
    });
    const hiddenIdle = state.connection === "connected" && !unresponsive && !wakeFlight && !operationActive() && !syncRequested &&
      state.ack?.pageLifecycle?.visible === 0 && state.ack?.mode === "idle" &&
      state.ack?.wakeDisplay?.active !== true && state.ack?.settingsApplied === true &&
      state.ack?.settingsRevision === settings.revision &&
      lastAckedPetKey !== null && candidatePetKey === lastAckedPetKey &&
      activity.activeSessions === 0 && activity.state === "idle" && !hasPendingCompletion;
    if (hiddenIdle) {
      if (hiddenIdleSince === null) hiddenIdleSince = now();
    } else {
      hiddenIdleSince = null;
    }
    const receivedCount = Number.isInteger(state.ack?.received) ? state.ack.received : 0;
    const frameCount = Number.isInteger(state.ack?.drawing?.frames) ? state.ack.drawing.frames : 0;
    const hiddenRecycleReady = hiddenIdle &&
      hiddenIdleSince !== null && now() >= hiddenIdleSince && now() - hiddenIdleSince >= timings.recycleIdleDelay &&
      (receivedCount >= timings.recycleReceived || frameCount >= timings.recycleFrames);
    const pageCreatedAt = state.ack?.pageLifecycle?.createdAt ?? null;
    const foregroundCoolingDown = lastForegroundRecycleAt !== null &&
      now() >= lastForegroundRecycleAt && now() - lastForegroundRecycleAt < timings.recycleCooldown &&
      (pageCreatedAt === null || pageCreatedAt === lastRecycledPageAt);
    const foregroundRecycleReady = !hiddenRecycleReady && !foregroundCoolingDown &&
      state.connection === "connected" && !unresponsive && !wakeFlight && !operationActive() &&
      !syncRequested && !hasPendingCompletion && activity.activeSessions > 0 &&
      lastAckedPetKey !== null && candidatePetKey === lastAckedPetKey &&
      state.ack?.pageLifecycle?.visible === 1 && state.ack?.page === 0 &&
      state.ack?.settingsApplied === true && state.ack?.settingsRevision === settings.revision &&
      (receivedCount >= timings.recycleActiveReceived || frameCount >= timings.recycleActiveFrames);
    if (
      (hiddenRecycleReady || foregroundRecycleReady) && transport && !paused && !pending &&
      !recycleExit && !recycleSettleTimer && state.ack?.exitReady === true
    ) {
      const owner = transport;
      recycleRelaunch = foregroundRecycleReady;
      if (foregroundRecycleReady) {
        lastForegroundRecycleAt = now();
        lastRecycledPageAt = pageCreatedAt;
      }
      recycleExit = { v: 1, type: 'snapshot', session, seq: ++seq, text: '', value: 0, cpu: -1, command: 'exit' };
      recycleTimer = schedule(() => finishRecycleExit(owner, false), timings.recycleExit);
      write({ op: 'snapshot', id: recycleExit.seq, payload: { ...recycleExit } });
    }
    const quietRecycledStandby = recycledIdle && state.connection === "standby" &&
      !wakeFlight && !operationActive() && !syncRequested;
    const hiddenIdleBlocked = hiddenIdle && (
      capabilities?.idleSync === true ||
      (now() >= lastSnapshotAt && now() - lastSnapshotAt < timings.hiddenIdle)
    );
    const steadyInterval = activeSteadyInterval(nextActivityHoldMs > 0);
    const petSteadyBlocked = steadyInterval > timings.sample &&
      state.connection === "connected" && !unresponsive && !wakeFlight && !operationActive() && !syncRequested &&
      state.ack?.page === 0 && state.ack?.pageLifecycle?.visible === 1 &&
      state.ack?.settingsApplied === true && state.ack?.settingsRevision === settings.revision &&
      !hasPendingCompletion && lastAckedPetKey !== null && candidatePetKey === lastAckedPetKey &&
      now() >= lastSnapshotAt && now() - lastSnapshotAt < steadyInterval;
    if (
      transport &&
      (!paused || operationActive()) &&
      !pending &&
      !recycleExit &&
      !recycleSettleTimer &&
      !quietRecycledStandby &&
      !hiddenIdleBlocked &&
      !petSteadyBlocked &&
      (!operationActive() || operation.wakeConfirmed || wakeFlight?.queued) &&
      (!wakeFlight || wakeFlight.queued) &&
      now() >= retryAt &&
      ["connected", "waiting", "standby"].includes(state.connection)
    ) {
      pending = {
        v: 1,
        type: "snapshot",
        session,
        seq: ++seq,
        text: "Mac monitor",
        value: metrics?.cpu ?? 0,
        cpu: metrics?.cpu ?? -1,
        memory: metrics?.memory,
        disk: metrics?.disk,
        character: nextCharacter,
        mode: nextMode,
        buddyTheme: settings.buddyTheme,
        settingsRevision: settings.revision,
        keepScreen: false,
      };
      if (wakeFlight) { pending.wakeId = wakeFlight.id; pending.wakeHoldMs = wakeHold(); }
      if (nextActivityHoldMs !== undefined) {
        pending.activityHoldMs = nextActivityHoldMs;
        pending.idleHoldMs = nextIdleHoldMs;
        if (nextSessionCounts !== undefined) pending.sessionCounts = nextSessionCounts;
      }
      if (nextActivityRing !== undefined) pending.activityRing = nextActivityRing;
      if (nextAutoBrightness !== undefined) pending.bandAutoBrightness = nextAutoBrightness;
      if (nextBrightness !== undefined) pending.bandBrightness = nextBrightness;
      if (nextBuddyFps !== undefined) pending.buddyFps = nextBuddyFps;
      if (nextPowerSaving !== undefined) pending.powerSaving = nextPowerSaving;
      if (nextCompletionVibration !== undefined) {
        pending.completionVibration = nextCompletionVibration;
        if (nextCompletionMode !== undefined) pending.completionVibrationMode = nextCompletionMode;
        const notice = !paused && settings.completionVibration ? completions.plan(true) : null;
        if (notice) pending.completion = notice;
      }
      if (operationActive() && operation.kind === "page") pending.page = operation.target.page;
      const targetStale = negotiatedStaleMs();
      if (targetStale !== null) pending.staleMs = targetStale;
      if (capabilities?.compactAck === true && state.connection === "connected" && !unresponsive && !syncRequested &&
          state.ack?.session === session && !wakeFlight && !operationActive() &&
          pending.completion === undefined && state.ack?.settingsRevision === settings.revision &&
          state.ack?.settingsApplied === true) {
        pending.compactAck = true;
      }
      const payload = {...pending};
      if (wakeFlight) pending.wakeId = wakeFlight.id;
      pendingPetKey = candidatePetKey;
      syncRequested = false;
      lastSnapshotAt = now();
      write({ op: "snapshot", id: seq, payload });
      deadline = schedule(() => {
        const firstTimeout=!unresponsive;unresponsive=true;
        lastAckedPetKey=null;
        diagnostics.ackTimeouts++; diagnose('buddy_unresponsive','ack_timeout');
        anomaly('application','ack_timeout');
        clearPending();
        state.connection = "standby";
        state.error = null;
        // An absent app receipt is not evidence of an RFCOMM disconnect.
        // Probe the device before authorizing an app wake or worker restart.
        probeLink();
        const activeRetry = !paused && settings.activityKeepAwake && agent.status().activeSessions > 0;
        if (!firstTimeout && !probeFailures && !operationActive() && !activeRetry) {
          standbyIdleProbes = Math.min(16, standbyIdleProbes + 1);
        }
        // A user waiting on the band must not sit behind the idle probe interval.
        retryAt = now() + (probeFailures?timings.probeRetry:(operationActive() ? timings.launch : firstTimeout?timings.sample:deliveryRetry()));
        publish();

      }, timings.ack);
    }
    publish();
    if (!closing) timer = schedule(tick, timings.sample);
  }

  return {
    start() {
      if (started || closing) return;
      started = true;
      return tick();
    },
    dispatch(value) {
      if (closing) return Promise.resolve();
      commands = commands.then(() => {
        if (!closing) return command(wire.decodeRuntimeCommand(value));
      }).catch(() => {state.error = '操作無法完成'; publish();});
      return commands;
    },
    acceptActivity(value) {
      if (closing) return {accepted: false, code: 'unavailable'};
      const result = agent.report(value);
      if (result.accepted) publish();
      return result;
    },
    activityStatus() {return agent.status();},
    reportError(message) {state.error = message; publish();},
    stop() {
      if (stopping) return stopping;
      closing = true;
      cancel(timer);
      stopping = commands.then(stop);
      return stopping;
    },
  };
}
