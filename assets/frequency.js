/**
 * Shared booking-frequency model. Preserve existing one_off/weekly/four_weekly
 * options. Custom schedules are stored as explicit unit + integer interval.
 * These are configuration/preview values, not proof of an upstream API write.
 */
export const FREQUENCY_TYPES = [
  { value: 'adhoc', label: 'One-off' },
  { value: 'days', label: 'Days' },
  { value: 'weeks', label: 'Weeks' },
  { value: 'months', label: 'Months' }
];
export const MAX_INTERVAL = 365;
const LEGACY = {
  one_off: { frequencyType: 'adhoc', frequencyInterval: null },
  weekly: { frequencyType: 'weeks', frequencyInterval: 1 },
  four_weekly: { frequencyType: 'weeks', frequencyInterval: 4 }
};

export function validateFrequency(type, interval) {
  if (type === 'adhoc') {
    if (interval !== undefined && interval !== null && interval !== '') {
      throw new Error('A one-off frequency cannot have a repeat interval');
    }
    return { frequencyType: 'adhoc', frequencyInterval: null };
  }
  if (!['days', 'weeks', 'months'].includes(type)) throw new Error('Choose a cleaning frequency');
  const n = typeof interval === 'string' && /^\d+$/.test(interval) ? Number(interval) : interval;
  if (!Number.isInteger(n) || n < 1 || n > MAX_INTERVAL) {
    throw new Error('Enter a whole-number repeat interval from 1 to ' + MAX_INTERVAL);
  }
  return { frequencyType: type, frequencyInterval: n };
}

export function readFrequency(service) {
  if (Object.hasOwn(LEGACY, service?.cadence)) return { ...LEGACY[service.cadence] };
  if (service?.cadence === 'custom') {
    const schedule = validateFrequency(service.frequencyType, service.frequencyInterval);
    if (schedule.frequencyType === 'adhoc') throw new Error('Use one-off for a non-recurring frequency');
    return schedule;
  }
  throw new Error('Choose a cleaning frequency');
}

export function frequencySettings(type, interval) {
  const schedule = validateFrequency(type, interval);
  if (schedule.frequencyType === 'adhoc') return { cadence: 'one_off' };
  if (schedule.frequencyType === 'weeks' && schedule.frequencyInterval === 1) return { cadence: 'weekly' };
  if (schedule.frequencyType === 'weeks' && schedule.frequencyInterval === 4) return { cadence: 'four_weekly' };
  return { cadence: 'custom', ...schedule };
}

export function savedFrequencySettings(service) {
  const schedule = readFrequency(service);
  return frequencySettings(schedule.frequencyType, schedule.frequencyInterval);
}

export function frequencyLabel(type, interval) {
  const schedule = validateFrequency(type, interval);
  const n = schedule.frequencyInterval;
  if (type === 'adhoc') return 'One-off';
  if (n === 1) return { days: 'Daily', weeks: 'Weekly', months: 'Monthly' }[type];
  return 'Every ' + n + ' ' + type;
}

// Accept only explicitly supplied, valid frequency fields. Never infer a
// default from the description, from a customer job, or from unrelated data.
export function explicitServiceFrequency(entry) {
  if (!entry || typeof entry.frequencyType !== 'string') return null;
  try {
    return validateFrequency(entry.frequencyType, entry.frequencyInterval);
  } catch {
    return null;
  }
}
