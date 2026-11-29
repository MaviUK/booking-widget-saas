// Pure service-designer model. Squeegee identifiers remain private mappings;
// generated website option identifiers are independent from the external IDs.
import { explicitServiceFrequency, frequencySettings, savedFrequencySettings } from './frequency.js?v=flex-frequency-20261129';
import { cleanGroup } from './booking-layout.js?v=subcategory-20261129';
export const MAX_SERVICES = 100;
const WEBSITE_ID = /^[a-z0-9-]{1,40}$/;
const SQUEEGEE_ID = /^[a-zA-Z0-9_-]{6,100}$/;


export function makeServiceDrafts(services) {
  return (Array.isArray(services) ? services : []).map(service => ({
    id: service.id,
    name: service.name,
    price: (service.pricePence / 100).toFixed(2),
    cadence: service.cadence,
    ...(service.cadence === 'custom' ? { frequencyType: service.frequencyType, frequencyInterval: service.frequencyInterval } : {}),
    ...(cleanGroup(service.group) ? { group: cleanGroup(service.group) } : {}),
    ...(cleanGroup(service.subgroup) ? { subgroup: cleanGroup(service.subgroup) } : {}),
    squeegeeServiceId: service.squeegeeServiceId || null
  }));
}

export function newServiceDraft(id, catalogEntry = null) {
  if (typeof id !== 'string' || !WEBSITE_ID.test(id)) throw new Error('Invalid website service ID');
  if (catalogEntry && (typeof catalogEntry.id !== 'string' ||
      !SQUEEGEE_ID.test(catalogEntry.id) || catalogEntry.id === id ||
      typeof catalogEntry.description !== 'string' || !catalogEntry.description.trim())) {
    throw new Error('Choose a valid service from Squeegee');
  }
  const imported = explicitServiceFrequency(catalogEntry?.defaultFrequency);
  return {
    id, name: catalogEntry ? catalogEntry.description.trim().slice(0, 70) : '',
    price: '', ...(imported ? frequencySettings(imported.frequencyType, imported.frequencyInterval) : { cadence: '' }),
    squeegeeServiceId: catalogEntry?.id || null
  };
}

/**
 * Update the selected mapping and copy its name only on an explicit change.
 * Keep the independent website ID, price and frequency as configured.
 * Removing a mapping does not erase the customer-facing name.
 */
export function changeServiceMapping(draft, catalog, selectedId) {
  if (!draft || typeof draft !== 'object') throw new Error('Invalid booking option');
  if (!selectedId) return { ...draft, squeegeeServiceId: null };
  const entry = Array.isArray(catalog) ? catalog.find(item => item?.id === selectedId) : null;
  if (!entry || typeof entry.id !== 'string' || !SQUEEGEE_ID.test(entry.id) ||
      typeof entry.description !== 'string' || !entry.description.trim()) {
    throw new Error('Choose a valid service from the loaded Squeegee catalogue');
  }
  if (draft.squeegeeServiceId === entry.id) return { ...draft };
  return { ...draft, squeegeeServiceId: entry.id, name: entry.description.trim().slice(0, 70) };
}

export function serviceSettingsFromDrafts(drafts) {
  if (!Array.isArray(drafts) || drafts.length < 1 || drafts.length > MAX_SERVICES) {
    throw new Error('Choose between 1 and ' + MAX_SERVICES + ' booking services');
  }
  const used = new Set();
  return drafts.map(draft => {
    const id = typeof draft?.id === 'string' ? draft.id : '';
    const name = typeof draft?.name === 'string' ? draft.name.trim() : '';
    if (!WEBSITE_ID.test(id) || used.has(id) || !name || name.length > 70) {
      throw new Error('Enter a valid service name for every booking option');
    }
    used.add(id);
    const price = typeof draft.price === 'string' ? draft.price.trim() : '';
    const pricePence = Math.round(Number(price) * 100);
    if (!/^\d+(?:\.\d{1,2})?$/.test(price) || !Number.isSafeInteger(pricePence) ||
        pricePence < 0 || pricePence > 10000000) {
      throw new Error('Enter a valid price in pounds for ' + name);
    }
    let schedule;
    try { schedule = savedFrequencySettings(draft); }
    catch (error) { throw new Error(error.message + ' for ' + name); }
    const squeegeeServiceId = draft.squeegeeServiceId || null;
    if (squeegeeServiceId && (typeof squeegeeServiceId !== 'string' || !SQUEEGEE_ID.test(squeegeeServiceId))) {
      throw new Error('Choose a valid Squeegee mapping for ' + name);
    }
    const group = cleanGroup(draft.group);
    const subgroup = cleanGroup(draft.subgroup);
    return { id, name, pricePence, ...schedule, squeegeeServiceId, ...(group ? { group } : {}), ...(subgroup ? { subgroup } : {}) };
  });
}
