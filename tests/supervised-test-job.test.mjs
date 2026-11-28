import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUnscheduledTestJob,
  postSingleTestJob,
  verifyPostedTestJob
} from '../lib/squeegee-test-job.mjs';

const customer = '11111111-1111-4111-8111-111111111111';
const service = '22222222-2222-4222-8222-222222222222';
const attempt = '33333333-3333-4333-8333-333333333333';
const jobId = '44444444-4444-4444-8444-444444444444';

test('supervised test job is £0, unmistakably labelled and UNSCHEDULED', () => {
  const job = buildUnscheduledTestJob(service, attempt);
  assert.equal(job.frequencyType, 'adhoc');
  assert.equal(job.price, 0);
  assert.deepEqual(job.services, [service]);
  assert.ok(job.notes.includes('DO NOT SCHEDULE, VISIT, CLEAN, INVOICE OR CHARGE'));
  assert.equal(job.date, undefined);
  assert.equal(job.jobGroup, undefined);
  assert.equal(job.firstAppointment.initialDate, undefined);
  assert.equal(job.frequencyInterval, undefined);
});

test('the supervised test makes exactly one POST with no date or recurring interval', async () => {
  let calls = 0;
  const job = buildUnscheduledTestJob(service, attempt);
  const ok = await postSingleTestJob('dummy-key', customer, job, async (url, init) => {
    calls++;
    assert.equal(url, 'https://api02.sqgee.com/api/v3/public/customers/' + customer + '/jobs');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer dummy-key');
    const actual = JSON.parse(init.body);
    assert.equal(actual.price, 0);
    assert.equal(actual.date, undefined);
    assert.equal(actual.firstAppointment.initialDate, undefined);
    return { ok: true, json: async () => ({ success: true }) };
  });
  assert.equal(ok, true);
  assert.equal(calls, 1);
});

test('a failed upstream response does not trigger a second POST', async () => {
  let calls = 0;
  const job = buildUnscheduledTestJob(service, attempt);
  await assert.rejects(postSingleTestJob('dummy-key', customer, job, async () => {
    calls++;
    return { ok: false, status: 503 };
  }), /did not confirm/);
  assert.equal(calls, 1);
});

test('unsafe actual-price or dated payloads are rejected before sending anything', async () => {
  for (const bad of [
    { price: 15 },
    { date: '2026-12-07' },
    { jobGroup: service },
    { frequencyType: 'weeks' },
    { firstAppointment: { initialDate: '2026-12-07', tags: [] } },
    { services: [service, service] }
  ]) {
    let called = false;
    await assert.rejects(postSingleTestJob('dummy-key', customer, {
      ...buildUnscheduledTestJob(service, attempt), ...bad
    }, async () => { called = true; }));
    assert.equal(called, false);
  }
});

test('GET-only verification finds one new job with exact service and zero price', async () => {
  const result = await verifyPostedTestJob('dummy-key', customer, service, async (url, opts) => {
    assert.equal(opts.method, 'GET');
    assert.equal(url, 'https://api02.sqgee.com/api/v3/public/customers/' + customer);
    return {
      ok: true,
      json: async () => ({
        success: true, data: {
          _id: customer,
          jobs: [{
            _id: jobId, price: 0, services: [{ _id: service }]
          }]
        }
      })
    };
  });
  assert.equal(result, jobId);
});

test('if the new job is not visible, verification returns null and never resends it', async () => {
  let calls = 0;
  const got = await verifyPostedTestJob('dummy-key', customer, service, async (_url, opts) => {
    calls++;
    assert.equal(opts.method, 'GET');
    return { ok: true, json: async () => ({
      success: true, data: { _id: customer, jobs: [] }
    }) };
  });
  assert.equal(got, null);
  assert.equal(calls, 1);
});

test('verification rejects chargeable, ambiguous or mismatched new jobs', async () => {
  for (const bad of [
    { _id: jobId, price: 15, services: [service] },
    { _id: jobId, price: 0, services: ['55555555-5555-4555-8555-555555555555'] },
    { _id: 'not-a-uuid', price: 0, services: [service] },
    { _id: jobId, services: [service] }
  ]) {
    const got = await verifyPostedTestJob('dummy-key', customer, service, async () => ({
      ok: true, json: async () => ({ success: true, data: { _id: customer, jobs: [bad] } })
    }));
    assert.equal(got, null);
  }
});
