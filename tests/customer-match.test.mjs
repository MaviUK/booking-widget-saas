import test from 'node:test';
import assert from 'node:assert/strict';
import { ukPostcode, propertyKey, parseLookup, classifyCustomerMatch } from '../lib/customer-match.mjs';
import { previewCustomerMatch } from '../lib/squeegee-customers.mjs';

const lookup = {
  customerName: 'Example Person',
  addressLine: '12 South Road',
  postcode: 'BT20 1AB',
  email: 'person@example.test',
  phone: '07700123456'
};
const customer = {
  _id: 'abc123', name: 'Example Person',
  address: { addressDescription: '12 S Rd, Bangor, BT20 1AB' },
  email: 'person@example.test', phoneNumber: '07700123456',
  status: 'active'
};
const pageId = '11111111-1111-4111-8111-111111111111';
function mockPages(pages) {
  const requests = [];
  const request = async (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://api02.sqgee.com');
    assert.equal(parsed.pathname, '/api/v3/public/customers');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer example-key');
    const page = Number(parsed.searchParams.get('page'));
    requests.push(page);
    const value = pages[page - 1];
    if (!value) throw new Error('Unexpected page number');
    return {
      ok: true, status: 200,
      json: async () => ({
        success: true,
        data: {
          customers: value.customers,
          hasMore: !!value.hasMore,
          page,
          pageSize: 100,
          pagedRequestId: value.hasMore ? pageId : pageId
        }
      })
    };
  };
  return { request, requests };
}

test('address matching uses house number and full postcode, ignoring street abbreviations', () => {
  assert.equal(ukPostcode('Bangor BT20 1AB'), 'BT201AB');
  assert.equal(propertyKey('12 South Road', 'BT20 1AB'), propertyKey('12 S Rd, Bangor BT20 1AB'));
  assert.notEqual(propertyKey('12 South Road', 'BT20 1AB'), propertyKey('13 South Rd', 'BT20 1AB'));
  assert.notEqual(propertyKey('12 South Road', 'BT20 1AB'), propertyKey('12 South Rd', 'BT20 1AC'));
});
test('flat number is part of the property identity', () => {
  assert.notEqual(propertyKey('Flat 2, 12 South Road', 'BT20 1AB'), propertyKey('Flat 3, 12 South Road', 'BT20 1AB'));
  assert.notEqual(propertyKey('Flat 2, 12 South Road', 'BT20 1AB'), propertyKey('12 South Road', 'BT20 1AB'));
});
test('normalises UK +44 and local phone numbers', () => {
  assert.equal(classifyCustomerMatch({ ...lookup, phone: '+44 7700 123456', email: '' }, [customer]).status, 'matched');
});
test('finds an existing active customer without exposing identifiable details', () => {
  const result = classifyCustomerMatch(lookup, [customer]);
  assert.deepEqual(result, { status: 'matched', reason: 'property_and_name' });
  const text = JSON.stringify(result);
  assert.ok(!text.includes('person@example'));
  assert.ok(!text.includes('abc123'));
});
test('address alone without a matching name, email or phone requires review', () => {
  const result = classifyCustomerMatch({ ...lookup, customerName: 'Different Resident', email:'different@example.test',phone:'07700900999' }, [customer]);
  assert.deepEqual(result, { status: 'needs_review', reason: 'same_property_different_name' });
});
test('two Squeegee accounts at the same property cannot auto-match', () => {
  const another = { ...customer, _id: 'other', name: 'Different Resident', email: 'other@example.test' };
  assert.equal(classifyCustomerMatch(lookup, [customer, another]).reason, 'multiple_customers_at_property');
});
test('matching email at another property is not a safe existing customer match', () => {
  const other = { ...customer, address: { addressDescription: '40 Main Street, BT20 1AB' } };
  assert.equal(classifyCustomerMatch(lookup, [other]).reason, 'possible_existing_identity');
});
test('inactive customer must be reactivated manually', () => {
  assert.deepEqual(classifyCustomerMatch(lookup, [{ ...customer, status: 'inactive' }]),
    { status: 'reactivation_required', reason: 'inactive_existing_customer' });
});
test('complete scan with no matching property or contact returns only a preview', () => {
  const other = {
    ...customer, address: { addressDescription: '40 Main Street, BT20 1AB' },
    name: 'Other Person', email: 'other@example.test', phoneNumber: '07000000000'
  };
  assert.equal(classifyCustomerMatch(lookup, [other]).status, 'not_found');
});
test('rejects badly formed property inputs', () => {
  assert.throws(() => parseLookup({ ...lookup, addressLine: 'South Road' }), /Start the address/);
  assert.throws(() => parseLookup({ ...lookup, postcode: '123456' }), /full UK postcode/);
});
test('paginated list performs GET-only read and finishes before marking a match', async () => {
  const other = {
    ...customer, address: { addressDescription: '40 Main Street, BT20 1AB' },
    name: 'Other Person', email: 'other@example.test', phoneNumber: '07000000000'
  };
  const { request, requests } = mockPages([
    { customers: [other], hasMore: true },
    { customers: [customer], hasMore: false }
  ]);
  const result = await previewCustomerMatch('example-key', lookup, request);
  assert.equal(result.status, 'matched');
  assert.deepEqual(requests, [1,2]);
  assert.equal(result.pagesScanned, 2);
});
test('incomplete paginated list cannot claim a customer is new', async () => {
  const { request } = mockPages([{ customers: [], hasMore: true }]);
  const result = await previewCustomerMatch('example-key', lookup, request, { maxPages: 1 });
  assert.equal(result.status, 'needs_review');
  assert.equal(result.reason, 'unexpected_empty_page');
});
test('page limit never yields not_found', async () => {
  const { request } = mockPages([{ customers: [{ ...customer, name: 'Another', email: '' }], hasMore: true }]);
  const result = await previewCustomerMatch('example-key', lookup, request, { maxPages: 1 });
  assert.equal(result.status, 'needs_review');
  assert.equal(result.reason, 'scan_page_limit');
});
test('malformed listing results cannot yield a false not_found', async () => {
  const result = await previewCustomerMatch('example-key', lookup, async () => ({
    ok: true, status: 200, json: async () => ({ success: true, data: { customers: [], hasMore: 'no' } })
  }));
  assert.equal(result.status, 'needs_review');
  assert.equal(result.reason, 'unexpected_page_shape');
});
test('legacy record sharing a phone but missing a postcode still triggers review', async () => {
  const { request } = mockPages([
    { customers: [{ ...customer, address: { addressDescription: '12 South Road' } }], hasMore: false }
  ]);
  const result = await previewCustomerMatch('example-key', lookup, request);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.reason, 'possible_existing_identity');
});

test('unrelated legacy address without a postcode does not veto a proven match', async () => {
  const unrelatedLegacy = {
    ...customer, _id: 'another-account', name: 'Another Customer',
    email: 'other@example.test', phoneNumber: '07000000000',
    address: { addressDescription: '11 Unrelated Street' }
  };
  const { request, requests } = mockPages([
    { customers: [unrelatedLegacy], hasMore: true },
    { customers: [customer], hasMore: false }
  ]);
  const result = await previewCustomerMatch('example-key', lookup, request);
  assert.equal(result.status, 'matched');
  assert.equal(result.reason, 'property_and_name');
  assert.equal(result.pagesScanned, 2);
  assert.deepEqual(requests, [1, 2]);
});

test('same house and postcode match despite changed email when phone and name match', async () => {
  const customerWithOldEmail = { ...customer, email: 'old-email@example.test' };
  const testLookup = {
    ...lookup, email: 'new-email@example.test',
    addressLine: '12 S Rd, Bangor'
  };
  const { request } = mockPages([
    { customers: [customerWithOldEmail], hasMore: false }
  ]);
  const result = await previewCustomerMatch('example-key', testLookup, request);
  assert.equal(result.status, 'matched');
  assert.equal(result.pagesScanned, 1);
});

test('missing-postcode record with matching phone holds a clear property match for review', async () => {
  const ambiguous = { ...customer, _id: 'second-account', name: 'Another Name',
    address: { addressDescription: 'No postcode available' } };
  const { request } = mockPages([
    { customers: [customer, ambiguous], hasMore: false }
  ]);
  const result = await previewCustomerMatch('example-key', lookup, request);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.reason, 'identity_conflict');
});

test('malformed customer page rows never allow a false not-found result', async () => {
  const { request } = mockPages([
    { customers: [null], hasMore: false }
  ]);
  const result = await previewCustomerMatch('example-key', lookup, request);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.reason, 'malformed_customer_records');
});


test('unique property plus name, email OR phone identifies the existing household account',()=>{
 const changed={...lookup,customerName:'Other Resident',email:'other@example.test',phone:'07700900999'};
 for(const [input,reason] of [
  [{...changed,customerName:lookup.customerName},'property_and_name'],
  [{...changed,email:lookup.email.toUpperCase()},'property_and_email'],
  [{...changed,phone:'+44 7700 123456'},'property_and_phone']
 ])assert.deepEqual(classifyCustomerMatch(input,[customer]),{status:'matched',reason});
 assert.equal(classifyCustomerMatch(changed,[customer]).status,'needs_review');
 assert.equal(classifyCustomerMatch({...changed,phone:lookup.phone,addressLine:'13 South Road'},[customer]).status,'needs_review');
 assert.equal(classifyCustomerMatch({...changed,phone:lookup.phone},[{...customer,status:'inactive'}]).status,'reactivation_required');
 assert.equal(classifyCustomerMatch({...changed,phone:lookup.phone},[{...customer,status:'unknown'}]).status,'needs_review');
});
test('a matching contact cannot override multiple property records or a contact linked to another account',async()=>{
 const input={...lookup,customerName:'Other Resident',email:'new@example.test'};
 const other={...customer,_id:'other',address:{formattedAddress:'40 Main Street, BT20 1AB'},name:'Another Name',email:input.email,phoneNumber:'07700900999'};
 const {request,requests}=mockPages([{customers:[customer],hasMore:true},{customers:[other],hasMore:false}]);
 const result=await previewCustomerMatch('example-key',input,request);
 assert.equal(result.status,'needs_review');assert.equal(result.reason,'identity_conflict');assert.deepEqual(requests,[1,2]);
 assert.equal(classifyCustomerMatch(input,[customer,{...other,address:customer.address}]).reason,'multiple_customers_at_property');
});
test('the phone or email match is verified only after the whole list has been checked',async()=>{
 const input={...lookup,customerName:'Other Resident',email:'new@example.test'};
 const saved={...customer,address:{formattedAddress:'12 South Road, Bangor BT20 1AB'},phoneNumber:'',phoneNumberOther:lookup.phone};
 const {request,requests}=mockPages([{customers:[saved],hasMore:true},{customers:[],hasMore:false}]);
 let matched;
 const result=await previewCustomerMatch('example-key',input,request,{onMatchedRecord:row=>{matched=row;assert.deepEqual(requests,[1,2]);}});
 assert.equal(result.reason,'property_and_phone');assert.equal(result.status,'matched');assert.equal(matched._id,saved._id);
 assert.ok(!JSON.stringify(result).includes(saved._id));
});
