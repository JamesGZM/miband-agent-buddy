import { createRuntime } from '../../services/runtime/src/core/runtime.mjs';
import { sanitizeActivity } from '../../services/runtime/src/adapters/activity-contract.mjs';

export function fakeClock() {
  let at = 1000000, id = 0;
  const timers = new Map();
  const clock = {
    now: () => at,
    schedule(fn, delay) {const token = ++id; timers.set(token, {at: at + delay, fn}); return token;},
    cancel(token) {timers.delete(token);},
    get size() {return timers.size;},
    async advance(ms) {
      const until = at + ms;
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        at = next[1].at; timers.delete(next[0]);
        await next[1].fn();
        await Promise.resolve();
      }
      at = until;
    },
  };
  return clock;
}

export function runtimeHarness({onWrite = () => {}, sample, timings, bandPackage = null} = {}) {
  const clock = fakeClock(), states = [], children = [], calls = [];
  let id = 0;
  const runtime = createRuntime({
    ...clock, now: clock.now, schedule: clock.schedule, cancel: clock.cancel,
    makeId: () => String(++id), packagePath: '/fixture/buddy.debug.rpk', timings, bandPackage,
    sample: sample || (async () => ({cpu: 42})),
    emit: value => states.push(structuredClone(value)),
    createTransport(handlers) {
      const child = {
        handlers, stopped: 0, killed: 0,
        event(value) {handlers.onEvent(value);},
        later(value) {clock.schedule(() => child.event(value), 0);},
        start() {},
        write(command) {calls.push(structuredClone(command)); onWrite(command, child); return true;},
        kill() {child.killed++; handlers.onClose();},
        async stop() {child.stopped++; handlers.onClose();},
      };
      children.push(child);
      return child;
    },
  });
  const runs = new Map();
  const ENDED = new Set(['completed', 'cancelled', 'failed']);
  function activity(state, session = 'a', extra = {}) {
    const cur = runs.get(session) || { run: 0, seq: 0, ended: true };
    if (cur.ended) { cur.run += 1; cur.seq = 0; cur.ended = false; }
    cur.seq += 1;
    if (ENDED.has(state)) cur.ended = true;
    runs.set(session, cur);
    return runtime.acceptActivity(sanitizeActivity({ source: 'fixture', session, run: cur.run, seq: cur.seq, state, ...extra }));
  }
  return {
    runtime, clock, states, children, calls,
    get state() {return states.at(-1);},
    async connect() {
      await runtime.start();
      await runtime.dispatch({op: 'connect', address: 'fixture', key: '0'.repeat(32)});
      children.at(-1).event({event: 'authenticated'});
    },
    activity,
  };
}

export function ack(payload, extra = {}) {
  return {event: 'ack', ack: {v: 1, type: 'ack', session: payload.session, seq: payload.seq,
    received: 1, keepScreen: 'off', ...extra}};
}
