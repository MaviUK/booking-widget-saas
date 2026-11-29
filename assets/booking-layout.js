import { readFrequency, frequencyLabel } from './frequency.js?v=flex-frequency-20261129';

export const BOOKING_LAYOUTS = ['cards', 'dropdown', 'grouped'];
export const DEFAULT_GROUP_LABEL = 'Bin colour';
export const DEFAULT_SUBGROUP_LABEL = 'Bin type / size';
export const DEFAULT_FREQUENCY_LABEL = 'Cleaning frequency';
export const MAX_GROUP_LENGTH = 50;

export function cleanGroup(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_GROUP_LENGTH);
}

export function bookingLayoutSettings(input, services) {
  const layout = input?.bookingLayout ?? 'cards';
  if (!BOOKING_LAYOUTS.includes(layout)) throw new Error('Choose a valid booking form layout');
  const groupLabel = cleanGroup(input?.groupLabel) || DEFAULT_GROUP_LABEL;
  const frequencyLabelText = cleanGroup(input?.frequencyLabelText) || DEFAULT_FREQUENCY_LABEL;
  const groupedSubcategory = input?.groupedSubcategory === true;
  const subgroupLabel = cleanGroup(input?.subgroupLabel) || DEFAULT_SUBGROUP_LABEL;
  if (layout === 'grouped' && (!Array.isArray(services) || !services.length ||
      services.some(service => !cleanGroup(service?.group)))) {
    throw new Error('Enter a group (for example Black or Brown) for every booking option in the grouped dropdown layout');
  }
  if (layout === 'grouped' && groupedSubcategory && services.some(service => !cleanGroup(service?.subgroup))) {
    throw new Error('Enter a bin type / size (subcategory) for every booking option before enabling the extra dropdown');
  }
  return { bookingLayout: layout, groupLabel, frequencyLabelText, groupedSubcategory, subgroupLabel };
}

/** Group by the owner's explicit group text, never by guesses from service names.
 * Preserve configured order and use the first spelling for case-equivalent groups.
 */
export function groupBookingServices(services, level = 'group') {
  if (!['group','subgroup'].includes(level)) throw new Error('Invalid grouping level');
  const grouped = new Map();
  for (const service of services || []) {
    const label = cleanGroup(service[level]);
    if (!label) continue;
    const key = label.toLowerCase();
    if (!grouped.has(key)) grouped.set(key, { key, label, services: [] });
    grouped.get(key).services.push(service);
  }
  return [...grouped.values()];
}

/** Second-dropdown labels distinguish multiple services with the same frequency.
 * Option values are always independent website service IDs, not group names.
 */
export function groupedServiceOptions(services, formatPrice) {
  const items = services.map(service => {
    const schedule = readFrequency(service);
    return { service, frequency: frequencyLabel(schedule.frequencyType, schedule.frequencyInterval) };
  });
  const counts = new Map();
  for (const item of items) counts.set(item.frequency, (counts.get(item.frequency) || 0) + 1);
  return items.map(({ service, frequency }) => ({
    id: service.id,
    label: frequency + (counts.get(frequency) > 1 ? ' — ' + service.name : '') + ' (' + formatPrice(service.pricePence) + ')'
  }));
}
