/**
 * Pure, server-side customer matching for UK addresses.
 * No network, persistence or side effects. Never return personal data to client.
 * An exact property match still needs identity verification. Uncertainty means
 * needs_review, NEVER a new customer or an automatic existing-customer write.
 */
const postcodePattern = /(?:GIR\s*0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})(?![A-Z0-9])/gi;

function string(v, max = 200) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export function ukPostcode(value) {
  const matches = string(value, 350).toUpperCase().match(postcodePattern);
  if (!matches) return null;
  return matches[matches.length - 1].replace(/\s/g, '');
}
function lower(v) { return string(v).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim(); }
function identityName(v) { return lower(v).replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
function emailValue(v) { return lower(v); }
function phoneValue(v) {
  let number = string(v, 35).replace(/[^\d+]/g, '');
  if (number.startsWith('+44')) number = '0' + number.slice(3);
  else if (number.startsWith('0044')) number = '0' + number.slice(4);
  return number.replace(/\D/g, '');
}
export function addressText(value) {
  if (typeof value === 'string') return string(value, 350);
  if (value && typeof value === 'object') {
    return string(value.addressDescription || value.text || value.formattedAddress || value.fullAddress || '', 350);
  }
  return '';
}
export function propertyKey(address, postcode) {
  const post = ukPostcode(postcode || addressText(address));
  if (!post) return null;
  const street = addressText(address).replace(postcodePattern, '').trim().replace(/^[,\s]+|[,\s]+$/g, '');
  // Treat flats and apartments specially; never merge two units at one number.
  const flat = street.match(/^(?:FLAT|APT|APARTMENT|UNIT|SUITE)\s+([0-9]{1,5}[A-Z]?)\s*,?\s+(\d{1,6}[A-Z]?)(?=[\s,\/]|$)/i);
  if (flat) return post + ':' + flat[2].toUpperCase() + ':FLAT' + flat[1].toUpperCase();
  if (/^(?:FLAT|APT|APARTMENT|UNIT|SUITE)\b/i.test(street)) return null;
  const house = street.match(/^(?:NO\.?\s*)?(\d{1,6}[A-Z]?)(?=[\s,\/]|$)/i);
  if (!house) return null;
  return post + ':' + house[1].toUpperCase() + ':MAIN';
}
export function parseLookup(value) {
  if (!value || typeof value !== 'object') throw new Error('Enter customer details');
  const customerName = string(value.customerName, 100);
  const addressLine = string(value.addressLine, 200);
  const postcode = string(value.postcode, 24).toUpperCase();
  const email = string(value.email, 180);
  const phone = string(value.phone, 35);
  if (customerName.length < 2) throw new Error('Enter a full customer name');
  if (addressLine.length < 3 || !ukPostcode(postcode) ||
      ukPostcode(postcode) !== postcode.replace(/\s/g, '')) {
    throw new Error('Enter a full UK postcode and an address');
  }
  if (!propertyKey(addressLine, postcode)) {
    throw new Error('Start the address with the house number (or Flat 2, 12 Street)');
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email');
  if (!email && !phone) throw new Error('Enter a phone number or email for a safer identity check');
  if (phone && phoneValue(phone).length < 9) throw new Error('Enter a valid phone number');
  return { customerName, addressLine, postcode, email, phone };
}
function matchingEmail(customer,lookup){
  const email=emailValue(lookup.email);
  return !!email&&emailValue(customer?.email)===email;
}
function matchingPhone(customer,lookup){
  const phone=phoneValue(lookup.phone);
  return phone.length>=9&&[customer?.phoneNumber,customer?.phoneNumberOther].some(p=>phoneValue(p)===phone);
}
export function matchesContact(customer,lookup){
  return matchingEmail(customer,lookup)||matchingPhone(customer,lookup);
}
function matchIdentity(row,lookup){
  const name=identityName(lookup.customerName);
  return !!name&&identityName(row?.name)===name;
}
// Require a positive identity signal at the exact property. A separate
// account sharing a submitted contact must still block the match.
function corroboration(row,lookup){
  if(matchIdentity(row,lookup))return 'property_and_name';
  if(matchingEmail(row,lookup))return 'property_and_email';
  if(matchingPhone(row,lookup))return 'property_and_phone';
  return null;
}
function isInactive(row) {
  const status = lower(row?.status);
  return ['inactive', 'disabled', 'deactivated', 'archived', 'cancelled', 'canceled'].includes(status);
}
function redacted(status, reason) { return { status, reason }; }

/**
 * Input customer rows are privately retrieved by the server. Only return
 * high-level classification and reason codes. No customer IDs or PII.
 */
export function classifyCustomerMatch(lookup, rows) {
  const target = propertyKey(lookup.addressLine, lookup.postcode);
  if (!target) return redacted('needs_review', 'invalid_property');
  const postcode = ukPostcode(lookup.postcode);
  const property = [];
  const contactElsewhere = [];
  const unknownAddress = [];
  for (const row of rows) {
    const addr = addressText(row?.address);
    const current = propertyKey(addr, null);
    if (current === target) property.push(row);
    else if (matchesContact(row, lookup)) {
      if (!current || ukPostcode(addr) === postcode) unknownAddress.push(row);
      else contactElsewhere.push(row);
    }
  }
  if (property.length > 1) return redacted('needs_review', 'multiple_customers_at_property');
  if (property.length === 1) {
    const candidate = property[0];
    if (typeof candidate?._id !== 'string' || !candidate._id) {
      return redacted('needs_review', 'incomplete_customer_record');
    }
    if (contactElsewhere.length || unknownAddress.length) {
      return redacted('needs_review', 'identity_conflict');
    }
    const reason=corroboration(candidate,lookup);
    if(!reason)return redacted('needs_review','same_property_different_name');
    if (isInactive(candidate)) return redacted('reactivation_required', 'inactive_existing_customer');
    if (!['active', 'enabled'].includes(lower(candidate?.status))) {
      return redacted('needs_review', 'unrecognised_customer_status');
    }
    return redacted('matched', reason);
  }
  if (contactElsewhere.length || unknownAddress.length) return redacted('needs_review', 'possible_existing_identity');
  return redacted('not_found', 'complete_scan_no_match');
}
