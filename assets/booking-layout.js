import { readFrequency, frequencyLabel } from './frequency.js?v=flex-frequency-20261129';

export const BOOKING_LAYOUTS = ['cards', 'dropdown', 'grouped'];
export const DEFAULT_GROUP_LABEL = 'Bin colour';
export const DEFAULT_SUBGROUP_LABEL = 'Bin type / size';
export const DEFAULT_FREQUENCY_LABEL = 'Cleaning frequency';
export const MAX_GROUP_LENGTH = 50;

// The form designer presents the two grouped variants as separate choices.
// Keep the existing persisted layout + subcategory flag for compatibility.
export const DESIGNER_LAYOUTS = [...BOOKING_LAYOUTS, 'grouped_nested'];

export function designerLayoutValue(settings) {
  if (settings?.bookingLayout === 'grouped' && settings.groupedSubcategory === true) return 'grouped_nested';
  return BOOKING_LAYOUTS.includes(settings?.bookingLayout) ? settings.bookingLayout : 'cards';
}

export function layoutFromDesignerChoice(value) {
  if (!DESIGNER_LAYOUTS.includes(value)) throw new Error('Choose a valid booking form layout');
  return value === 'grouped_nested'
    ? { bookingLayout: 'grouped', groupedSubcategory: true }
    : { bookingLayout: value, groupedSubcategory: false };
}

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

/** A sole configured type is unambiguous, even when it has several frequencies.
 * Never carry a type selection across colour changes with multiple choices.
 */
export function subgroupSelectionForGroup(group) {
  const subgroups = groupBookingServices(group?.services || [], 'subgroup');
  return { subgroups, selectedKey: subgroups.length === 1 ? subgroups[0].key : '' };
}

/** Final-dropdown labels distinguish multiple services with the same frequency.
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
