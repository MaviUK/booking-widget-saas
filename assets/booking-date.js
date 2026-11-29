// Customer-reported collection dates, not confirmed cleaning appointments.
export const MAX_EMPTY_DATE_DAYS = 90;
const DAY_MS = 86400000;
function dateMillis(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const d = new Date(value + 'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value ? d.getTime() : NaN;
}
export function ukBookingToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const v = Object.fromEntries(parts.map(p => [p.type,p.value]));
  return v.year + '-' + v.month + '-' + v.day;
}
export function emptyDateBounds(today = ukBookingToday()) {
  const start = dateMillis(today);
  if (!Number.isFinite(start)) throw new Error('Invalid current booking date');
  return {min:today,max:new Date(start + MAX_EMPTY_DATE_DAYS * DAY_MS).toISOString().slice(0,10)};
}
export function validateNextEmptyDate(value, today = ukBookingToday()) {
  if (!Number.isFinite(dateMillis(value))) throw new Error('Select the next bin emptying date for every bin');
  const {min,max} = emptyDateBounds(today);
  if (value < min || value > max) throw new Error('Choose a bin emptying date from today through the next ' + MAX_EMPTY_DATE_DAYS + ' days');
  return value;
}
export function formatEmptyDate(value) {
  const millis = dateMillis(value);
  if (!Number.isFinite(millis)) return 'Date not selected';
  return new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',weekday:'short',day:'numeric',month:'short',year:'numeric'}).format(new Date(millis));
}
