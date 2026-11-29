/**
 * Shared, side-effect-free basket validation and arithmetic.
 * A selection is a website service ID, quantity and customer-reported emptying date.
 * Descriptions, prices and frequencies always come from the saved catalogue.
 */
import { savedFrequencySettings, readFrequency, frequencyLabel } from './frequency.js?v=flex-frequency-20261129';

import { ukBookingToday, validateNextEmptyDate } from './booking-date.js?v=empty-date-20261129';

export const MAX_BOOKING_LINES = 20;
export const MAX_BOOKING_QUANTITY = 100;

export function bookingQuantity(value) {
  const quantity = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_BOOKING_QUANTITY) {
    throw new Error('Enter a whole-number quantity between 1 and ' + MAX_BOOKING_QUANTITY);
  }
  return quantity;
}

export function buildBookingCart(services, selections, {today = ukBookingToday(), allowMissingDates = false} = {}) {
  if (!Array.isArray(selections) || !selections.length || selections.length > MAX_BOOKING_LINES) {
    throw new Error('Choose between 1 and ' + MAX_BOOKING_LINES + ' booking lines');
  }
  const catalogue = new Map((services || []).map(service => [service.id, service]));
  const grouped = new Map();
  let totalQuantity = 0;
  let totalPricePence = 0;
  for (const selection of selections) {
    if (!selection || typeof selection !== 'object' || typeof selection.serviceId !== 'string') {
      throw new Error('Choose an available service for every booking line');
    }
    const service = catalogue.get(selection.serviceId);
    if (!service) throw new Error('Choose an available service for every booking line');
    const quantity = bookingQuantity(selection.quantity);
    // Blank dates may be allowed only for the incomplete browser price preview.
    const nextEmptyDate = allowMissingDates && (selection.nextEmptyDate === '' || selection.nextEmptyDate == null)
      ? null : validateNextEmptyDate(selection.nextEmptyDate,today);
    const unitPricePence = service.pricePence;
    if (!Number.isSafeInteger(unitPricePence) || unitPricePence < 0 || unitPricePence > 10000000) {
      throw new Error('A selected service has an invalid price');
    }
    totalQuantity += quantity;
    if (totalQuantity > MAX_BOOKING_QUANTITY) {
      throw new Error('A booking can include up to ' + MAX_BOOKING_QUANTITY + ' items');
    }
    const lineTotalPence = unitPricePence * quantity;
    totalPricePence += lineTotalPence;
    const lineKey = JSON.stringify([service.id,nextEmptyDate]);
    const existing = grouped.get(lineKey);
    if (existing) {
      existing.quantity += quantity;
      existing.lineTotalPence += lineTotalPence;
    } else {
      grouped.set(lineKey, {
        serviceId: service.id, name: service.name, quantity, unitPricePence, lineTotalPence, nextEmptyDate,
        ...savedFrequencySettings(service)
      });
    }
  }
  return { items: [...grouped.values()], totalQuantity, totalPricePence };
}

/** Distinguish prices for different recurring frequencies from one-off fees. */
export function frequencySubtotals(items) {
  const groups = new Map();
  for (const item of items) {
    const schedule = readFrequency(item);
    const key = schedule.frequencyType + ':' + (schedule.frequencyInterval ?? '');
    if (!groups.has(key)) groups.set(key, {
      label: frequencyLabel(schedule.frequencyType, schedule.frequencyInterval),
      totalPricePence: 0
    });
    groups.get(key).totalPricePence += item.lineTotalPence;
  }
  return [...groups.values()];
}
