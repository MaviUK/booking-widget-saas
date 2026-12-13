import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBookingCart, bookingQuantity, frequencySubtotals, MAX_BOOKING_LINES, MAX_BOOKING_QUANTITY } from '../assets/booking-cart.js';
import { defaultSettings, normaliseSettings, normaliseBookingRequest, normaliseBooking } from '../lib/core.mjs';
import {mondayOf} from '../assets/backup-round-analysis.js';
import {emptyDateBounds,ukBookingToday,validateNextEmptyDate,formatEmptyDate} from '../assets/booking-date.js';
const emptyDate = emptyDateBounds().min;
const otherDate = emptyDateBounds().max;
const external = '11111111-1111-4111-8111-111111111111';
const services = [
  { id:'black-four',name:'Black',group:'Black',pricePence:500,cadence:'four_weekly',squeegeeServiceId:external },
  { id:'blue-one',name:'Blue',group:'Blue',pricePence:1500,cadence:'one_off',squeegeeServiceId:external },
  { id:'brown-six',name:'Brown',group:'Brown',pricePence:600,cadence:'custom',frequencyType:'weeks',frequencyInterval:6,squeegeeServiceId:external }
];
const contact = {customerName:'Test Customer',email:'test@example.com',phone:'',addressLine:'12 Test Road',postcode:'BT20 1AB'};
const settings = normaliseSettings({...defaultSettings,bookingLayout:'grouped',services});
test('multiple quantities and mixed frequencies are validated and priced in pennies',()=>{
  const result = normaliseBookingRequest({...contact,items:[
    {serviceId:'black-four',quantity:'2',nextEmptyDate:emptyDate,unitPricePence:1,cadence:'one_off'},
    {serviceId:'blue-one',quantity:1,nextEmptyDate:otherDate},
    {serviceId:'brown-six',quantity:3,nextEmptyDate:emptyDate}
  ],totalPricePence:1},settings);
  assert.equal(result.totalQuantity,6);
  assert.equal(result.totalPricePence,4300);
  assert.deepEqual(result.items.map(({serviceId,quantity,unitPricePence,lineTotalPence,cadence})=>({serviceId,quantity,unitPricePence,lineTotalPence,cadence})),[
    {serviceId:'black-four',quantity:2,unitPricePence:500,lineTotalPence:1000,cadence:'four_weekly'},
    {serviceId:'blue-one',quantity:1,unitPricePence:1500,lineTotalPence:1500,cadence:'one_off'},
    {serviceId:'brown-six',quantity:3,unitPricePence:600,lineTotalPence:1800,cadence:'custom'}
  ]);
  assert.equal(result.items[2].frequencyInterval,6);
  assert.deepEqual(result.items.map(item=>item.nextEmptyDate),[emptyDate,otherDate,emptyDate]);
  assert.equal(JSON.stringify(result).includes(external),false);
  assert.deepEqual(frequencySubtotals(result.items),[
    {label:'Every 4 weeks',totalPricePence:1000},
    {label:'One-off',totalPricePence:1500},
    {label:'Every 6 weeks',totalPricePence:1800}
  ]);
});
test('repeated selections of the exact same service combine, not different frequencies',()=>{
  const cart = buildBookingCart(services,[{serviceId:'black-four',quantity:2,nextEmptyDate:emptyDate},{serviceId:'blue-one',quantity:1,nextEmptyDate:otherDate},{serviceId:'black-four',quantity:3,nextEmptyDate:emptyDate}]);
  assert.equal(cart.items.length,2);
  assert.equal(cart.items[0].quantity,5);
  assert.equal(cart.items[0].lineTotalPence,2500);
  assert.equal(cart.totalPricePence,4000);
});
test('invalid, unavailable or oversized baskets fail closed',()=>{
  for(const quantity of [0,-1,1.5,'1e2','',true,null,undefined,101,Infinity,{},[]]){
    assert.throws(()=>bookingQuantity(quantity));
    assert.throws(()=>buildBookingCart(services,[{serviceId:'black-four',quantity,nextEmptyDate:emptyDate}]));
  }
  for(const items of [null,{},[],[{serviceId:'other-business',quantity:1}], [null],
    Array.from({length:MAX_BOOKING_LINES+1},()=>({serviceId:'black-four',quantity:1,nextEmptyDate:emptyDate})),
    [{serviceId:'black-four',quantity:MAX_BOOKING_QUANTITY,nextEmptyDate:emptyDate},{serviceId:'blue-one',quantity:1,nextEmptyDate:emptyDate}]]){
    assert.throws(()=>normaliseBookingRequest({...contact,items},settings));
  }
  assert.equal(buildBookingCart(services,[{serviceId:'black-four',quantity:100,nextEmptyDate:emptyDate}]).totalQuantity,100);
});
test('legacy single-service public requests become a basket and owner diagnostics stay single-service',()=>{
  const input={...contact,serviceId:'black-four',nextEmptyDate:emptyDate};
  const legacy=normaliseBookingRequest(input,settings);
  assert.equal(legacy.totalQuantity,1);
  assert.equal(legacy.totalPricePence,500);
  assert.equal(legacy.items[0].nextEmptyDate,emptyDate);
  assert.throws(()=>normaliseBookingRequest({...input,nextEmptyDate:undefined},settings),/emptying date/);
  assert.equal(normaliseBookingRequest({...input,quantity:3},settings).totalPricePence,1500);
  const diagnostic=normaliseBooking(input,settings);
  assert.equal(diagnostic.serviceId,'black-four');
  assert.equal(diagnostic.pricePence,500);
  assert.equal(diagnostic.items,undefined);
  assert.throws(()=>normaliseBookingRequest({...input,email:''},settings));
});
test('a posted name, price, recurrence, mapping or total never overrides the saved service',()=>{
  const cart=buildBookingCart(services,[{serviceId:'black-four',quantity:2,nextEmptyDate:emptyDate,firstAppointmentDate:otherDate,name:'Fake',pricePence:0,unitPricePence:0,lineTotalPence:0,cadence:'one_off',squeegeeServiceId:'fake'}]);
  assert.deepEqual(cart.items[0],{serviceId:'black-four',name:'Black',quantity:2,unitPricePence:500,lineTotalPence:1000,nextEmptyDate:emptyDate,cadence:'four_weekly'});
});

test('same service on different dates remains separate; matching dates combine',()=>{
  const result=normaliseBookingRequest({...contact,items:[
    {serviceId:'black-four',quantity:1,nextEmptyDate:emptyDate},
    {serviceId:'black-four',quantity:2,nextEmptyDate:otherDate},
    {serviceId:'black-four',quantity:3,nextEmptyDate:emptyDate}
  ]},settings);
  assert.deepEqual(result.items.map(({quantity,nextEmptyDate,lineTotalPence})=>({quantity,nextEmptyDate,lineTotalPence})),[
    {quantity:4,nextEmptyDate:emptyDate,lineTotalPence:2000},
    {quantity:2,nextEmptyDate:otherDate,lineTotalPence:1000}
  ]);
  assert.equal(result.totalQuantity,6);
  assert.equal(result.totalPricePence,3000);
  assert.equal(result.items[0].firstAppointmentDate,undefined);
});
test('every submitted row must include a valid date, regardless of request flags',()=>{
  for(const date of ['',null,undefined,'2026-02-30','not-a-date','2026-12-01T12:00:00Z','1900-01-01','2099-01-01']){
    assert.throws(()=>normaliseBookingRequest({...contact,allowMissingDates:true,items:[
      {serviceId:'black-four',quantity:1,nextEmptyDate:emptyDate},
      {serviceId:'blue-one',quantity:1,nextEmptyDate:date}
    ]},settings));
  }
  const preview=buildBookingCart(services,[{serviceId:'black-four',quantity:2,nextEmptyDate:''}],{allowMissingDates:true});
  assert.equal(preview.totalPricePence,1000);
  assert.equal(preview.items[0].nextEmptyDate,null);
});
test('UK date bounds are inclusive and reject impossible calendar dates',()=>{
  assert.equal(ukBookingToday(new Date('2026-03-29T23:30:00Z')),'2026-03-30');
  assert.equal(ukBookingToday(new Date('2026-11-28T23:30:00Z')),'2026-11-28');
  assert.deepEqual(emptyDateBounds('2026-11-29'),{min:'2026-11-29',max:'2027-02-27'});
  assert.equal(validateNextEmptyDate('2026-11-29','2026-11-29'),'2026-11-29');
  assert.equal(validateNextEmptyDate('2027-02-27','2026-11-29'),'2027-02-27');
  for(const date of ['2026-11-28','2027-02-28','2027-02-30','2026-12-1','2026-12-01T00:00:00Z',123]){
    assert.throws(()=>validateNextEmptyDate(date,'2026-11-29'));
  }
  assert.equal(validateNextEmptyDate('2028-02-29','2028-02-28'),'2028-02-29');
  assert.match(formatEmptyDate('2026-11-29'),/29 Nov 2026/);
});

test('town-mode booking requests require an approved town and retain the complete postcode',()=>{
 const day=ukBookingToday(),townSettings=normaliseSettings({...settings,schedule:{mode:'backup',detectorVersion:4,areaMode:'town',cycleWeeks:4,backupAsOf:day,anchorMonday:mondayOf(day),delayDays:1,rounds:[{town:'Bangor',week:1,day:0,groupId:external,evidence:3}]}});
 const input={...contact,serviceId:'black-four',nextEmptyDate:emptyDate};
 assert.throws(()=>normaliseBookingRequest(input,townSettings),/Choose a town/);
 assert.throws(()=>normaliseBookingRequest({...input,town:'Unknown'},townSettings),/Choose a town/);
 const booking=normaliseBookingRequest({...input,town:'BANGOR'},townSettings);
 assert.equal(booking.town,'bangor');assert.equal(booking.postcode,contact.postcode);
 assert.equal(normaliseBookingRequest({...input,town:'Bangor'},settings).town,undefined);
});
