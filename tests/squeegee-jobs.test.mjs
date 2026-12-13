import test from 'node:test';
import assert from 'node:assert/strict';
import { previewExistingJobs } from '../lib/squeegee-jobs.mjs';
import { previewCustomerMatch } from '../lib/squeegee-customers.mjs';

const customerId = 'bcb7dd6e-4d7c-4f4a-90ce-bd53bd2bf3ee';
const selectedId = 'e13430d8-2e0f-476b-a92e-6ecfc0cf96ee';
const unrelatedServiceId = '79993ca3-150c-440c-802f-c5fcf87702f2';
const lookup = {
  customerName: 'Example Person', addressLine: '12 Main Road',
  postcode: 'BT20 1AB', email: 'person@example.test', phone: '07700123456'
};
const customer = {
  _id: customerId, name: 'Example Person', status: 'active',
  address: { addressDescription: '12 Main Rd, Bangor BT20 1AB' },
  email: 'person@example.test', phoneNumber: '07700123456',
  jobs: [{ services: [{ _id: selectedId, description: 'Regular clean', quantity: 1 }] }]
};
const details = (row = customer) => ({
  ok: true, status: 200, json: async () => ({ success: true, data: row })
});

test('read-only GET detects exact service duplicate without exposing job records', async () => {
  let calls = 0;
  const result = await previewExistingJobs('test-key', customerId, lookup, selectedId, async (url, options) => {
    calls++;
    assert.equal(url, 'https://api02.sqgee.com/api/v3/public/customers/' + customerId);
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    return details();
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { status: 'duplicate', reason: 'same_squeegee_service_exists' });
  assert.ok(!JSON.stringify(result).includes(customerId));
  assert.ok(!JSON.stringify(result).includes(lookup.email));
});

test('different service ID only reports no EXACT duplicate, not booking approval', async () => {
  const result = await previewExistingJobs('test-key', customerId, lookup, unrelatedServiceId,
    async () => details());
  assert.deepEqual(result, {
    status: 'no_exact_duplicate',
    reason: 'mapped_service_not_in_existing_jobs',
    jobsInspected: 1
  });
});

test('rejects incomplete job records rather than reporting a false clear', async () => {
  const incomplete = { ...customer, jobs: [{ services: [{ description: 'Missing UUID' }] }] };
  const result = await previewExistingJobs('test-key', customerId, lookup, selectedId,
    async () => details(incomplete));
  assert.equal(result.status, 'unknown');
  assert.equal(result.reason, 'unreadable_job_services');
});

test('requires jobs field on detail response; list shape alone is not enough', async () => {
  const row = { ...customer }; delete row.jobs;
  const result = await previewExistingJobs('test-key', customerId, lookup, selectedId,
    async () => details(row));
  assert.equal(result.reason, 'jobs_not_included');
});

test('rejects changed customer address', async () => {
  const changed = { ...customer, address: { addressDescription: '15 Main Road, BT20 1AB' } };
  const result = await previewExistingJobs('test-key', customerId, lookup, selectedId,
    async () => details(changed));
  assert.equal(result.reason, 'customer_address_changed');
});

test('missing customer detail permission fails closed without sharing upstream response', async () => {
  const result = await previewExistingJobs('test-key', customerId, lookup, selectedId,
    async () => ({ ok: false, status: 403 }));
  assert.deepEqual(result, { status: 'unknown', reason: 'missing_view_customer_permission' });
});

test('invalid identifier never triggers a network request', async () => {
  const result = await previewExistingJobs('test-key', 'invalid', lookup, selectedId,
    () => { throw new Error('Network must not be called'); });
  assert.equal(result.reason, 'invalid_customer_or_service_id');
});

test('full customer pagination precedes job inspection and IDs stay server-only', async () => {
  const calls = [];
  const get = async (url, options) => {
    assert.equal(options.method, 'GET');
    calls.push(new URL(url).pathname);
    if (new URL(url).pathname.endsWith('/customers')) {
      const page = Number(new URL(url).searchParams.get('page'));
      return {
        ok: true, status: 200,
        json: async () => ({ success: true, data: {
          customers: page === 1 ? [{ ...customer, jobs: undefined }] : [],
          hasMore: page === 1, page,
          pagedRequestId: '22222222-2222-4222-8222-222222222222'
        }})
      };
    }
    return details();
  };
  const result = await previewCustomerMatch('test-key', lookup, get, {
    mappedServiceId: selectedId, maxPages: 3
  });
  assert.equal(result.status, 'matched');
  assert.deepEqual(result.jobCheck, { status: 'duplicate', reason: 'same_squeegee_service_exists' });
  assert.deepEqual(calls, [
    '/api/v3/public/customers',
    '/api/v3/public/customers',
    '/api/v3/public/customers/' + customerId
  ]);
  assert.ok(!JSON.stringify(result).includes(customerId));
});

test('uncertain customer match never attempts detail lookup', async () => {
  let calls = 0;
  const result = await previewCustomerMatch('test-key', lookup, async (url) => {
    calls++;
    assert.equal(new URL(url).pathname, '/api/v3/public/customers');
    return {
      ok: true, status: 200,
      json: async () => ({ success: true, data: {
        customers: [{ ...customer, name: 'Another Person',email:'another@example.test',phoneNumber:'07700900999' }],
        hasMore: false, page: 1
      }})
    };
  }, { mappedServiceId: selectedId });
  assert.equal(result.status, 'needs_review');
  assert.equal(result.jobCheck, undefined);
  assert.equal(calls, 1);
});


test('private confirmed customer hook runs only after unique zero-duplicate match', async () => {
  let capturedId = null;
  const calls = [];
  const request = async (url, opts) => {
    assert.equal(opts.method, 'GET');
    const pathname = new URL(url).pathname;
    calls.push(pathname);
    if (pathname.endsWith('/customers')) {
      return { ok: true, json: async () => ({ success: true, data: {
        customers: [{ ...customer, jobs: undefined }],
        hasMore: false, page: 1
      }}) };
    }
    return { ok: true, json: async () => ({ success: true, data: {
      ...customer, jobs: []
    }}) };
  };
  const result = await previewCustomerMatch('test-key', lookup, request, {
    mappedServiceId: selectedId, onConfirmedCustomer: id => { capturedId = id; }
  });
  assert.equal(result.status, 'matched');
  assert.equal(result.jobCheck.status, 'no_exact_duplicate');
  assert.equal(result.jobCheck.jobsInspected, 0);
  assert.equal(capturedId, customerId);
  assert.equal(JSON.stringify(result).includes(customerId), false);
  assert.deepEqual(calls, [
    '/api/v3/public/customers',
    '/api/v3/public/customers/' + customerId
  ]);
});

test('private hook never runs for a customer with existing mapped service', async () => {
  let called = false;
  const request = async url => {
    if (new URL(url).pathname.endsWith('/customers')) {
      return { ok: true, json: async () => ({ success: true, data: {
        customers: [{ ...customer, jobs: undefined }], hasMore: false, page: 1
      }}) };
    }
    return details();
  };
  const result = await previewCustomerMatch('test-key', lookup, request, {
    mappedServiceId: selectedId, onConfirmedCustomer: () => { called = true; }
  });
  assert.equal(result.jobCheck.status, 'duplicate');
  assert.equal(called, false);
});

test('job inspection still checks the existing account after a partner phone match',async()=>{
 const partner={...lookup,customerName:'Other Resident',email:'other@example.test'};
 assert.equal((await previewExistingJobs('test-key',customerId,partner,selectedId,async()=>details())).status,'duplicate');
 const changed={...customer,phoneNumber:'07700900999'};
 assert.equal((await previewExistingJobs('test-key',customerId,partner,selectedId,async()=>details(changed))).reason,'customer_identity_changed');
});
