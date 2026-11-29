import test from 'node:test';
import assert from 'node:assert/strict';
import { eligibleSqueegeeJobChoices } from '../assets/test-job-choices.js';

const blue = '11111111-1111-4111-8111-111111111111';
const brown = '22222222-2222-4222-8222-222222222222';
const saved = { services: [
  { id: 'one-off', name: 'One-off clean', cadence: 'one_off', squeegeeServiceId: blue },
  { id: 'regular', name: 'Regular clean', cadence: 'four_weekly', squeegeeServiceId: brown },
  { id: 'not-mapped', name: 'Unknown', cadence: 'one_off', squeegeeServiceId: null }
] };
test('dropdown comes from current Squeegee catalog and saved one-off mappings', () => {
  const found = eligibleSqueegeeJobChoices(saved, [
    { id: blue, description: 'Squeegee One-off Bin Cleaning' },
    { id: brown, description: 'Squeegee Four-weekly' }
  ]);
  assert.deepEqual(found, [{
    id: 'one-off',
    label: 'Squeegee One-off Bin Cleaning — new unscheduled £0 test job',
    websiteService: 'One-off clean'
  }]);
});
test('a stale or disconnected Squeegee catalog never offers a job', () => {
  assert.deepEqual(eligibleSqueegeeJobChoices(saved, []), []);
  assert.deepEqual(eligibleSqueegeeJobChoices(saved, [{id: brown,description: 'Other service'}]), []);
  assert.deepEqual(eligibleSqueegeeJobChoices(null, []), []);
});
test('rejects invalid or injected IDs in Squeegee service results', () => {
  assert.deepEqual(eligibleSqueegeeJobChoices({
    services:[{id:'test',name:'Test',cadence:'one_off',squeegeeServiceId:'../private'}]
  }, [{id:'../private',description:'Not allowed'}]), []);
});
