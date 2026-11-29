import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, normaliseSettings, publicSettings, normaliseBooking } from '../lib/core.mjs';
import { presentationSettings, availableSelectionOrders, selectionLevels, selectionOptions, shouldAutoSelect, shouldHideChoice, bookingSteps } from '../assets/booking-layout.js';

const external='11111111-1111-4111-8111-111111111111';
const services=[
  {id:'black-house-4',name:'Black household regular',group:'Black',subgroup:'Household',pricePence:500,cadence:'four_weekly',squeegeeServiceId:external},
  {id:'black-house-1',name:'Black household one-off',group:'Black',subgroup:'Household',pricePence:1500,cadence:'one_off',squeegeeServiceId:external},
  {id:'black-large',name:'Black large',group:'Black',subgroup:'Commercial 1100L',pricePence:3500,cadence:'one_off',squeegeeServiceId:external},
  {id:'blue-house-4',name:'Blue regular',group:'Blue',subgroup:'Household',pricePence:600,cadence:'four_weekly',squeegeeServiceId:external},
  {id:'green-commercial',name:'Green 660L',group:'Green',subgroup:'Commercial 660L',pricePence:2500,cadence:'custom',frequencyType:'weeks',frequencyInterval:6,squeegeeServiceId:external}
];
const fmt=p=>'£'+(p/100).toFixed(2);

test('old forms retain existing ordering, dropdowns, single page and type-only auto-selection',()=>{
  const saved=normaliseSettings({...defaultSettings,bookingLayout:'grouped',groupedSubcategory:true,services});
  assert.equal(saved.selectionOrder,'group-subgroup-frequency');
  assert.equal(saved.groupControl,'dropdown');
  assert.equal(saved.frequencyControl,'dropdown');
  assert.equal(saved.formFlow,'single');
  assert.equal(saved.contactPlacement,'first');
  assert.equal(saved.singleChoiceMode,'type_only');
  assert.deepEqual(bookingSteps(saved),['details','bins']);
});

test('every valid grouped ordering reaches exactly the configured service and price, never an invented combination',()=>{
  for(const nested of [true,false]){
    for(const order of availableSelectionOrders(nested)){
      const saved=normaliseSettings({...defaultSettings,bookingLayout:'grouped',groupedSubcategory:nested,selectionOrder:order,services});
      for(const target of services){
        let candidates=publicSettings(saved).services;
        const levels=selectionLevels(saved);
        for(let i=0;i<levels.length;i++){
          const options=selectionOptions(candidates,levels[i],i===levels.length-1,fmt);
          assert.ok(options.every(option=>option.services.length>0));
          const matches=options.filter(option=>option.services.some(service=>service.id===target.id));
          assert.equal(matches.length,1);
          candidates=matches[0].services;
          if(i===levels.length-1){
            assert.equal(matches[0].value,target.id);
            assert.ok(matches[0].label.endsWith('('+fmt(target.pricePence)+')'));
          }
        }
        assert.deepEqual(candidates.map(service=>service.id),[target.id]);
      }
    }
  }
  assert.deepEqual(selectionOptions([], 'group', false, fmt),[]);
});

test('frequency-first selection does not promise one price when matching options have different prices',()=>{
  const options=selectionOptions(services,'frequency',false,fmt);
  const recurring=options.find(option=>option.value==='weeks:4');
  assert.equal(recurring.label,'Every 4 weeks');
  assert.equal(recurring.services.length,2);
  const custom=options.find(option=>option.value==='weeks:6');
  assert.equal(custom.label,'Every 6 weeks (£25.00)');
});

test('presentation settings are validated, saved and public without leaking integration IDs',()=>{
  const input={...defaultSettings,services,bookingLayout:'grouped',groupedSubcategory:true,
    selectionOrder:'subgroup-group-frequency',groupControl:'bins',subgroupControl:'buttons',frequencyControl:'buttons',
    formFlow:'wizard',contactPlacement:'last',singleChoiceMode:'hide_all',fontStyle:'serif',
    surfaceStyle:'cream',cornerStyle:'square',buttonStyle:'outline'};
  const saved=normaliseSettings(input);
  const pub=publicSettings(saved);
  assert.deepEqual(presentationSettings(pub),presentationSettings(input));
  assert.equal(JSON.stringify(pub).includes(external),false);
  assert.deepEqual(bookingSteps(pub),['bins','details','review']);
  assert.deepEqual(bookingSteps({...pub,contactPlacement:'first'}),['details','bins','review']);
  assert.deepEqual(bookingSteps({...pub,formFlow:'single'}),['bins','details']);
  assert.equal(normaliseSettings({...saved,groupedSubcategory:false}).selectionOrder,'group-frequency');
  for(const [key,value] of [['groupControl','<script>'],['fontStyle','remote-font'],['formFlow','unknown'],['buttonStyle','url(x)']]){
    assert.throws(()=>normaliseSettings({...saved,[key]:value}),/Invalid form presentation/);
  }
  const booking=normaliseBooking({customerName:'Test Name',email:'test@example.com',addressLine:'12 Test Road',postcode:'BT20 1AB',serviceId:'black-large',pricePence:1},saved);
  assert.equal(booking.pricePence,3500);
});

test('single-choice behaviour preserves type auto-selection and only hides unambiguous options',()=>{
  for(const level of ['group','subgroup','frequency','service']){
    assert.equal(shouldAutoSelect({singleChoiceMode:'type_only'},level,1),level==='subgroup');
    assert.equal(shouldAutoSelect({singleChoiceMode:'auto_all'},level,1),true);
    assert.equal(shouldAutoSelect({singleChoiceMode:'hide_all'},level,1),true);
    assert.equal(shouldAutoSelect({singleChoiceMode:'hide_all'},level,0),false);
    assert.equal(shouldAutoSelect({singleChoiceMode:'hide_all'},level,2),false);
  }
  assert.equal(shouldHideChoice({singleChoiceMode:'hide_all'},1),true);
  assert.equal(shouldHideChoice({singleChoiceMode:'hide_all'},2),false);
  assert.equal(shouldHideChoice({singleChoiceMode:'auto_all'},1),false);
});
