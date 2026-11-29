import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBookingCart, bookingQuantity, frequencySubtotals, MAX_BOOKING_LINES, MAX_BOOKING_QUANTITY } from '../assets/booking-cart.js';
import { defaultSettings, normaliseSettings, normaliseBookingRequest, normaliseBooking } from '../lib/core.mjs';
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
    {serviceId:'black-four',quantity:'2',unitPricePence:1,cadence:'one_off'},
    {serviceId:'blue-one',quantity:1},
    {serviceId:'brown-six',quantity:3}
  ],totalPricePence:1},settings);
  assert.equal(result.totalQuantity,6);
  assert.equal(result.totalPricePence,4300);
  assert.deepEqual(result.items.map(({serviceId,quantity,unitPricePence,lineTotalPence,cadence})=>({serviceId,quantity,unitPricePence,lineTotalPence,cadence})),[
    {serviceId:'black-four',quantity:2,unitPricePence:500,lineTotalPence:1000,cadence:'four_weekly'},
    {serviceId:'blue-one',quantity:1,unitPricePence:1500,lineTotalPence:1500,cadence:'one_off'},
    {serviceId:'brown-six',quantity:3,unitPricePence:600,lineTotalPence:1800,cadence:'custom'}
  ]);
  assert.equal(result.items[2].frequencyInterval,6);
  assert.equal(JSON.stringify(result).includes(external),false);
  assert.deepEqual(frequencySubtotals(result.items),[
    {label:'Every 4 weeks',totalPricePence:1000},
    {label:'One-off',totalPricePence:1500},
    {label:'Every 6 weeks',totalPricePence:1800}
  ]);
});
test('repeated selections of the exact same service combine, not different frequencies',()=>{
  const cart = buildBookingCart(services,[{serviceId:'black-four',quantity:2},{serviceId:'blue-one',quantity:1},{serviceId:'black-four',quantity:3}]);
  assert.equal(cart.items.length,2);
  assert.equal(cart.items[0].quantity,5);
  assert.equal(cart.items[0].lineTotalPence,2500);
  assert.equal(cart.totalPricePence,4000);
});
test('invalid, unavailable or oversized baskets fail closed',()=>{
  for(const quantity of [0,-1,1.5,'1e2','',true,null,undefined,101,Infinity,{},[]]){
    assert.throws(()=>bookingQuantity(quantity));
    assert.throws(()=>buildBookingCart(services,[{serviceId:'black-four',quantity}]));
  }
  for(const items of [null,{},[],[{serviceId:'other-business',quantity:1}], [null],
    Array.from({length:MAX_BOOKING_LINES+1},()=>({serviceId:'black-four',quantity:1})),
    [{serviceId:'black-four',quantity:MAX_BOOKING_QUANTITY},{serviceId:'blue-one',quantity:1}]]){
    assert.throws(()=>normaliseBookingRequest({...contact,items},settings));
  }
  assert.equal(buildBookingCart(services,[{serviceId:'black-four',quantity:100}]).totalQuantity,100);
});
test('legacy single-service public requests become a basket and owner diagnostics stay single-service',()=>{
  const input={...contact,serviceId:'black-four'};
  const legacy=normaliseBookingRequest(input,settings);
  assert.equal(legacy.totalQuantity,1);
  assert.equal(legacy.totalPricePence,500);
  assert.equal(normaliseBookingRequest({...input,quantity:3},settings).totalPricePence,1500);
  const diagnostic=normaliseBooking(input,settings);
  assert.equal(diagnostic.serviceId,'black-four');
  assert.equal(diagnostic.pricePence,500);
  assert.equal(diagnostic.items,undefined);
  assert.throws(()=>normaliseBookingRequest({...input,email:''},settings));
});
test('a posted name, price, recurrence, mapping or total never overrides the saved service',()=>{
  const cart=buildBookingCart(services,[{serviceId:'black-four',quantity:2,name:'Fake',pricePence:0,unitPricePence:0,lineTotalPence:0,cadence:'one_off',squeegeeServiceId:'fake'}]);
  assert.deepEqual(cart.items[0],{serviceId:'black-four',name:'Black',quantity:2,unitPricePence:500,lineTotalPence:1000,cadence:'four_weekly'});
});
