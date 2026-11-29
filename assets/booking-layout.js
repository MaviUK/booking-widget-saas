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

export const PRESENTATION_DEFAULTS = Object.freeze({
  groupControl: 'dropdown', subgroupControl: 'dropdown', frequencyControl: 'dropdown',
  contactPlacement: 'first', formFlow: 'single', singleChoiceMode: 'type_only',
  fontStyle: 'system', surfaceStyle: 'white', cornerStyle: 'soft', buttonStyle: 'filled'
});
const PRESENTATION_CHOICES = {
  groupControl: ['dropdown','buttons','bins'],
  subgroupControl: ['dropdown','buttons'],
  frequencyControl: ['dropdown','buttons'],
  contactPlacement: ['first','last'],
  formFlow: ['single','wizard'],
  singleChoiceMode: ['type_only','auto_all','hide_all'],
  fontStyle: ['system','arial','serif'],
  surfaceStyle: ['white','soft','cream'],
  cornerStyle: ['square','soft','round'],
  buttonStyle: ['filled','outline']
};
export function availableSelectionOrders(nested) {
  return nested
    ? ['group-subgroup-frequency','subgroup-group-frequency','group-frequency-subgroup',
       'subgroup-frequency-group','frequency-group-subgroup','frequency-subgroup-group']
    : ['group-frequency','frequency-group'];
}
export function presentationSettings(input = {}) {
  const result = {};
  for (const [key, choices] of Object.entries(PRESENTATION_CHOICES)) {
    const value = input[key] ?? PRESENTATION_DEFAULTS[key];
    if (!choices.includes(value)) throw new Error('Invalid form presentation setting: ' + key);
    result[key] = value;
  }
  const orders = availableSelectionOrders(input.groupedSubcategory === true);
  // Settings created before the order selector use their original order.
  // Ignore an order from a different layout when switching presets.
  result.selectionOrder = orders.includes(input.selectionOrder) ? input.selectionOrder : orders[0];
  return result;
}
export function selectionLevels(settings) {
  return presentationSettings(settings).selectionOrder.split('-');
}
export function shouldAutoSelect(settings, level, count) {
  return count === 1 && (level === 'subgroup' ||
    ['auto_all','hide_all'].includes(settings.singleChoiceMode));
}
export function shouldHideChoice(settings, count) {
  return count === 1 && settings.singleChoiceMode === 'hide_all';
}
export function bookingSteps(settings) {
  const steps = settings.contactPlacement === 'last' ? ['bins','details'] : ['details','bins'];
  return settings.formFlow === 'wizard' ? [...steps,'review'] : steps;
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
  return { bookingLayout: layout, groupLabel, frequencyLabelText, groupedSubcategory, subgroupLabel,
    ...presentationSettings({ ...input, groupedSubcategory }) };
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

/** Each intermediate choice filters the existing service catalogue; the final
 * choice always resolves to exactly one website service ID (including duplicates
 * with the same labels/frequency). No unconfigured combinations are invented. */
export function selectionOptions(services, level, final, formatPrice) {
  if (!['group','subgroup','frequency'].includes(level)) throw new Error('Invalid selection level');
  if (!final && level !== 'frequency') {
    return groupBookingServices(services,level).map(group=>({value:group.key,label:group.label,services:group.services}));
  }
  if (!final) {
    const grouped = new Map();
    for (const service of services) {
      const schedule = readFrequency(service);
      const key = schedule.frequencyType + ':' + (schedule.frequencyInterval ?? '');
      if (!grouped.has(key)) grouped.set(key,{value:key,label:frequencyLabel(schedule.frequencyType,schedule.frequencyInterval),services:[]});
      grouped.get(key).services.push(service);
    }
    return [...grouped.values()].map(option=>{
      const prices = new Set(option.services.map(service=>service.pricePence));
      return {...option,label:option.label+(prices.size===1?' ('+formatPrice(option.services[0].pricePence)+')':'')};
    });
  }
  if (level === 'frequency') {
    const labels = groupedServiceOptions(services,formatPrice);
    return labels.map((option,index)=>({value:option.id,label:option.label,services:[services[index]]}));
  }
  const counts = new Map();
  for (const service of services) {
    const key = cleanGroup(service[level]).toLowerCase();
    counts.set(key,(counts.get(key)||0)+1);
  }
  return services.map(service=>{
    const label = cleanGroup(service[level]);
    return {value:service.id,label:label+(counts.get(label.toLowerCase())>1?' — '+service.name:'')+
      ' ('+formatPrice(service.pricePence)+')',services:[service]};
  });
}
