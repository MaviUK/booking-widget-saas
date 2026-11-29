import { readFrequency, frequencyLabel } from './frequency.js?v=flex-frequency-20261129';
import { groupBookingServices, groupedServiceOptions, DEFAULT_GROUP_LABEL, DEFAULT_FREQUENCY_LABEL } from './booking-layout.js?v=grouped-layout-20261129';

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
function serviceSelectors(settings, currency) {
  const box = node('div', 'service-dropdowns');
  const formatPrice = pence => currency.format(pence / 100);
  const choice = node('select');
  choice.name = 'serviceId';
  choice.required = true;
  const pricing = node('div', 'selection-price');
  pricing.setAttribute('aria-live', 'polite');
  function updatePrice() {
    const selected = settings.services.find(service => service.id === choice.value);
    pricing.replaceChildren(node('span', '', selected ? 'Price per clean' : 'Select a service to see pricing'));
    if (selected) pricing.append(node('strong', '', formatPrice(selected.pricePence)));
    postHeight();
  }
  if (settings.bookingLayout === 'grouped') {
    const groups = groupBookingServices(settings.services);
    const group = node('select');
    group.required = true;
    group.append(selectOption('', 'Select ' + (settings.groupLabel || DEFAULT_GROUP_LABEL).toLowerCase()));
    for (const item of groups) group.append(selectOption(item.key, item.label));
    function updateChoices() {
      const selected = groups.find(item => item.key === group.value);
      choice.replaceChildren(selectOption('', selected ? 'Select frequency' : 'Choose a group first'));
      if (selected) {
        for (const item of groupedServiceOptions(selected.services, formatPrice)) {
          choice.append(selectOption(item.id, item.label));
        }
      }
      choice.disabled = !selected;
      updatePrice();
    }
    group.addEventListener('change', updateChoices);
    box.append(selectField(settings.groupLabel || DEFAULT_GROUP_LABEL, group),
      selectField(settings.frequencyLabelText || DEFAULT_FREQUENCY_LABEL, choice));
    updateChoices();
  } else {
    choice.append(selectOption('', 'Select a service'));
    for (const service of settings.services) {
      const schedule = readFrequency(service);
      choice.append(selectOption(service.id, service.name + ' — ' +
        frequencyLabel(schedule.frequencyType, schedule.frequencyInterval) +
        ' (' + formatPrice(service.pricePence) + ')'));
    }
  }
  if (settings.bookingLayout !== 'grouped') box.append(selectField('Service', choice));
  choice.addEventListener('change', updatePrice);
  box.append(pricing);
  updatePrice();
  return box;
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
  const services = node('div', 'service-list');
  const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: settings.currency || 'GBP' });
  const useDropdowns = ['dropdown', 'grouped'].includes(settings.bookingLayout);
  if (!useDropdowns) settings.services.forEach((service, index) => {
    const choice = node('label', 'service-choice');
    const radio = node('input');
    radio.type = 'radio'; radio.name = 'serviceId'; radio.value = service.id; radio.required = true;
    if (index === 0) radio.checked = true;
    const names = node('span');
    names.append(node('span', 'service-name', service.name));
    const schedule = readFrequency(service);
    names.append(node('small', '', frequencyLabel(schedule.frequencyType, schedule.frequencyInterval)));
    choice.append(radio, names, node('strong', '', currency.format(service.pricePence / 100)));
    services.append(choice);
  });
  if (!useDropdowns) form.append(services);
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
  if (useDropdowns) form.append(serviceSelectors(settings, currency));
  const submit = node('button', '', 'Request booking →');
  submit.type = 'submit';
  submit.disabled = !data.available;
  form.append(submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting || !data.available) return;
    const values = new FormData(form);
    const booking = Object.fromEntries(values.entries());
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
    finally { submitting = false; submit.textContent = 'Request booking →'; submit.disabled = !data.available; }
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
