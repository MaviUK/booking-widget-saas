import test from 'node:test';
import assert from 'node:assert/strict';
import { bookingLayoutSettings, groupBookingServices, groupedServiceOptions } from '../assets/booking-layout.js';
import { normaliseSettings, publicSettings, defaultSettings, normaliseBooking } from '../lib/core.mjs';
import { makeServiceDrafts, serviceSettingsFromDrafts } from '../assets/service-designer.js';
const external = '11111111-1111-4111-8111-111111111111';
const entries = [
  { id:'black-regular',name:'Black regular',group:'Black',pricePence:500,cadence:'four_weekly',squeegeeServiceId:external },
  { id:'black-one',name:'Black one-off',group:' black ',pricePence:1500,cadence:'one_off',squeegeeServiceId:external },
  { id:'blue-regular',name:'Blue regular',group:'Blue',pricePence:600,cadence:'four_weekly',squeegeeServiceId:external }
];
const format = p => '£' + (p/100).toFixed(2);
test('old settings default to cards and all three layouts can be saved',()=>{
  assert.equal(publicSettings(defaultSettings).bookingLayout,'cards');
  for(const layout of ['cards','dropdown','grouped']){
    const s=normaliseSettings({...defaultSettings,bookingLayout:layout,groupLabel:'Bin colour',frequencyLabelText:'Cleaning plan',services:entries});
    assert.equal(s.bookingLayout,layout);
    const pub=publicSettings(s);
    assert.equal(pub.bookingLayout,layout);
    assert.equal(pub.frequencyLabelText,'Cleaning plan');
    assert.equal(JSON.stringify(pub).includes(external),false);
  }
  assert.throws(()=>bookingLayoutSettings({bookingLayout:'invalid'},entries));
});
test('grouped layout requires each service to have an explicit group; never infer from names',()=>{
  assert.throws(()=>normaliseSettings({...defaultSettings,bookingLayout:'grouped'}),/group/);
  assert.throws(()=>normaliseSettings({...defaultSettings,bookingLayout:'grouped',services:[...entries,{...entries[0],id:'extra',group:' '}]}),/group/);
  assert.equal(normaliseSettings({...defaultSettings,bookingLayout:'dropdown'}).bookingLayout,'dropdown');
});
test('dependent dropdown only shows selected group and existing service prices',()=>{
  const groups=groupBookingServices(entries);
  assert.deepEqual(groups.map(g=>g.label),['Black','Blue']);
  assert.deepEqual(groupedServiceOptions(groups[0].services,format),[
    {id:'black-regular',label:'Every 4 weeks (£5.00)'},
    {id:'black-one',label:'One-off (£15.00)'}
  ]);
  assert.deepEqual(groupedServiceOptions(groups[1].services,format),[
    {id:'blue-regular',label:'Every 4 weeks (£6.00)'}
  ]);
});
test('equal frequencies in a group include the editable name for distinction',()=>{
  const options=groupedServiceOptions([entries[0],{...entries[0],id:'black-commercial',name:'Commercial Black',pricePence:3500}],format);
  assert.equal(options.length,2);
  assert.equal(options[1].label,'Every 4 weeks — Commercial Black (£35.00)');
});
test('group survives saving, editing and switching to cards; booking prices remain server-authoritative',()=>{
  const drafts=makeServiceDrafts(entries);
  assert.equal(drafts[0].group,'Black');
  const s=normaliseSettings({...defaultSettings,bookingLayout:'cards',services:serviceSettingsFromDrafts(drafts)});
  assert.equal(s.services[0].group,'Black');
  const b=normaliseBooking({customerName:'Test Name',email:'test@example.com',addressLine:'12 Test Road',postcode:'BT20 1AB',serviceId:'black-one',group:'Blue',pricePence:1,cadence:'weekly'},s);
  assert.equal(b.pricePence,1500);
  assert.equal(b.cadence,'one_off');
  assert.equal(b.serviceId,'black-one');
});
