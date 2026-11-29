import { readFrequency, frequencyLabel } from './frequency.js?v=flex-frequency-20261129';
import { groupBookingServices, subgroupSelectionForGroup, groupedServiceOptions, DEFAULT_GROUP_LABEL, DEFAULT_SUBGROUP_LABEL, DEFAULT_FREQUENCY_LABEL } from './booking-layout.js?v=layout-choice-20261129';

import { MAX_BOOKING_LINES, MAX_BOOKING_QUANTITY, bookingQuantity, buildBookingCart, frequencySubtotals } from './booking-cart.js?v=empty-date-20261129';
import { emptyDateBounds, validateNextEmptyDate, formatEmptyDate } from './booking-date.js?v=empty-date-20261129';

const root = document.getElementById('booking-root');
const id = new URL(location.href).searchParams.get('id');
let config = null;
let submitting = false;

function node(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
function postHeight() {
  try { window.parent.postMessage({ type: 'bookingkit:height', height: document.documentElement.scrollHeight }, '*'); }
  catch { /* no embedding parent */ }
}
function status(text, bad = false) {
  let box = document.querySelector('.status');
  if (!box) {
    box = node('div', 'status'); root.querySelector('.widget-wrap')?.prepend(box);
  }
  box.textContent = text;
  box.classList.toggle('error', bad);
  postHeight();
}
function field(name, title, type, required, full) {
  const label = node('label', full ? 'full' : '');
  label.append(node('span', '', title));
  const input = node(name === 'notes' ? 'textarea' : 'input');
  input.name = name;
  if (input.tagName === 'INPUT') input.type = type || 'text';
  input.required = Boolean(required);
  if (name === 'customerName') input.autocomplete = 'name';
  if (name === 'email') input.autocomplete = 'email';
  if (name === 'phone') input.autocomplete = 'tel';
  if (name === 'postcode') input.autocomplete = 'postal-code';
  if (name === 'addressLine') input.autocomplete = 'street-address';
  label.append(input);
  return label;
}
function selectOption(value, label) {
  const option = node('option', '', label);
  option.value = value;
  return option;
}
function selectField(title, select) {
  const label = node('label', 'widget-select-field');
  label.append(node('span', '', title), select);
  return label;
}
function serviceSelectors(settings, formatPrice, quantityField, onChange) {
  const box = node('div', 'service-dropdowns');
  const choice = node('select');
  choice.required = true;
  if (settings.bookingLayout === 'grouped') {
    const groups = groupBookingServices(settings.services);
    const nested = settings.groupedSubcategory === true;
    const group = node('select');
    group.required = true;
    group.append(selectOption('', 'Select ' + (settings.groupLabel || DEFAULT_GROUP_LABEL).toLowerCase()));
    for (const item of groups) group.append(selectOption(item.key, item.label));
    const subgroup = nested ? node('select') : null;
    if (subgroup) subgroup.required = true;
    let subgroups = [];

    function updateChoices() {
      const selectedGroup = groups.find(item => item.key === group.value);
      const selectedSubgroup = nested ? subgroups.find(item => item.key === subgroup.value) : null;
      const available = nested ? selectedSubgroup?.services : selectedGroup?.services;
      choice.replaceChildren(selectOption('', available?.length ? 'Select frequency' :
        nested && selectedGroup ? 'Choose bin type / size first' : 'Choose a group first'));
      if (available?.length) {
        for (const item of groupedServiceOptions(available, formatPrice)) {
          choice.append(selectOption(item.id, item.label));
        }
      }
      choice.disabled = !available?.length;
      onChange();
    }
    function updateGroup() {
      if (nested) {
        const selected = groups.find(item => item.key === group.value);
        const result = subgroupSelectionForGroup(selected);
        subgroups = result.subgroups;
        subgroup.replaceChildren();
        // A single type needs no placeholder or additional customer action.
        if (!result.selectedKey) subgroup.append(selectOption('', selected
          ? 'Select ' + (settings.subgroupLabel || DEFAULT_SUBGROUP_LABEL).toLowerCase()
          : 'Choose a group first'));
        for (const item of subgroups) subgroup.append(selectOption(item.key, item.label));
        subgroup.value = result.selectedKey;
        subgroup.disabled = !subgroups.length;
      }
      // Changing any upstream choice discards the previous service ID.
      updateChoices();
    }
    group.addEventListener('change', updateGroup);
    const top = node('div', 'bin-select-top');
    top.append(selectField(settings.groupLabel || DEFAULT_GROUP_LABEL, group), quantityField);
    box.append(top);
    if (subgroup) {
      subgroup.addEventListener('change', updateChoices);
      box.append(selectField(settings.subgroupLabel || DEFAULT_SUBGROUP_LABEL, subgroup));
    }
    box.append(selectField(settings.frequencyLabelText || DEFAULT_FREQUENCY_LABEL, choice));
    updateGroup();
  } else {
    choice.append(selectOption('', 'Select a service'));
    for (const service of settings.services) {
      const schedule = readFrequency(service);
      choice.append(selectOption(service.id, service.name + ' — ' +
        frequencyLabel(schedule.frequencyType, schedule.frequencyInterval) +
        ' (' + formatPrice(service.pricePence) + ')'));
    }
    const top = node('div', 'bin-select-top');
    top.append(selectField('Service', choice), quantityField);
    box.append(top);
  }
  choice.addEventListener('change', onChange);
  return { box, getServiceId: () => choice.value };
}
function serviceCards(settings, formatPrice, rowId, quantityField, onChange) {
  const box = node('div', 'service-list bin-card-list');
  for (const service of settings.services) {
    const choice = node('label', 'service-choice');
    const radio = node('input');
    radio.type = 'radio';
    radio.name = 'service-choice-' + rowId;
    radio.value = service.id;
    radio.required = true;
    radio.addEventListener('change', onChange);
    const names = node('span');
    names.append(node('span', 'service-name', service.name));
    const schedule = readFrequency(service);
    names.append(node('small', '', frequencyLabel(schedule.frequencyType, schedule.frequencyInterval)));
    choice.append(radio, names, node('strong', '', formatPrice(service.pricePence)));
    box.append(choice);
  }
  box.append(quantityField);
  return { box, getServiceId: () => box.querySelector('input[type="radio"]:checked')?.value || '' };
}
function bookingBasket(settings, currency, onValidity) {
  const box = node('section', 'booking-basket');
  box.append(node('h2', '', 'Choose your services'),
    node('p', 'basket-note', 'Choose the next day each bin will be emptied. For different emptying dates, add separate bins. Your cleaning date is subject to confirmation.'));
  const list = node('div', 'booking-lines');
  const add = node('button', 'basket-add', '+ Add another bin');
  add.type = 'button';
  const summary = node('section', 'basket-summary');
  summary.setAttribute('aria-live', 'polite');
  const formatPrice = pence => currency.format(pence / 100);
  const rows = [];
  let nextId = 0;
  let currentCart = null;

  function selections() {
    return rows.map(row => ({ serviceId: row.getServiceId(), quantity: row.quantity.value, nextEmptyDate: row.emptyDate.value }));
  }
  function refresh() {
    const bounds = emptyDateBounds();
    for (const row of rows) {
      row.emptyDate.min = bounds.min;
      row.emptyDate.max = bounds.max;
    }
    const raw = selections();
    currentCart = null;
    let message = '';
    try { currentCart = buildBookingCart(settings.services, raw, { today: bounds.min }); }
    catch (error) {
      message = raw.some(item => !item.serviceId) ? 'Choose a service for every bin.' : error.message;
    }
    const completeRows = raw.filter(item => {
      if (!item.serviceId) return false;
      try {
        bookingQuantity(item.quantity);
        if (item.nextEmptyDate) validateNextEmptyDate(item.nextEmptyDate, bounds.min);
        return true;
      } catch { return false; }
    });
    let displayCart = currentCart;
    if (!displayCart && completeRows.length) {
      try { displayCart = buildBookingCart(settings.services, completeRows, { today: bounds.min, allowMissingDates: true }); } catch {}
    }
    summary.replaceChildren(node('h3', '', 'Pricing summary'));
    if (displayCart) {
      for (const item of displayCart.items) {
        const schedule = readFrequency(item);
        const line = node('div', 'basket-summary-line');
        const name = node('div', 'basket-item-name');
        name.append(node('span', '', item.quantity + ' × ' + item.name),
          node('small', '', frequencyLabel(schedule.frequencyType, schedule.frequencyInterval) +
            ' · ' + formatPrice(item.unitPricePence) + ' each'),
          node('small', 'basket-empty-date', item.nextEmptyDate
            ? 'Next emptied: ' + formatEmptyDate(item.nextEmptyDate)
            : 'Next emptying date not selected'));
        if (settings.bookingLayout === 'grouped' && settings.groupedSubcategory === true) {
          const service = settings.services.find(entry => entry.id === item.serviceId);
          if (service?.subgroup) name.append(node('small', '', [service.group, service.subgroup].filter(Boolean).join(' · ')));
        }
        line.append(name, node('strong', '', formatPrice(item.lineTotalPence)));
        summary.append(line);
      }
      const groups = frequencySubtotals(displayCart.items);
      if (groups.length > 1) {
        const subtotals = node('div', 'basket-subtotals');
        for (const group of groups) {
          const line = node('div', 'basket-summary-line');
          line.append(node('span', '', group.label), node('strong', '', formatPrice(group.totalPricePence)));
          subtotals.append(line);
        }
        summary.append(subtotals);
      }
      const total = node('div', 'basket-total');
      total.append(node('span', '', (currentCart ? 'Selected cleans' : 'Selected so far') +
        ' (' + displayCart.totalQuantity + ' ' + (displayCart.totalQuantity === 1 ? 'bin' : 'bins') + ')'),
        node('strong', '', formatPrice(displayCart.totalPricePence)));
      summary.append(total);
      if (groups.length > 1) summary.append(node('p', 'basket-note', 'Total for one clean of each selected bin. Different cleaning schedules are charged separately as applicable.'));
    }
    if (!currentCart) summary.append(node('p', 'basket-note', message || 'Select a bin to see pricing.'));
    add.disabled = rows.length >= MAX_BOOKING_LINES ||
      (currentCart !== null && currentCart.totalQuantity >= MAX_BOOKING_QUANTITY);
    rows.forEach((row, index) => {
      row.title.textContent = 'Bin ' + (index + 1);
      row.remove.hidden = rows.length === 1;
      row.remove.setAttribute('aria-label', 'Remove bin ' + (index + 1));
    });
    onValidity(Boolean(currentCart));
    postHeight();
  }

  function addRow() {
    if (rows.length >= MAX_BOOKING_LINES) return;
    const rowId = ++nextId;
    const card = node('div', 'booking-line');
    const header = node('div', 'booking-line-heading');
    const title = node('strong', '', 'Bin ' + (rows.length + 1));
    const remove = node('button', 'basket-remove', 'Remove');
    remove.type = 'button';
    header.append(title, remove);
    const quantity = node('input');
    quantity.type = 'number';
    quantity.inputMode = 'numeric';
    quantity.min = '1';
    quantity.max = String(MAX_BOOKING_QUANTITY);
    quantity.step = '1';
    quantity.value = '1';
    quantity.required = true;
    quantity.addEventListener('input', refresh);
    const quantityField = selectField('Quantity', quantity);
    const chooser = ['dropdown', 'grouped'].includes(settings.bookingLayout)
      ? serviceSelectors(settings, formatPrice, quantityField, refresh)
      : serviceCards(settings, formatPrice, rowId, quantityField, refresh);
    const emptyDate = node('input');
    emptyDate.type = 'date';
    emptyDate.required = true;
    const bounds = emptyDateBounds();
    emptyDate.min = bounds.min;
    emptyDate.max = bounds.max;
    emptyDate.addEventListener('input', refresh);
    emptyDate.addEventListener('change', refresh);
    const dateField = selectField('Next bin emptying date *', emptyDate);
    dateField.classList.add('bin-empty-date');
    dateField.append(node('small', 'basket-note', 'Select the next collection date for all bins on this row.'));
    const row = { card, title, remove, quantity, emptyDate, getServiceId: chooser.getServiceId };
    remove.addEventListener('click', () => {
      if (rows.length <= 1) return;
      rows.splice(rows.indexOf(row), 1);
      card.remove();
      refresh();
    });
    card.append(header, chooser.box, dateField);
    rows.push(row);
    list.append(card);
    refresh();
  }
  add.addEventListener('click', addRow);
  box.append(list, add, summary);
  addRow();
  return { box, selections, valid: () => Boolean(currentCart), refresh };
}
function render(data) {
  config = data;
  root.replaceChildren();
  const settings = data.settings;
  const wrap = node('div', 'widget-wrap');
  wrap.style.setProperty('--accent', settings.accent || '#16b8a6');
  wrap.append(node('div', 'widget-kicker', data.businessName.toUpperCase()));
  wrap.append(node('h1', '', settings.heading));
  wrap.append(node('p', '', settings.description || 'Request your booking below.'));
  const form = node('form');
  const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: settings.currency || 'GBP' });
  const submit = node('button', '', 'Request booking →');
  submit.type = 'submit';
  const basket = bookingBasket(settings, currency, valid => {
    submit.disabled = !data.available || submitting || !valid;
  });
  const details = node('div', 'details');
  details.append(
    field('customerName', 'Full name *', 'text', true),
    field('email', 'Email address' + (settings.emailRequired ? ' *' : ''), 'email', settings.emailRequired),
    field('phone', 'Phone number' + (settings.phoneRequired ? ' *' : ''), 'tel', settings.phoneRequired),
    field('postcode', 'Postcode *', 'text', true),
    field('addressLine', 'Full address *', 'text', true, true)
  );
  if (settings.notesEnabled) details.append(field('notes', 'Additional notes', null, false, true));
  form.append(details);
  form.append(basket.box, submit);
  submit.disabled = !data.available || !basket.valid();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting || !data.available) return;
    basket.refresh();
    if (!basket.valid()) return;
    const values = new FormData(form);
    const booking = Object.fromEntries(['customerName','email','phone','postcode','addressLine','notes']
      .filter(key => values.has(key)).map(key => [key, values.get(key)]));
    booking.items = basket.selections();
    submitting = true;
    submit.disabled = true;
    submit.textContent = 'Submitting…';
    try {
      const r = await fetch('/api/submit-booking', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ widgetId: id, clientRef: crypto.randomUUID(), booking })
      });
      const result = await r.json();
      if (!r.ok || !result.ok) throw new Error(result.error || 'Unable to confirm booking');
      form.replaceChildren(node('h2', '', 'Booking confirmed'));
      status('Your booking reference: ' + result.reference);
    } catch (error) { status(error.message, true); }
    finally { submitting = false; submit.textContent = 'Request booking →'; submit.disabled = !data.available || !basket.valid(); }
  });
  wrap.append(form);
  wrap.append(node('div', 'powered', 'Powered by BookingKit'));
  root.append(wrap);
  if (!data.available) status('Online bookings are not currently available. Please contact the business directly.');
  postHeight();
}
async function initialize() {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(id || '')) throw new Error('Invalid booking form');
    const r = await fetch('/api/public-widget?id=' + encodeURIComponent(id), { cache: 'no-store' });
    if (!r.ok) throw new Error('Booking form unavailable');
    render(await r.json());
  } catch (error) {
    root.replaceChildren(node('div', 'status error', error.message));
    postHeight();
  }
}
const observer = new MutationObserver(postHeight);
observer.observe(document.body, { subtree: true, childList: true });
window.addEventListener('resize', postHeight);
initialize();
