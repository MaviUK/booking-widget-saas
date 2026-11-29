import test from 'node:test';
import assert from 'node:assert/strict';
import { bookingLayoutSettings, groupBookingServices, groupedServiceOptions, subgroupSelectionForGroup, designerLayoutValue, layoutFromDesignerChoice } from '../assets/booking-layout.js';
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

test('optional third selector defaults off; saved two-dropdown configurations remain valid',()=>{
  const old=normaliseSettings({...defaultSettings,bookingLayout:'grouped',services:entries});
  assert.equal(old.groupedSubcategory,false);
  assert.equal(old.subgroupLabel,'Bin type / size');
  assert.equal(publicSettings(old).groupedSubcategory,false);
  assert.throws(()=>normaliseSettings({...old,groupedSubcategory:true}),/subcategory/);
});
const nestedEntries=[
  {...entries[0],subgroup:'Household'},
  {...entries[1],subgroup:' household '},
  {...entries[2],subgroup:'Commercial 660L'},
  {...entries[0],id:'black-large',name:'Black commercial 1100L',subgroup:'Commercial 1100L',pricePence:3500,cadence:'one_off'},
  {...entries[0],id:'black-custom',name:'Black small commercial',subgroup:'Commercial under 360L',pricePence:1200,cadence:'weekly'}
];
test('three-step layout includes only configured colour, size and frequency combinations',()=>{
  const s=normaliseSettings({...defaultSettings,bookingLayout:'grouped',groupedSubcategory:true,subgroupLabel:'Size and type',services:nestedEntries});
  const pub=publicSettings(s);
  assert.equal(pub.groupedSubcategory,true);
  assert.equal(pub.subgroupLabel,'Size and type');
  assert.equal(JSON.stringify(pub).includes(external),false);
  const colours=groupBookingServices(pub.services);
  assert.deepEqual(colours.map(g=>g.label),['Black','Blue']);
  const black=groupBookingServices(colours[0].services,'subgroup');
  assert.deepEqual(black.map(g=>g.label),['Household','Commercial 1100L','Commercial under 360L']);
  const blue=groupBookingServices(colours[1].services,'subgroup');
  assert.deepEqual(blue.map(g=>g.label),['Commercial 660L']);
  assert.deepEqual(groupedServiceOptions(black[0].services,format),[
    {id:'black-regular',label:'Every 4 weeks (£5.00)'},{id:'black-one',label:'One-off (£15.00)'}
  ]);
  assert.deepEqual(groupedServiceOptions(black[1].services,format),[{id:'black-large',label:'One-off (£35.00)'}]);
  assert.deepEqual(groupedServiceOptions(blue[0].services,format),[{id:'blue-regular',label:'Every 4 weeks (£6.00)'}]);
});
test('owner-defined labels and subcategories survive editing and switching layouts',()=>{
  const s=normaliseSettings({...defaultSettings,bookingLayout:'grouped',groupedSubcategory:true,subgroupLabel:'Category',services:nestedEntries});
  const drafts=makeServiceDrafts(s.services);
  assert.equal(drafts[3].subgroup,'Commercial 1100L');
  const saved=normaliseSettings({...s,bookingLayout:'cards',services:serviceSettingsFromDrafts(drafts)});
  assert.equal(saved.services[3].subgroup,'Commercial 1100L');
  assert.equal(saved.groupedSubcategory,true);
  const restored=normaliseSettings({...saved,bookingLayout:'grouped'});
  assert.equal(restored.subgroupLabel,'Category');
  assert.deepEqual(restored.services,s.services);
  assert.throws(()=>normaliseSettings({...s,services:[{...nestedEntries[0],subgroup:' '}]}),/subcategory/);
});
test('posted group, size and price do not override the configured service',()=>{
  const s=normaliseSettings({...defaultSettings,bookingLayout:'grouped',groupedSubcategory:true,services:nestedEntries});
  const result=normaliseBooking({customerName:'Test Name',email:'test@example.com',addressLine:'12 Test Road',postcode:'BT20 1AB',serviceId:'black-large',group:'Blue',subgroup:'Household',pricePence:1},s);
  assert.equal(result.pricePence,3500);
  assert.equal(result.serviceId,'black-large');
});

test('the designer directly selects either grouped layout and reads old configurations correctly',()=>{
  assert.equal(designerLayoutValue({bookingLayout:'grouped'}),'grouped');
  assert.equal(designerLayoutValue({bookingLayout:'grouped',groupedSubcategory:true}),'grouped_nested');
  assert.equal(designerLayoutValue({bookingLayout:'cards',groupedSubcategory:true}),'cards');
  assert.equal(designerLayoutValue({}),'cards');
  for(const value of ['cards','dropdown','grouped','grouped_nested']){
    const config=layoutFromDesignerChoice(value);
    const saved=normaliseSettings({...defaultSettings,...config,services:nestedEntries});
    assert.equal(designerLayoutValue(saved),value);
    assert.equal(saved.groupedSubcategory,value==='grouped_nested');
  }
  assert.throws(()=>layoutFromDesignerChoice('unknown'),/layout/);
});
test('only one configured type auto-selects, even with multiple frequencies for that type',()=>{
  const colours=groupBookingServices(nestedEntries);
  const black=subgroupSelectionForGroup(colours[0]);
  assert.equal(black.selectedKey,'');
  assert.equal(black.subgroups.length,3);
  const blue=subgroupSelectionForGroup(colours[1]);
  assert.equal(blue.selectedKey,'commercial 660l');
  assert.equal(blue.subgroups.length,1);
  const household=subgroupSelectionForGroup({services:nestedEntries.slice(0,2)});
  assert.equal(household.selectedKey,'household');
  assert.equal(household.subgroups[0].services.length,2);
  assert.equal(groupedServiceOptions(household.subgroups[0].services,format).length,2);
  assert.deepEqual(subgroupSelectionForGroup(undefined),{subgroups:[],selectedKey:''});
  // Switching from a single type to a multi-type colour must clear the type.
  assert.equal(subgroupSelectionForGroup(colours[0]).selectedKey,'');
});
