import { normaliseSchedule, approvedTownOptions } from '../assets/scheduling.js';
import { townKey } from '../assets/backup-round-analysis.js';
import { createHash } from 'node:crypto';
import { savedFrequencySettings } from '../assets/frequency.js';
import { bookingLayoutSettings, cleanGroup } from '../assets/booking-layout.js';
import { buildBookingCart } from '../assets/booking-cart.js';

export const defaultSettings = {
  heading: 'Book a clean',
  description: 'Choose a service and request your booking online.',
  accent: '#16b8a6',
  currency: 'GBP',
  services: [{ id: 'standard-clean', name: 'Standard clean', pricePence: 1500, cadence: 'one_off', squeegeeServiceId: null }],
  allowedOrigins: [],
  emailRequired: true,
  phoneRequired: false,
  notesEnabled: true,
  termsEnabled: false,
  termsText: '',
  termsUrl: '',
  schedule: { mode: 'manual' }
};

// BookingKit is free during its initial launch. Payment integration is deferred.
export const ACCESS_MODE = 'free';

// Dormant future billing helper. Not used by any booking or account route
// during the free launch. Reintroducing payment gating requires a new release.
export function entitled(subscription, now = Date.now()) {
  if (!subscription) return false;
  const inFuture = (v) => !!v && new Date(v).getTime() > now;
  if (subscription.status === 'active') return inFuture(subscription.paid_through_at);
  if (subscription.status === 'trialing') return inFuture(subscription.trial_ends_at);
  if (subscription.status === 'past_due') return inFuture(subscription.grace_until);
  return false;
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
// Terms are owned by each business. Never render supplied text as HTML.
function termsSettings(input) {
  const termsEnabled=input.termsEnabled===true;
  const termsText=text(input.termsText,6000);
  const rawUrl=text(input.termsUrl,1000);
  let termsUrl='';
  if(rawUrl){
    let url;
    try{url=new URL(rawUrl);}catch{throw Error('Enter a valid terms and conditions website link.');}
    if(url.protocol!=='https:'||url.username||url.password)throw Error('Use an HTTPS terms and conditions link.');
    termsUrl=url.href;
  }
  if(termsEnabled&&!termsText&&!termsUrl)throw Error('Add your terms text or a link before requiring acceptance.');
  return {termsEnabled,termsText,termsUrl};
}
function publicTerms(settings){
  const t=termsSettings(settings);
  if(!t.termsEnabled)return {termsEnabled:false};
  return {...t,termsVersion:createHash('sha256').update(JSON.stringify([t.termsText,t.termsUrl])).digest('hex')};
}
export function normaliseSettings(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid settings');
  const services = Array.isArray(input.services) ? input.services : [];
  if (services.length < 1 || services.length > 100) throw new Error('Choose 1–100 services');
  const ids = new Set();
  const formattedServices = services.map((s, i) => {
    const name = text(s.name, 70);
    const id = text(s.id, 40);
    const pricePence = Number(s.pricePence);
    const schedule = savedFrequencySettings(s);
    if (!name || !/^[a-z0-9-]+$/.test(id) || ids.has(id)) throw new Error('Service names and IDs must be unique');
    if (!Number.isSafeInteger(pricePence) || pricePence < 0 || pricePence > 10000000) throw new Error('Invalid price');
    const squeegeeServiceId = typeof s.squeegeeServiceId === 'string' && s.squeegeeServiceId.trim()
      ? s.squeegeeServiceId.trim() : null;
    if (squeegeeServiceId && !/^[a-zA-Z0-9_-]{6,100}$/.test(squeegeeServiceId)) {
      throw new Error('Invalid Squeegee service mapping');
    }
    ids.add(id);
    const group = cleanGroup(s.group);
    const subgroup = cleanGroup(s.subgroup);
    return { id, name, pricePence, ...schedule, squeegeeServiceId, ...(group ? { group } : {}), ...(subgroup ? { subgroup } : {}) };
  });
  const originInputs = Array.isArray(input.allowedOrigins) ? input.allowedOrigins : [];
  if (originInputs.length > 20) throw new Error('Too many domains');
  const allowedOrigins = [...new Set(originInputs.map((raw) => {
    let url;
    try { url = new URL(String(raw).trim()); } catch { throw new Error('Invalid approved website URL'); }
    if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error('Enter a website origin, not a page URL');
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) throw new Error('Use an HTTPS website URL');
    return url.origin;
  }))];
  const accent = /^#[0-9a-fA-F]{6}$/.test(input.accent) ? input.accent : defaultSettings.accent;
  return {
    heading: text(input.heading, 90) || defaultSettings.heading,
    description: text(input.description, 200),
    accent, currency: 'GBP', services: formattedServices, allowedOrigins,
    ...bookingLayoutSettings(input, formattedServices),
    emailRequired: input.emailRequired !== false,
    phoneRequired: input.phoneRequired === true,
    notesEnabled: input.notesEnabled !== false,
    ...termsSettings(input),
    schedule: normaliseSchedule(input.schedule)
  };
}


/**
 * Public form fields only. Never send Squeegee IDs, website origins, or internal
 * integration settings to an unauthenticated booking-widget visitor.
 */
export function publicSettings(settings) {
  return {
    heading: settings.heading,
    description: settings.description,
    accent: settings.accent,
    currency: settings.currency,
    ...bookingLayoutSettings(settings, settings.services),
    services: settings.services.map(service => ({
      id: service.id, name: service.name, pricePence: service.pricePence,
      ...savedFrequencySettings(service),
      ...(cleanGroup(service.group) ? { group: cleanGroup(service.group) } : {}),
      ...(cleanGroup(service.subgroup) ? { subgroup: cleanGroup(service.subgroup) } : {})
    })),
    emailRequired: settings.emailRequired,
    phoneRequired: settings.phoneRequired,
    notesEnabled: settings.notesEnabled,
    cleaningEstimates: ['backup','rounds'].includes(settings.schedule?.mode),
    ...(settings.schedule?.mode==='backup'&&settings.schedule.areaMode==='town'?{townOptions:approvedTownOptions(settings.schedule)}:{}),
    ...publicTerms(settings)
  };
}

function normaliseContact(input, settings) {
  if (!input || typeof input !== 'object') throw new Error('Invalid booking');
  const customerName = text(input.customerName, 100);
  const email = text(input.email, 180);
  const phone = text(input.phone, 35);
  const addressLine = text(input.addressLine, 200);
  const postcode = text(input.postcode, 24);
  const notes = settings.notesEnabled ? text(input.notes, 500) : '';
  if (customerName.length < 2 || addressLine.length < 4 || !postcode) throw new Error('Enter your name, address and postcode');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email');
  if (settings.emailRequired && !email) throw new Error('Email is required');
  if (settings.phoneRequired && !phone) throw new Error('Phone number is required');
  if (!email && !phone) throw new Error('Enter an email or phone number');
  return { customerName, email, phone, addressLine, postcode, notes };
}

// Owner diagnostics intentionally retain the single-service interface.
export function normaliseBooking(input, settings) {
  const contact = normaliseContact(input, settings);
  const service = settings.services.find((s) => s.id === input.serviceId);
  if (!service) throw new Error('Choose an available service');
  return { ...contact, serviceId: service.id, pricePence: service.pricePence, ...savedFrequencySettings(service) };
}

/** Public booking submissions use one contact and a server-priced basket.
 * Single-service requests default to quantity one but require an emptying date.
 * The production write connector must consume every item before it is enabled.
 */
export function normaliseBookingRequest(input, settings, { preview = false } = {}) {
  const contact = normaliseContact(input, settings);
  if(settings.schedule?.mode==='backup'&&settings.schedule.areaMode==='town'){
    const town=townKey(input.town),allowed=approvedTownOptions(settings.schedule).map(townKey);
    if(!town||!allowed.includes(town))throw Error('Choose a town covered by this business.');
    contact.town=town;
  }
  const selections = Object.hasOwn(input, 'items') ? input.items : [
    { serviceId: input.serviceId, quantity: Object.hasOwn(input, 'quantity') ? input.quantity : 1, nextEmptyDate: input.nextEmptyDate }
  ];
  const terms=publicTerms(settings);
  let acceptance={};
  if(terms.termsEnabled&&!preview){
    if(input.termsAccepted!==true||input.termsVersion!==terms.termsVersion)
      throw Error('Accept the current terms and conditions before booking.');
    acceptance={termsAcceptance:{acceptedAt:new Date().toISOString(),version:terms.termsVersion,
      text:terms.termsText,url:terms.termsUrl}};
  }
  return { ...contact, ...buildBookingCart(settings.services, selections), ...acceptance };
}
