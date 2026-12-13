import { PREVIEW_REQUEST, PREVIEW_RESULT, isPreviewResultMessage, previewResultLines } from './preview-bridge.js?v=match-diagnostics-v1';
import { readFrequency, frequencyLabel } from './frequency.js?v=flex-frequency-20261129';
import { presentationSettings, selectionLevels, selectionOptions, shouldAutoSelect, shouldHideChoice, bookingSteps, DEFAULT_GROUP_LABEL, DEFAULT_SUBGROUP_LABEL, DEFAULT_FREQUENCY_LABEL } from './booking-layout.js?v=flex-designer-20261129';

import { MAX_BOOKING_LINES, MAX_BOOKING_QUANTITY, bookingQuantity, buildBookingCart, frequencySubtotals } from './booking-cart.js?v=empty-date-20261129';
import { postcodeSector,townKey } from './backup-round-analysis.js?v=local-towns-v5';
import { emptyDateBounds, validateNextEmptyDate, formatEmptyDate } from './booking-date.js?v=empty-date-20261129';

const root = document.getElementById('booking-root');
const params = new URL(location.href).searchParams;
const id = params.get('id');
const previewOnly=params.get('preview')==='1';
let config = null;
let submitting = false;
let lastSubmission = null;

function node(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
function postHeight() {
  try { window.parent.postMessage({ type: 'bookingkit:height', height: document.documentElement.scrollHeight }, '*'); }
  catch { /* no embedding parent */ }
}
function status(text, bad = false) {
  let box = document.querySelector('.status');
  if (!box) {
    box = node('div', 'status'); root.querySelector('.widget-wrap')?.prepend(box);
  }
  box.textContent = text;
  box.classList.toggle('error', bad);
  postHeight();
}
function field(name, title, type, required, full) {
  const label = node('label', full ? 'full' : '');
  label.append(node('span', '', title));
  const input = node(name === 'notes' ? 'textarea' : 'input');
  input.name = name;
  if (input.tagName === 'INPUT') input.type = type || 'text';
  input.required = Boolean(required);
  if (name === 'customerName') input.autocomplete = 'name';
  if (name === 'email') input.autocomplete = 'email';
  if (name === 'phone') input.autocomplete = 'tel';
  if (name === 'postcode') input.autocomplete = 'postal-code';
  if (name === 'addressLine') input.autocomplete = 'street-address';
  label.append(input);
  return label;
}
function selectOption(value, label) {
  const option = node('option', '', label);
  option.value = value;
  return option;
}
function selectField(title, select) {
  const label = node('label', 'widget-select-field');
  label.append(node('span', '', title), select);
  return label;
}
const BIN_COLOURS = Object.freeze({
  black:'#343434', brown:'#86552f', blue:'#3478ce', green:'#39834b',
  grey:'#808080', gray:'#808080', purple:'#7954a6', red:'#ba3434',
  yellow:'#d7b52b', orange:'#d27728', white:'#e1e6e8'
});
function binPicture(colour) {
  const picture = node('span','bin-picture');
  picture.setAttribute('aria-hidden','true');
  picture.style.setProperty('--bin-colour',Object.hasOwn(BIN_COLOURS,colour) ? BIN_COLOURS[colour] : '#82959e');
  picture.append(node('span','bin-lid'),node('span','bin-body'),node('span','bin-wheels'));
  return picture;
}

// Both controls share the same value model. Only the browser's form controls
// and basket validation are used to determine whether a choice is complete.
function choiceControl(label, style, onChange) {
  let current = '';
  let choices = [];
  let element;
  let wrapper;
  let selectedButtons = [];
  if (style === 'dropdown') {
    element = node('select');
    element.required = true;
    wrapper = selectField(label,element);
    element.addEventListener('change',()=>{
      current = element.value;
      onChange();
    });
  } else {
    wrapper = node('div','widget-select-field choice-field');
    wrapper.append(node('span','',label));
    element = node('div','choice-buttons' + (style === 'bins' ? ' bin-buttons' : ''));
    element.setAttribute('role','group');
    element.setAttribute('aria-label',label);
    wrapper.append(element);
  }
  function setOptions(options, automatic, hide) {
    choices = options;
    current = automatic && options.length === 1 ? options[0].value : '';
    wrapper.hidden = hide && options.length === 1;
    if (style === 'dropdown') {
      element.replaceChildren();
      if (!current) element.append(selectOption('', options.length ? 'Select ' + label.toLowerCase() : 'Choose previous option first'));
      for (const option of options) element.append(selectOption(option.value,option.label));
      element.value = current;
      element.disabled = options.length === 0;
    } else {
      selectedButtons = [];
      element.replaceChildren();
      if (!options.length) element.append(node('p','choice-empty','Choose previous option first'));
      for (const option of options) {
        const button = node('button','choice-button');
        button.type = 'button';
        if (style === 'bins') {
          button.append(binPicture(String(option.services[0]?.group || '').trim().toLowerCase()));
        }
        button.append(node('span','',option.label));
        button.setAttribute('aria-pressed',String(option.value === current));
        button.addEventListener('click',()=>{
          if (current === option.value) return;
          current = option.value;
          for (const entry of selectedButtons) entry.button.setAttribute('aria-pressed',String(entry.value === current));
          onChange();
        });
        selectedButtons.push({button,value:option.value});
        element.append(button);
      }
    }
  }
  return {wrapper,setOptions,value:()=>current,selected:()=>choices.find(option=>option.value===current)};
}
function serviceSelectors(settings, formatPrice, quantityField, onChange) {
  const box = node('div', 'service-dropdowns');
  if (settings.bookingLayout === 'grouped') {
    const levels = selectionLevels(settings);
    const labels = {
      group:settings.groupLabel || DEFAULT_GROUP_LABEL,
      subgroup:settings.subgroupLabel || DEFAULT_SUBGROUP_LABEL,
      frequency:settings.frequencyLabelText || DEFAULT_FREQUENCY_LABEL
    };
    const styles = {group:settings.groupControl,subgroup:settings.subgroupControl,frequency:settings.frequencyControl};
    const controls = levels.map((level,index)=>choiceControl(labels[level],styles[level],()=>updateFrom(index+1)));
    function updateFrom(start) {
      let available = settings.services;
      for (let i=0;i<levels.length;i++) {
        if (i>=start) {
          const options=selectionOptions(available,levels[i],i===levels.length-1,formatPrice);
          controls[i].setOptions(options,shouldAutoSelect(settings,levels[i],options.length),shouldHideChoice(settings,options.length));
        }
        available = controls[i].selected()?.services || [];
      }
      onChange();
    }
    // Keep the compact colour/quantity row for the original dropdown layout.
    if (styles[levels[0]] === 'dropdown') {
      const top=node('div','bin-select-top');
      top.append(controls[0].wrapper,quantityField);
      box.append(top,...controls.slice(1).map(control=>control.wrapper));
    } else {
      quantityField.classList.add('standalone-quantity');
      box.append(...controls.map(control=>control.wrapper),quantityField);
    }
    updateFrom(0);
    return {box,frequencyAnchor:levels.at(-1)==='frequency'&&levels.length>1?controls.at(-1).wrapper:null,getServiceId:()=>controls[controls.length-1].selected()?.services[0]?.id || ''};
  }
  const control=choiceControl('Service','dropdown',onChange);
  const options=settings.services.map(service=>{
    const schedule=readFrequency(service);
    return {value:service.id,label:service.name + ' — ' + frequencyLabel(schedule.frequencyType,schedule.frequencyInterval) +
      ' ('+formatPrice(service.pricePence)+')',services:[service]};
  });
  control.setOptions(options,shouldAutoSelect(settings,'service',options.length),shouldHideChoice(settings,options.length));
  const top=node('div','bin-select-top');
  top.append(control.wrapper,quantityField);
  box.append(top);
  return {box,getServiceId:()=>control.value()};
}
function serviceCards(settings, formatPrice, rowId, quantityField, onChange) {
  const box = node('div', 'service-list bin-card-list');
  const automatic = shouldAutoSelect(settings,'service',settings.services.length);
  const hide = shouldHideChoice(settings,settings.services.length);
  for (const service of settings.services) {
    const choice = node('label', 'service-choice');
    const radio = node('input');
    radio.type = 'radio';
    radio.name = 'service-choice-' + rowId;
    radio.value = service.id;
    radio.required = true;
    radio.checked = automatic;
    choice.hidden = hide;
    radio.addEventListener('change', onChange);
    const names = node('span');
    names.append(node('span', 'service-name', service.name));
    const schedule = readFrequency(service);
    names.append(node('small', '', frequencyLabel(schedule.frequencyType, schedule.frequencyInterval)));
    choice.append(radio, names, node('strong', '', formatPrice(service.pricePence)));
    box.append(choice);
  }
  box.append(quantityField);
  return { box, getServiceId: () => box.querySelector('input[type="radio"]:checked')?.value || '' };
}
function bookingBasket(settings, currency, onValidity, getArea, onEstimateUpdate) {
  const box = node('section', 'booking-basket');
  box.append(node('h2', '', 'Choose your services'),
    node('p', 'basket-note', 'Choose the next day each bin will be emptied. For different emptying dates, add separate bins. Your cleaning date is subject to confirmation.'));
  const list = node('div', 'booking-lines');
  const add = node('button', 'basket-add', '+ Add another bin');
  add.type = 'button';
  const summary = node('section', 'basket-summary');
  summary.setAttribute('aria-live', 'polite');
  const formatPrice = pence => currency.format(pence / 100);
  const rows = [];
  let nextId = 0;
  let currentCart = null;
  let estimateKey=null,estimateRows=new Map(),estimateState='idle',estimateController=null,estimateTimer=null;
  const itemKey=item=>JSON.stringify([item.serviceId,item.nextEmptyDate]);

  function selections() {
    return rows.map(row => ({ serviceId: row.getServiceId(), quantity: row.quantity.value, nextEmptyDate: row.emptyDate.value }));
  }
  function estimateText(item){
    if(!settings.cleaningEstimates||!item.nextEmptyDate)return '';
    const result=estimateRows.get(itemKey(item));
    if(result?.date)return 'Estimated first clean: '+formatEmptyDate(result.date)+(result.matchedEmptyDate?' (after collection '+formatEmptyDate(result.matchedEmptyDate)+')':'');
    if(result)return 'Cleaning date needs confirmation by the business.';
    if(estimateState==='waiting')return 'Calculating first cleaning date…';
    if(estimateState==='failed')return 'Cleaning date estimate unavailable — business will confirm.';
    return 'Enter your town or postcode to calculate the first clean.';
  }
  function updateEstimates(cart){
    if(!settings.cleaningEstimates)return;
    const area=getArea(),items=(cart?.items||[]).filter(item=>item.nextEmptyDate).map(({serviceId,nextEmptyDate})=>({serviceId,nextEmptyDate}));
    const key=items.length&&area?JSON.stringify({widgetId:id,...area,items}):null;
    if(key===estimateKey)return;
    estimateKey=key;estimateRows=new Map();clearTimeout(estimateTimer);estimateController?.abort();estimateController=null;
    estimateState=key?'waiting':'idle';
    if(!key)return;
    // Only area, service IDs and dates are sent. No name, full address,
    // contact information or full postcode is needed for the estimate.
    estimateTimer=setTimeout(async()=>{
      const controller=new AbortController();estimateController=controller;
      try{
        const r=await fetch('/api/cleaning-estimates',{method:'POST',headers:{'Content-Type':'application/json'},body:key,signal:controller.signal,cache:'no-store'});
        const result=await r.json();
        if(!r.ok||result.estimatedOnly!==true||!Array.isArray(result.items))throw Error('Invalid estimate');
        if(estimateKey!==key||controller.signal.aborted)return;
        estimateRows=new Map(result.items.map(i=>[itemKey(i),i]));estimateState='complete';
      }catch{
        if(estimateKey!==key||controller.signal.aborted)return;
        estimateState='failed';
      }
      refresh();onEstimateUpdate?.();
    },350);
  }
  function refresh() {
    const bounds = emptyDateBounds();
    for (const row of rows) {
      row.emptyDate.min = bounds.min;
      row.emptyDate.max = bounds.max;
    }
    const raw = selections();
    currentCart = null;
    let message = '';
    try { currentCart = buildBookingCart(settings.services, raw, { today: bounds.min }); }
    catch (error) {
      message = raw.some(item => !item.serviceId) ? 'Choose a service for every bin.' : error.message;
    }
    const completeRows = raw.filter(item => {
      if (!item.serviceId) return false;
      try {
        bookingQuantity(item.quantity);
        if (item.nextEmptyDate) validateNextEmptyDate(item.nextEmptyDate, bounds.min);
        return true;
      } catch { return false; }
    });
    let displayCart = currentCart;
    if (!displayCart && completeRows.length) {
      try { displayCart = buildBookingCart(settings.services, completeRows, { today: bounds.min, allowMissingDates: true }); } catch {}
    }
    updateEstimates(displayCart);
    summary.replaceChildren(node('h3', '', 'Pricing summary'));
    if (displayCart) {
      for (const item of displayCart.items) {
        const schedule = readFrequency(item);
        const line = node('div', 'basket-summary-line');
        const name = node('div', 'basket-item-name');
        name.append(node('span', '', item.quantity + ' × ' + item.name),
          node('small', '', frequencyLabel(schedule.frequencyType, schedule.frequencyInterval) +
            ' · ' + formatPrice(item.unitPricePence) + ' each'),
          node('small', 'basket-empty-date', item.nextEmptyDate
            ? 'Next emptied: ' + formatEmptyDate(item.nextEmptyDate)
            : 'Next emptying date not selected'));
        const estimate=estimateText(item);if(estimate)name.append(node('small','basket-clean-date',estimate));
        if (settings.bookingLayout === 'grouped' && settings.groupedSubcategory === true) {
          const service = settings.services.find(entry => entry.id === item.serviceId);
          if (service?.subgroup) name.append(node('small', '', [service.group, service.subgroup].filter(Boolean).join(' · ')));
        }
        line.append(name, node('strong', '', formatPrice(item.lineTotalPence)));
        summary.append(line);
      }
      const groups = frequencySubtotals(displayCart.items);
      if (groups.length > 1) {
        const subtotals = node('div', 'basket-subtotals');
        for (const group of groups) {
          const line = node('div', 'basket-summary-line');
          line.append(node('span', '', group.label), node('strong', '', formatPrice(group.totalPricePence)));
          subtotals.append(line);
        }
        summary.append(subtotals);
      }
      const total = node('div', 'basket-total');
      total.append(node('span', '', (currentCart ? 'Selected cleans' : 'Selected so far') +
        ' (' + displayCart.totalQuantity + ' ' + (displayCart.totalQuantity === 1 ? 'bin' : 'bins') + ')'),
        node('strong', '', formatPrice(displayCart.totalPricePence)));
      summary.append(total);
      if (groups.length > 1) summary.append(node('p', 'basket-note', 'Total for one clean of each selected bin. Different cleaning schedules are charged separately as applicable.'));
    }
    if (!currentCart) summary.append(node('p', 'basket-note', message || 'Select a bin to see pricing.'));
    add.disabled = rows.length >= MAX_BOOKING_LINES ||
      (currentCart !== null && currentCart.totalQuantity >= MAX_BOOKING_QUANTITY);
    rows.forEach((row, index) => {
      row.title.textContent = 'Bin ' + (index + 1);
      const estimate=estimateText({serviceId:row.getServiceId(),nextEmptyDate:row.emptyDate.value});row.estimate.textContent=estimate;row.estimate.hidden=!estimate;
      row.remove.hidden = rows.length === 1;
      row.remove.setAttribute('aria-label', 'Remove bin ' + (index + 1));
    });
    onValidity(Boolean(currentCart));
    postHeight();
  }

  function addRow() {
    if (rows.length >= MAX_BOOKING_LINES) return;
    const rowId = ++nextId;
    const card = node('div', 'booking-line');
    const header = node('div', 'booking-line-heading');
    const title = node('strong', '', 'Bin ' + (rows.length + 1));
    const remove = node('button', 'basket-remove', 'Remove');
    remove.type = 'button';
    header.append(title, remove);
    const quantity = node('input');
    quantity.type = 'number';
    quantity.inputMode = 'numeric';
    quantity.min = '1';
    quantity.max = String(MAX_BOOKING_QUANTITY);
    quantity.step = '1';
    quantity.value = '1';
    quantity.required = true;
    quantity.addEventListener('input', refresh);
    const quantityField = selectField('Quantity', quantity);
    const chooser = ['dropdown', 'grouped'].includes(settings.bookingLayout)
      ? serviceSelectors(settings, formatPrice, quantityField, refresh)
      : serviceCards(settings, formatPrice, rowId, quantityField, refresh);
    const emptyDate = node('input');
    emptyDate.type = 'date';
    emptyDate.required = true;
    const bounds = emptyDateBounds();
    emptyDate.min = bounds.min;
    emptyDate.max = bounds.max;
    emptyDate.addEventListener('input', refresh);
    emptyDate.addEventListener('change', refresh);
    const dateField = selectField('Next bin emptying date *', emptyDate);
    dateField.classList.add('bin-empty-date');
    dateField.append(node('small', 'basket-note', 'Select the next collection date for all bins on this row.'));
    const estimate=node('small','basket-clean-date');estimate.setAttribute('aria-live','polite');estimate.hidden=true;dateField.append(estimate);
    const row = { card, title, remove, quantity, emptyDate, estimate, getServiceId: chooser.getServiceId };
    remove.addEventListener('click', () => {
      if (rows.length <= 1) return;
      rows.splice(rows.indexOf(row), 1);
      card.remove();
      refresh();
    });
    card.append(header, chooser.box);
    if(chooser.frequencyAnchor)chooser.frequencyAnchor.before(dateField);
    else card.append(dateField);
    rows.push(row);
    list.append(card);
    refresh();
  }
  add.addEventListener('click', addRow);
  box.append(list, add, summary);
  addRow();
  summary.tabIndex = -1;
  return { box, summary, selections, valid: () => Boolean(currentCart), refresh };
}
function submitOwnerPreview(booking,requestId){
  if(window.parent===window)return Promise.reject(Error('Open the signed-in dashboard Preview tab.'));
  return new Promise((resolve,reject)=>{
    let timer;
    function cleanup(){clearTimeout(timer);window.removeEventListener('message',receive);}
    function receive(event){
      if(!isPreviewResultMessage(event,{origin:location.origin,parent:window.parent,requestId,widgetId:id}))return;
      cleanup();
      if(event.data.error)reject(Error(event.data.error));else resolve(event.data.result);
    }
    window.addEventListener('message',receive);
    timer=setTimeout(()=>{cleanup();reject(Error('Test did not return a result. You can safely run another read-only test.'));},45000);
    window.parent.postMessage({type:PREVIEW_REQUEST,widgetId:id,requestId,booking},location.origin);
  });
}
function render(data) {
  config = data;
  root.replaceChildren();
  const settings = { ...data.settings, ...presentationSettings(data.settings) };
  const wrap = node('div', 'widget-wrap');
  const accent=settings.accent || '#16b8a6';
  wrap.style.setProperty('--accent',accent);
  // Choose readable text for either a dark or a light custom accent.
  const rgb=accent.slice(1).match(/.{2}/g)?.map(value=>parseInt(value,16)/255) || [0,0,0];
  const luminance=rgb.map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4)
    .reduce((sum,value,index)=>sum+value*[0.2126,0.7152,0.0722][index],0);
  wrap.style.setProperty('--accent-ink',luminance>0.179?'#000000':'#ffffff');
  wrap.dataset.font=settings.fontStyle;
  wrap.dataset.surface=settings.surfaceStyle;
  wrap.dataset.corners=settings.cornerStyle;
  wrap.dataset.buttonStyle=settings.buttonStyle;
  wrap.append(node('div', 'widget-kicker', data.businessName.toUpperCase()));
  wrap.append(node('h1', '', settings.heading));
  wrap.append(node('p', '', settings.description || 'Request your booking below.'));
  const form = node('form');
  form.noValidate = true; // Validate current settings and contact values explicitly on submission.
  const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: settings.currency || 'GBP' });
  const wizard=settings.formFlow==='wizard';
  const steps=bookingSteps(settings);
  let stepIndex=0;
  const submitLabel=previewOnly?'Submit test booking':'Request booking →';
  const submit = node('button', 'primary-action', submitLabel);
  submit.type = 'submit';
  let termsCheckbox=null;
  function updateSubmit(valid) {
    submit.disabled = (!previewOnly&&!data.available) || submitting || !valid || (termsCheckbox!==null&&!termsCheckbox.checked);
  }
  const getArea=()=>{
    if(Array.isArray(settings.townOptions)){const town=townKey(form.querySelector('[name="town"]')?.value);return town?{town}:null;}
    const sector=postcodeSector(form.querySelector('[name="postcode"]')?.value);return sector?{sector}:null;
  };
  const basket = bookingBasket({...settings,cleaningEstimates:settings.cleaningEstimates&&(previewOnly||data.available)}, currency, updateSubmit,getArea,()=>{if(wizard&&steps[stepIndex]==='review'&&form.isConnected)refreshReview();});
  const details = node('div', 'details');
  details.append(
    field('customerName', 'Full name *', 'text', true, true),
    field('addressLine', 'Full address *', 'text', true, true),
    field('postcode', 'Postcode *', 'text', true, true),
    field('email', 'Email address' + (settings.emailRequired ? ' *' : ''), 'email', settings.emailRequired),
    field('phone', 'Phone number' + (settings.phoneRequired ? ' *' : ''), 'tel', settings.phoneRequired)
  );
  if(Array.isArray(settings.townOptions)){
    const town=node('select');town.name='town';town.required=true;town.autocomplete='address-level2';
    town.append(selectOption('','Choose your town'));
    for(const name of settings.townOptions)town.append(selectOption(name,name));
    const label=selectField('Town *',town);label.classList.add('full');details.append(label);
  }
  if (settings.notesEnabled) details.append(field('notes', 'Comments (optional)', null, false, true));
  const contactInput=name=>details.querySelector('[name="'+name+'"]');
  function syncContactValidity() {
    const email=contactInput('email'), phone=contactInput('phone');
    const name=contactInput('customerName'), address=contactInput('addressLine'), postcode=contactInput('postcode');
    email.setCustomValidity(!email.value.trim() && !phone.value.trim() && !settings.emailRequired && !settings.phoneRequired
      ? 'Enter an email address or phone number.' : '');
    name.setCustomValidity(name.value.trim().length<2?'Enter your full name.':'');
    address.setCustomValidity(address.value.trim().length<4?'Enter your full address.':'');
    postcode.setCustomValidity(!postcode.value.trim()?'Enter your postcode.':'');
  }
  details.addEventListener('input',syncContactValidity);
  details.addEventListener('change',syncContactValidity);
  details.addEventListener('input',event=>{if(['town','postcode'].includes(event.target.name))basket.refresh();});
  details.addEventListener('change',event=>{if(['town','postcode'].includes(event.target.name))basket.refresh();});
  syncContactValidity();
  const detailsSection=node('section','contact-section');
  const detailsHeading=node('h2','section-title','Your details');
  if (wizard) detailsSection.append(detailsHeading);
  detailsSection.append(details);
  const review=node('section','booking-review');
  review.append(node('h2','section-title','Review your booking'));
  const contactReview=node('div','review-contact');
  const reviewSummary=node('div','review-summary');
  review.append(contactReview,reviewSummary,node('p','basket-note','Please check your details and bin collection dates before submitting. Cleaning dates are subject to confirmation.'));
  const panels={details:detailsSection,bins:basket.box,review};
  const stepNames={details:'Your details',bins:'Your bins',review:'Review'};
  const stepStatus=node('div','wizard-progress');
  stepStatus.setAttribute('aria-live','polite');
  const nav=node('div','wizard-nav');
  const back=node('button','wizard-back','← Back');
  const next=node('button','primary-action','Continue →');
  back.type=next.type='button';
  function refreshReview() {
    contactReview.replaceChildren(node('h3','','Contact details'));
    for (const [key,label] of [['customerName','Name'],['addressLine','Address'],['postcode','Postcode'],['town','Town'],['email','Email'],['phone','Phone'],['notes','Notes']]) {
      const value=contactInput(key)?.value.trim();
      if (value) {
        const line=node('div','review-detail');
        line.append(node('strong','',label),node('span','',value));
        contactReview.append(line);
      }
    }
    const copy=basket.summary.cloneNode(true);
    copy.removeAttribute('aria-live');
    copy.removeAttribute('tabindex');
    reviewSummary.replaceChildren(copy);
  }
  function showStep(index, focus=false) {
    stepIndex=index;
    const key=steps[index];
    if (key==='review') {basket.refresh();refreshReview();}
    for (const step of steps) panels[step].hidden=step!==key;
    stepStatus.textContent='Step '+(index+1)+' of '+steps.length+' · '+stepNames[key];
    back.hidden=index===0;
    next.hidden=key==='review';
    submit.hidden=key!=='review';
    updateSubmit(basket.valid());
    if (focus) {
      stepStatus.tabIndex=-1;
      stepStatus.focus({preventScroll:true});
      stepStatus.scrollIntoView({block:'nearest'});
    }
    postHeight();
  }
  function validateStep(key, report=false) {
    if (key==='details') syncContactValidity();
    if (key==='bins') basket.refresh();
    const invalid=Array.from(panels[key].querySelectorAll('input,select,textarea')).find(control=>!control.checkValidity());
    const valid=!invalid && (key!=='bins' || basket.valid());
    if (!valid && report) {
      if (invalid) invalid.reportValidity();
      else basket.summary.focus();
    }
    return valid;
  }
  function advance() {
    if (!submitting && stepIndex<steps.length-1 && validateStep(steps[stepIndex],true)) showStep(stepIndex+1,true);
  }
  for (const key of steps) form.append(panels[key]);
  if(settings.termsEnabled===true){
    const terms=node('section','booking-terms');
    if(settings.termsText){
      const expandable=node('details','terms-details');
      expandable.append(node('summary','','Read terms and conditions'),node('div','terms-copy',settings.termsText));
      terms.append(expandable);
    }
    if(settings.termsUrl){
      const link=node('a','terms-link','View terms and conditions');
      const url=new URL(settings.termsUrl);
      if(url.protocol==='https:'&&!url.username&&!url.password){
        link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';terms.append(link);
      }
    }
    const label=node('label','terms-check');
    termsCheckbox=node('input');termsCheckbox.type='checkbox';termsCheckbox.name='termsAccepted';termsCheckbox.required=true;
    termsCheckbox.addEventListener('change',()=>updateSubmit(basket.valid()));
    label.append(termsCheckbox,node('span','','I accept the terms and conditions *'));terms.append(label);
    (wizard?review:form).append(terms);
  }
  if (wizard) {
    // Hidden steps remain enabled so their values are included in FormData.
    // Validate each step explicitly before moving or submitting.
    form.noValidate=true;
    form.prepend(stepStatus);
    nav.append(back,next,submit);
    form.append(nav);
    back.addEventListener('click',()=>{if(!submitting && stepIndex>0)showStep(stepIndex-1,true);});
    next.addEventListener('click',advance);
    showStep(0);
  } else {
    form.append(submit);
    updateSubmit(basket.valid());
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    if (wizard && steps[stepIndex]!=='review') {advance();return;}
    if (!previewOnly&&!data.available) return;
    for (const key of steps.filter(step=>step!=='review')) {
      if (!validateStep(key)) {
        if (wizard) showStep(steps.indexOf(key),true);
        validateStep(key,true);
        return;
      }
    }
    if(termsCheckbox&&!termsCheckbox.checked){termsCheckbox.reportValidity();return;}
    const values = new FormData(form);
    const booking = Object.fromEntries(['customerName','email','phone','postcode','town','addressLine','notes']
      .filter(key => values.has(key)).map(key => [key, values.get(key)]));
    booking.items = basket.selections();
    if(termsCheckbox){booking.termsAccepted=termsCheckbox.checked;booking.termsVersion=settings.termsVersion;}
    const signature = JSON.stringify(booking);
    if (lastSubmission?.signature !== signature) lastSubmission = {signature,clientRef:crypto.randomUUID()};
    submitting = true;
    submit.disabled = true;
    submit.textContent = 'Submitting…';
    back.disabled = true;
    try {
      if(previewOnly){
        const result=await submitOwnerPreview(booking,crypto.randomUUID());
        const lines=previewResultLines(result);
        const outcome=node('section','preview-test-result');
        outcome.setAttribute('role','status');
        outcome.append(node('h2','','Test booking result'));
        for(const line of lines)outcome.append(node('p','',line));
        const another=node('button','primary-action','Try another test booking');
        another.type='button';another.addEventListener('click',()=>render(data));
        outcome.append(another);
        form.replaceChildren(outcome);
        status('Read-only test completed. No real booking was made.');
        return;
      }
      const r = await fetch('/api/submit-booking', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ widgetId: id, clientRef: lastSubmission.clientRef, booking })
      });
      const result = await r.json();
      if(r.status===202&&result.reference){
        form.replaceChildren(node('h2','','Booking needs review'));
        status(result.error||('Contact the business with reference '+result.reference+'. Do not resubmit.'),true);
        return;
      }
      if (!r.ok || !result.ok) throw new Error(result.error || 'Unable to confirm booking');
      form.replaceChildren(node('h2', '', result.scheduleStatus==='verified'?'Booking confirmed':'Booking received'));
      status('Your booking reference: ' + result.reference+(result.scheduleStatus==='verified'?'':'. Your requested schedule has been submitted; the business will confirm your cleaning dates.'));
    } catch (error) { status(error.message, true); }
    finally { submitting = false; back.disabled = false; submit.textContent = submitLabel; updateSubmit(basket.valid()); }
  });
  wrap.append(form);
  wrap.append(node('div', 'powered', 'Powered by BookingKit'));
  root.append(wrap);
  basket.refresh();
  if(previewOnly)status('Owner preview — submit a read-only test. No real bookings, messages or charges.');
  else if (!data.available) status('Online bookings are not currently available. Please contact the business directly.');
  postHeight();
}
async function initialize() {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(id || '')) throw new Error('Invalid booking form');
    const r = await fetch('/api/public-widget?id=' + encodeURIComponent(id), { cache: 'no-store' });
    if (!r.ok) throw new Error('Booking form unavailable');
    render(await r.json());
  } catch (error) {
    root.replaceChildren(node('div', 'status error', error.message));
    postHeight();
  }
}
const observer = new MutationObserver(postHeight);
observer.observe(document.body, { subtree: true, childList: true });
window.addEventListener('resize', postHeight);
initialize();
