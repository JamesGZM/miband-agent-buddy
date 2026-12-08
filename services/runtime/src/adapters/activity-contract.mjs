import {createHash} from 'node:crypto';

export const ACTIVITY_STATES = ['thinking', 'working', 'needs_user', 'completed', 'cancelled', 'failed'];
const requiredKeys = ['source', 'session', 'run', 'seq', 'state'];
const allowedKeys = [...requiredKeys, 'replaces', 'replacesSource'];
const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;

function validId(value) {
  return typeof value === 'string' && value.trim() === value && identifier.test(value);
}

export function validateActivity(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowedKeys.includes(key)) ||
      !validId(value.source) || !validId(value.session) ||
      (value.replaces !== undefined && !validId(value.replaces)) ||
      (value.replacesSource !== undefined && (value.replaces === undefined || !validId(value.replacesSource))) ||
      !Number.isSafeInteger(value.run) || value.run < 1 ||
      !Number.isSafeInteger(value.seq) || value.seq < 1 || !ACTIVITY_STATES.includes(value.state)) {
    throw Error('invalid_activity');
  }
  const result = Object.fromEntries(requiredKeys.map(key => [key, value[key]]));
  if (value.replaces !== undefined) result.replaces = value.replaces;
  if (value.replacesSource !== undefined) result.replacesSource = value.replacesSource;
  return result;
}

function hashSession(source, session) {
  return createHash('sha256').update('buddy-activity\0' + source + '\0' + session).digest('hex');
}

export function sanitizeActivity(value) {
  const activity = validateActivity(value);
  const result = {session: hashSession(activity.source, activity.session),
    run: activity.run, seq: activity.seq, state: activity.state};
  if (activity.replaces !== undefined) {
    result.replaces = hashSession(activity.replacesSource || activity.source, activity.replaces);
  }
  return result;
}
