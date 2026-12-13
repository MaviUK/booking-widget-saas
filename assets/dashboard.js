import {setupProgress,setupKey,previewKey,previewOutcome,SETUP_STEPS} from './onboarding.js?v=local-towns-v5';
import { setupEmailPanel } from './email-panel.js?v=emails-live-20261213';
import { normaliseSchedule, WEEKDAYS, SCHEDULE_REASONS, assertCurrentBackupSchedule, validateBackupProposal, backupSaveMatches } from './scheduling.js?v=next-clean-v1';
import { PREVIEW_REQUEST, PREVIEW_RESULT, isPreviewFrameMessage } from './preview-bridge.js?v=property-match-v2';
import {customerMatchReasonLabel} from './customer-match-reasons.js?v=property-match-v2';
import { BACKUP_DETECTOR_VERSION,backupEvidenceWindowStart,townLabel,areaRuleKey } from './backup-round-analysis.js?v=local-towns-v5';
import { parseAuthRedirect, passwordValidationError, recoveryEndpoint } from './auth-recovery.js';
import { eligibleSqueegeeJobChoices } from './test-job-choices.js?v=full-catalog-20261129';
import { MAX_SERVICES, makeServiceDrafts, newServiceDraft, changeServiceMapping, serviceSettingsFromDrafts } from './service-designer.js?v=subcategory-20261129';
import { bookingLayoutSettings, designerLayoutValue, layoutFromDesignerChoice, cleanGroup, DEFAULT_GROUP_LABEL, DEFAULT_SUBGROUP_LABEL, DEFAULT_FREQUENCY_LABEL, MAX_GROUP_LENGTH, presentationSettings, availableSelectionOrders } from './booking-layout.js?v=flex-designer-20261129';
import { FREQUENCY_TYPES, MAX_INTERVAL, readFrequency, frequencyLabel } from './frequency.js?v=flex-frequency-20261129';
import { DASHBOARD_TABS, applyDashboardTab, keyboardTab } from './dashboard-tabs.js?v=emails-live-20261213';
const el = (id) => document.getElementById(id);
let client = null;
let account = null;
let businesses = [];
let selectedId = null;
let creating = false;
let recoveryMode = false;
let serviceCatalog = [];
let testJobCatalog = [];
let testJobCatalogBusinessId = null;
let testJobAlreadyReserved = false;
let customerSearchResults = [];
let customerSearchBusinessId = null;

let catalogBusinessId = null;
let serviceDrafts = [];
let catalogueLoading = false;
let activeTab = 'overview';
let draftBusinessId = null;
let savedDraftFingerprint = null;
let savingSettings = false;
let scheduleCatalogue=[],scheduleCatalogueKey=null,scheduleStoredRounds=[];
let onboardingPreview=null,onboardingControls=null,onboardingControlRequest=0;
let existingTestDraft=null,existingTestSending=false;
const emailPanel=setupEmailPanel({el,getBusiness:()=>selected(),getToken:accessToken,isSignedIn:()=>!!account});

function draftFingerprint() {
  const fields = Array.from(el('settings-form').querySelectorAll('input[id^="form-"],select[id^="form-"],textarea[id^="form-"]'))
    .map(field => [field.id, field.type === 'checkbox' ? field.checked : field.value]);
  return JSON.stringify([fields,serviceDrafts]);
}
function hasUnsavedSettings() {
  return draftBusinessId === selectedId && savedDraftFingerprint !== null &&
    draftFingerprint() !== savedDraftFingerprint;
}
function updateDraftStatus() {
  const dirty = hasUnsavedSettings();
  const status = el('draft-status');
  status.textContent = savingSettings ? 'Saving settings…' : dirty ? 'Unsaved changes' : 'All changes saved';
  status.classList.toggle('unsaved',dirty);
  el('preview-draft-notice').hidden = !dirty;
  renderOnboarding();
  paintExistingTest();
}
function selectDashboardTab(value, scroll = false, focus = false) {
  activeTab = applyDashboardTab(el,value);
  if(activeTab==='emails')void emailPanel.show();
  updateDraftStatus();
  if (scroll && !el('business-editor').hidden) {
    const anchor = el('dashboard-tab-anchor');
    // Reset a long services-page scroll when switching to another section.
    anchor.scrollIntoView({block:'start',behavior:'instant'});
  }
  if (focus) el('tab-' + activeTab).focus({preventScroll:true});
}
function mayDiscardSettings() {
  return (!hasUnsavedSettings() || confirm('You have unsaved form settings. Leave this business without saving?')) && emailPanel.mayLeave();
}
function revealInvalidSettings() {
  const invalid = Array.from(el('settings-form').elements)
    .find(field => field.willValidate && !field.checkValidity());
  if (!invalid) return false;
  const panel = invalid.closest('[role="tabpanel"]');
  if (panel) selectDashboardTab(panel.id.replace('pane-',''),true);
  invalid.reportValidity();
  notice('Check the highlighted field before saving your form settings.',true);
  return true;
}
function notice(message, bad = false) {
  const inWorkspace = !el('workspace').hidden && !el('business-editor').hidden;
  const node = el(inWorkspace ? 'workspace-notice' : 'notice');
  el(inWorkspace ? 'notice' : 'workspace-notice').hidden = true;
  node.textContent = message;
  node.hidden = false;
  node.classList.toggle('error', bad);
}
function clearNotice() { el('notice').hidden = true; el('workspace-notice').hidden = true; }
function show(panel) {
  for (const id of ['setup-panel', 'auth-panel', 'workspace']) el(id).hidden = id !== panel;
}
function setAuthView(mode) {
  for (const [view, id] of [['login', 'auth-form'], ['forgot', 'forgot-form'], ['reset', 'reset-form']]) {
    el(id).hidden = view !== mode;
  }
  const titles = {
    login: creating ? 'Create your account.' : 'Welcome back.',
    forgot: 'Reset your password.',
    reset: 'Choose a new password.'
  };
  const captions = {
    login: 'Secure access to your booking forms and business settings.',
    forgot: 'Enter the email address you used when registering.',
    reset: 'Set a new password for your BookingKit account.'
  };
  el('auth-heading').textContent = titles[mode] || titles.login;
  el('auth-caption').textContent = captions[mode] || captions.login;
  if (mode === 'login') {
    el('auth-submit').textContent = creating ? 'Create account' : 'Sign in';
    el('auth-toggle').textContent = creating ? 'Already have an account? Sign in' : 'New here? Create an account';
    el('forgot-password').hidden = creating;
  }
}
function readSession() {
  try { return JSON.parse(sessionStorage.getItem('bookingkit_session') || 'null'); }
  catch { return null; }
}
function saveSession(data) {
  account = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + (data.expires_in || 3600) * 1000
  };
  sessionStorage.setItem('bookingkit_session', JSON.stringify(account));
}
function processEmailConfirmation() {
  const callback = parseAuthRedirect(window.location.hash);
  if (callback.kind === 'none') return 'none';
  // Remove the token-bearing fragment immediately. Never leave it visible
  // in browser history or address-bar screenshots.
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  if (callback.kind === 'error' || callback.kind === 'invalid') {
    account = null;
    recoveryMode = false;
    sessionStorage.removeItem('bookingkit_session');
    setAuthView('forgot');
    notice('This link has expired or is invalid. Request another password reset email.', true);
    return 'error';
  }
  saveSession(callback.session);
  if (callback.kind === 'recovery') {
    recoveryMode = true;
    setAuthView('reset');
    notice('Reset link accepted. Choose a new password below.');
    return 'recovery';
  }
  return 'signed_in';
}
function logOut() {
  clearExistingTest();
  onboardingPreview=null;onboardingControls=null;onboardingControlRequest++;
  emailPanel.clear();
  resetBackupAnalysis();
  account = null;
  recoveryMode = false;
  customerSearchResults = [];
  customerSearchBusinessId = null;
  testJobCatalog = [];
  testJobCatalogBusinessId = null;
  serviceCatalog = [];
  catalogBusinessId = null;
  serviceDrafts = [];
  draftBusinessId = null;
  savedDraftFingerprint = null;
  activeTab = 'overview';
  savingSettings = false;
  el('settings-form').inert = false;
  clearNotice();
  el('customer-match-form').reset();
  el('customer-picker').replaceChildren();
  el('customer-picker').disabled = true;
  el('test-job-ack').checked = false;
  sessionStorage.removeItem('bookingkit_session');
  el('signout').hidden = true;
  creating = false;
  setAuthView('login');
  show('auth-panel');
}
async function authFetch(endpoint, body) {
  const r = await fetch(client.supabaseUrl.replace(/\/$/, '') + '/auth/v1/' + endpoint, {
    method: 'POST',
    headers: { apikey: client.publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.msg || data.error_description || data.message || 'Could not complete authentication');
  return data;
}
async function accessToken() {
  if (!account) throw new Error('Sign in first');
  if (Date.now() > account.expires_at - 60000) {
    if (!account.refresh_token) throw new Error('Session expired');
    const refreshed = await authFetch('token?grant_type=refresh_token', { refresh_token: account.refresh_token });
    saveSession(refreshed);
  }
  return account.access_token;
}
async function admin(method = 'GET', payload) {
  const token = await accessToken();
  const r = await fetch('/api/admin', {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: payload ? JSON.stringify(payload) : undefined
  });
  const result = await r.json().catch(() => ({}));
  if (r.status === 401) { logOut(); throw new Error('Your session expired. Please sign in again.'); }
  if (!r.ok) throw new Error(result.error || 'An error occurred');
  return result;
}
async function refresh() {
  const result = await admin();
  businesses = result.businesses || [];
  selectedId = businesses.some(b => b.id === selectedId) ? selectedId : businesses[0]?.id || null;
  render();
}

function updateTestJobButton() {
  const b = selected();
  const chosen = el('test-job-service').value;
  const choices = eligibleSqueegeeJobChoices(testJobCatalog);
  const permitted = Boolean(
    b?.connected && b?.verificationStatus === 'verified' &&
    !testJobAlreadyReserved &&
    testJobCatalogBusinessId === selectedId &&
    choices.some(option => option.selectable && option.id === chosen) &&
    el('test-job-ack').checked
  );
  el('send-test-job').disabled = !permitted;
}
function renderTestJobChoices() {
  const b = selected();
  const picker = el('test-job-service');
  const prior = picker.value;
  const choices = testJobCatalogBusinessId === selectedId
    ? eligibleSqueegeeJobChoices(testJobCatalog) : [];
  picker.replaceChildren();
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = testJobCatalogBusinessId !== selectedId
    ? 'Load Squeegee job types first'
    : choices.length ? 'Select a job type…' : 'No Squeegee services returned';
  picker.append(blank);
  for (const item of choices) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.label;
    option.disabled = !item.selectable;
    picker.append(option);
  }
  picker.disabled = choices.length === 0;
  if (choices.some(x => x.selectable && x.id === prior)) picker.value = prior;
  const verified = Boolean(b?.connected && b?.verificationStatus === 'verified');
  el('load-test-job-options').disabled = !verified;
  el('test-job-service-hint').textContent = !verified
    ? 'Verify your Squeegee API key first.'
    : testJobCatalogBusinessId !== selectedId
      ? 'Load services from Squeegee. You will choose the job type from a dropdown, not type it.'
      : choices.length
        ? choices.length + ' Squeegee services loaded. Select any supported service directly; no website mapping is needed. Existing customer jobs are checked before this £0 test.'
        : 'No services returned by Squeegee. Check your service catalogue and API permissions.';
  updateTestJobButton();
}

function option(value, label) {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = label;
  return node;
}
function labelledField(title, control) {
  const label = document.createElement('label');
  label.textContent = title;
  label.append(control);
  return label;
}
function refreshGroupSuggestions() {
  for (const [field, listId] of [['group','booking-group-suggestions'],['subgroup','booking-subgroup-suggestions']]) {
    const list = el(listId);
    const seen = new Set();
    list.replaceChildren();
    for (const draft of serviceDrafts) {
      const group = cleanGroup(draft[field]);
      if (group && !seen.has(group.toLowerCase())) {
        seen.add(group.toLowerCase());
        list.append(option(group, group));
      }
    }
  }
}
const PRESENTATION_FIELDS = {
  groupControl:'form-group-control', subgroupControl:'form-subgroup-control',
  frequencyControl:'form-frequency-control', contactPlacement:'form-contact-placement',
  formFlow:'form-flow', singleChoiceMode:'form-single-choice', fontStyle:'form-font-style',
  surfaceStyle:'form-surface-style', cornerStyle:'form-corner-style', buttonStyle:'form-button-style'
};
function refreshSelectionOrder(preferred = el('form-selection-order').value) {
  const picker = el('form-selection-order');
  const nested = el('form-booking-layout').value === 'grouped_nested';
  const orders = availableSelectionOrders(nested);
  const labels = {
    group: cleanGroup(el('form-group-label').value) || DEFAULT_GROUP_LABEL,
    subgroup: cleanGroup(el('form-subgroup-label').value) || DEFAULT_SUBGROUP_LABEL,
    frequency: cleanGroup(el('form-frequency-label').value) || DEFAULT_FREQUENCY_LABEL
  };
  picker.replaceChildren(...orders.map(value=>option(value,value.split('-').map(key=>labels[key]).join(' → '))));
  picker.value = orders.includes(preferred) ? preferred : orders[0];
}
function refreshLayoutControls() {
  const layout = el('form-booking-layout').value;
  const nested = layout === 'grouped_nested';
  const grouped = layout === 'grouped' || nested;
  el('form-group-label-fields').hidden = !grouped;
  el('form-subgroup-label-fields').hidden = !nested;
  el('form-subgroup-control-field').hidden = !nested;
  refreshSelectionOrder();
  el('form-layout-hint').textContent = grouped
    ? nested
      ? 'Three dependent selections, in the order you choose below. Each shows only available options.'
      : 'Two dependent selections: colour / group and frequency, in your chosen order.'
    : layout === 'dropdown'
      ? 'One compact dropdown lists each customer-facing service, frequency and price.'
      : 'Each booking option appears as its own selectable card, with frequency and price.';
  renderServiceMappings();
}
function renderServiceMappings() {
  const layout = el('form-booking-layout').value;
  const nested = layout === 'grouped_nested';
  const grouped = layout === 'grouped' || nested;
  refreshGroupSuggestions();
  const container = el('squeegee-mapping-list');
  const current = selected();
  const verified = Boolean(current?.connected && current?.verificationStatus === 'verified');
  const loaded = verified && catalogBusinessId === selectedId;
  const catalog = loaded ? serviceCatalog : [];
  const loadButton = el('load-squeegee-services');
  loadButton.disabled = !verified || catalogueLoading;
  const picker = el('import-squeegee-service');
  const previous = picker.value;
  picker.replaceChildren(option('', catalog.length ? 'Choose a Squeegee service…' : 'Load Squeegee services first'));
  for (const item of catalog) {
    const suffix = item.defaultFrequency ? ' — ' + frequencyLabel(item.defaultFrequency.frequencyType, item.defaultFrequency.frequencyInterval) : '';
    picker.append(option(item.id, item.description + suffix));
  }
  if (catalog.some(item => item.id === previous)) picker.value = previous;
  picker.disabled = !catalog.length || serviceDrafts.length >= MAX_SERVICES || catalogueLoading;
  el('add-squeegee-service').disabled = picker.disabled || !picker.value;
  el('add-manual-service').disabled = serviceDrafts.length >= MAX_SERVICES;
  el('service-mapping-state').textContent = !verified
    ? 'Verify your Squeegee API key to import your service list.'
    : catalogueLoading ? 'Loading your Squeegee catalogue…'
    : !loaded ? 'Load your Squeegee catalogue, then add the services you want customers to book.'
    : catalog.length + ' services retrieved from Squeegee. ' + catalog.filter(item => item.defaultFrequency).length +
      ' supplied a usable frequency. Set any missing frequency yourself.';
  el('service-designer-count').textContent = serviceDrafts.length + ' booking option(s) · ' +
    serviceDrafts.filter(row => row.squeegeeServiceId).length + ' mapped to Squeegee';
  container.replaceChildren();
  if (!serviceDrafts.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'No booking options selected. Add a service from Squeegee to start.';
    container.append(empty);
  }
  serviceDrafts.forEach((draft, index) => {
    const card = document.createElement('div');
    card.className = 'service-editor-card';
    const top = document.createElement('div');
    top.className = 'service-editor-top';
    const title = document.createElement('strong');
    title.textContent = 'Booking option ' + (index + 1);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'link-button danger';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove booking option ' + (index + 1));
    remove.addEventListener('click', () => {
      serviceDrafts = serviceDrafts.filter(row => row !== draft);
      renderServiceMappings();
    });
    top.append(title, remove);
    const name = document.createElement('input');
    name.type = 'text'; name.required = true; name.maxLength = 70;
    name.value = draft.name;
    name.addEventListener('input', () => { draft.name = name.value; });
    const price = document.createElement('input');
    price.type = 'number'; price.inputMode = 'decimal'; price.required = true;
    price.min = '0'; price.max = '100000'; price.step = '0.01';
    price.placeholder = 'e.g. 5.00'; price.value = draft.price;
    price.addEventListener('input', () => { draft.price = price.value; });
    const frequency = document.createElement('select');
    frequency.required = true;
    frequency.append(option('', 'Choose frequency…'));
    for (const entry of FREQUENCY_TYPES) frequency.append(option(entry.value, entry.label));
    const interval = document.createElement('input');
    interval.type = 'number'; interval.inputMode = 'numeric';
    interval.min = '1'; interval.max = String(MAX_INTERVAL); interval.step = '1';
    interval.placeholder = 'e.g. 4';
    let configured = null;
    try { configured = readFrequency(draft); } catch {}
    // Keep partially entered draft values when another row is added/removed.
    frequency.value = configured?.frequencyType || (draft.cadence === 'custom' ? draft.frequencyType || '' : '');
    interval.value = configured?.frequencyInterval ?? (draft.cadence === 'custom' ? draft.frequencyInterval ?? '' : '');
    const intervalField = labelledField('Repeat every', interval);
    const frequencyHint = document.createElement('p');
    frequencyHint.className = 'hint';
    function updateFrequencyControls() {
      const recurring = ['days', 'weeks', 'months'].includes(frequency.value);
      intervalField.hidden = !recurring;
      interval.disabled = !recurring;
      interval.required = recurring;
      if (recurring) {
        intervalField.firstChild.textContent = 'Repeat every (' + frequency.value + ')';
      }
      try {
        frequencyHint.textContent = frequency.value ? frequencyLabel(frequency.value, recurring ? interval.value : null) : 'Choose a frequency.';
      } catch {
        frequencyHint.textContent = 'Enter a whole-number repeat interval.';
      }
    }
    function storeFrequency() {
      const type = frequency.value;
      if (type === 'adhoc' || !type) {
        draft.cadence = type === 'adhoc' ? 'one_off' : '';
        delete draft.frequencyType;
        delete draft.frequencyInterval;
      } else {
        draft.cadence = 'custom';
        draft.frequencyType = type;
        draft.frequencyInterval = interval.value;
      }
      updateFrequencyControls();
    }
    frequency.addEventListener('change', storeFrequency);
    interval.addEventListener('input', storeFrequency);
    updateFrequencyControls();
    const fields = document.createElement('div');
    fields.className = 'service-editor-fields';
    fields.append(labelledField('Price per clean (£)', price), labelledField('Frequency type', frequency), intervalField);
    const mapping = document.createElement('select');
    mapping.append(option('', 'Not mapped'));
    for (const entry of catalog) mapping.append(option(entry.id, entry.description));
    // A saved mapping must survive editing without loading the catalogue.
    // When the catalogue has loaded, surface missing IDs instead of silently remapping.
    if (draft.squeegeeServiceId && !catalog.some(entry => entry.id === draft.squeegeeServiceId)) {
      mapping.append(option(draft.squeegeeServiceId,
        loaded ? 'Saved mapping missing from current catalogue' : 'Saved Squeegee mapping'));
    }
    mapping.value = draft.squeegeeServiceId || '';
    mapping.disabled = !loaded || !catalog.length;
    const mappingHint = document.createElement('p');
    mappingHint.className = 'hint';
    function updateMappingHint() {
      const valid = Boolean(draft.squeegeeServiceId && (!loaded || catalog.some(entry => entry.id === draft.squeegeeServiceId)));
      mappingHint.textContent = valid
        ? 'Changing the Squeegee service fills the name below. You can edit that name.'
        : 'An option needs a valid Squeegee mapping before it can be used for automatic bookings.';
    }
    updateMappingHint();
    mapping.addEventListener('change', () => {
      try {
        const changed = changeServiceMapping(draft, catalog, mapping.value);
        Object.assign(draft, changed);
        name.value = draft.name;
        el('service-designer-count').textContent = serviceDrafts.length + ' booking option(s) · ' +
          serviceDrafts.filter(row => row.squeegeeServiceId).length + ' mapped to Squeegee';
        updateMappingHint();
      } catch (error) {
        mapping.value = draft.squeegeeServiceId || '';
        notice(error.message, true);
      }
    });
    card.append(top, labelledField('Squeegee service', mapping), mappingHint,
      labelledField('Customer-facing name', name));
    if (grouped) {
      const group = document.createElement('input');
      group.type = 'text';
      group.maxLength = MAX_GROUP_LENGTH;
      group.required = true;
      group.placeholder = 'e.g. Black';
      group.setAttribute('list', 'booking-group-suggestions');
      group.value = draft.group || '';
      group.addEventListener('input', () => { draft.group = group.value; });
      group.addEventListener('change', refreshGroupSuggestions);
      const label = cleanGroup(el('form-group-label').value) || DEFAULT_GROUP_LABEL;
      card.append(labelledField(label + ' (group)', group));
      if (nested) {
        const subgroup = document.createElement('input');
        subgroup.type = 'text';
        subgroup.maxLength = MAX_GROUP_LENGTH;
        subgroup.required = true;
        subgroup.placeholder = 'e.g. Household or Commercial 660L';
        subgroup.setAttribute('list', 'booking-subgroup-suggestions');
        subgroup.value = draft.subgroup || '';
        subgroup.addEventListener('input', () => { draft.subgroup = subgroup.value; });
        subgroup.addEventListener('change', refreshGroupSuggestions);
        const subLabel = cleanGroup(el('form-subgroup-label').value) || DEFAULT_SUBGROUP_LABEL;
        card.append(labelledField(subLabel + ' (subcategory)', subgroup));
      }
    }
    card.append(fields, frequencyHint);
    container.append(card);
  });
  updateDraftStatus();
}
function addServiceDraft(entry = null) {
  if (serviceDrafts.length >= MAX_SERVICES) throw new Error('Booking service limit reached');
  const draft = newServiceDraft('web-' + crypto.randomUUID(), entry);
  serviceDrafts.push(draft);
  renderServiceMappings();
  containerFocusNewService();
}
function containerFocusNewService() {
  const cards = el('squeegee-mapping-list').querySelectorAll('.service-editor-card');
  cards[cards.length - 1]?.querySelector('input')?.focus();
}
function selected() { return businesses.find(b => b.id === selectedId); }
function render(resetSettings = false) {
  if(resetSettings||existingTestDraft?.businessId!==selectedId)clearExistingTest();
  const picker = el('business-picker');
  picker.replaceChildren();
  businesses.forEach(b => {
    const option = document.createElement('option');
    option.value = b.id; option.textContent = b.name;
    picker.append(option);
  });
  picker.value = selectedId || '';
  el('business-editor').hidden = !selectedId;
  el('empty-business').hidden = !!selectedId;
  el('business-picker').disabled = !selectedId || savingSettings;
  const b = selected();
  emailPanel.selectBusiness(b?.id||null);
  if (!b) return;
  const s = b.settings;
  renderProductionPanel(b);
  renderScheduledPanel(b);
  el('subscription-status').textContent = 'Free access';
  el('subscription-detail').textContent = 'No BookingKit subscription required';
  const connectionLabels = {
    verified: 'API access verified',
    failed: 'Connection test failed',
    untested: 'Key securely stored'
  };
  el('connection-status').textContent = b.connected
    ? (connectionLabels[b.verificationStatus] || 'Key securely stored')
    : 'Not connected';
  el('disconnect-key').hidden = !b.connected;
  el('test-squeegee').hidden = !b.connected;
  el('squeegee-test-status').textContent = !b.connected
    ? 'Save a key to enable read-only verification.'
    : b.verificationStatus === 'verified' && b.verifiedAt
      ? 'Last tested: ' + new Date(b.verifiedAt).toLocaleString() + ' (read-only; live bookings disabled)'
      : b.verificationStatus === 'failed'
        ? 'Last API check failed. You can retry after checking Squeegee permissions.'
        : 'Your API key is stored. Test access before attempting a booking.';
  const matchReady = b.connected && b.verificationStatus === 'verified';
  el('match-preview-button').disabled = !matchReady;
  el('booking-dry-run-button').disabled = !matchReady;
  if (!matchReady) testJobCatalogBusinessId = null;
  renderTestJobChoices();
  if (matchReady) void loadSupervisedTestStatus().catch(() => {});

  el('match-availability').textContent = matchReady
    ? 'Read-only checks are available. Customer search is private to this business.'
    : 'Verify your Squeegee API key before checking customers.';
  el('search-squeegee-customers').disabled = !matchReady;
  const servicePicker = el('match-service');
  const priorService = servicePicker.value;
  servicePicker.replaceChildren();
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'Customer match only';
  servicePicker.append(none);
  for (const service of (s.services || [])) {
    if (!service.squeegeeServiceId) continue;
    const item = document.createElement('option');
    item.value = service.id;
    item.textContent = service.name + ' — check existing jobs';
    servicePicker.append(item);
  }
  if ([...servicePicker.options].some(option => option.value === priorService)) {
    servicePicker.value = priorService;
  }
  el('booking-dry-run-button').disabled = !matchReady || !servicePicker.value;
  const initialiseDraft = resetSettings || draftBusinessId !== selectedId || savedDraftFingerprint === null;
  if (initialiseDraft) {
  el('form-heading').value = s.heading || '';
  el('form-description').value = s.description || '';
  el('form-accent').value = s.accent || '#16b8a6';
  el('form-email-required').value = String(s.emailRequired !== false);
  el('form-phone-required').checked = s.phoneRequired === true;
  el('form-notes-enabled').checked = s.notesEnabled !== false;
  el('form-terms-enabled').checked = s.termsEnabled === true;
  el('form-terms-url').value = s.termsUrl || '';
  el('form-terms-text').value = s.termsText || '';
  el('form-terms-fields').hidden = !el('form-terms-enabled').checked;
  el('form-booking-layout').value = designerLayoutValue(s);
  el('form-group-label').value = s.groupLabel || DEFAULT_GROUP_LABEL;
  el('form-subgroup-label').value = s.subgroupLabel || DEFAULT_SUBGROUP_LABEL;
  el('form-frequency-label').value = s.frequencyLabelText || DEFAULT_FREQUENCY_LABEL;
  const presentation = presentationSettings(s);
  for (const [key,id] of Object.entries(PRESENTATION_FIELDS)) el(id).value = presentation[key];
  refreshSelectionOrder(presentation.selectionOrder);
  serviceDrafts = makeServiceDrafts(s.services);
  el('form-domains').value = (s.allowedOrigins || []).join('\n');
  initialiseScheduleFields(b);
  }
  if (catalogBusinessId !== selectedId) serviceCatalog = [];
  refreshLayoutControls();
  if (initialiseDraft) {
    draftBusinessId = selectedId;
    savedDraftFingerprint = draftFingerprint();
  }
  selectDashboardTab(activeTab);
  const snippet = '<script async src="' + window.location.origin + '/embed.js" data-widget-id="' + b.public_id + '"></script>';
  el('embed-code').textContent = snippet;
  const previewUrl = '/api/widget-frame?id=' + encodeURIComponent(b.public_id) + '&preview=1';
  if (resetSettings || el('preview-frame').getAttribute('src') !== previewUrl) el('preview-frame').src = previewUrl;
}
async function execute(payload, successText) {
  clearNotice();
  const oldIds=new Set(businesses.map(b=>b.id));
  const result = await admin('POST', payload);
  const requested=payload.action==='save_settings'?payload.settings?.schedule:null;
  if(requested?.mode==='backup'){
    const actual=result.businesses?.find(b=>b.id===payload.businessId)?.settings?.schedule;
    if(!backupSaveMatches(requested,actual))throw Error('Could not verify the newly approved backup rules were saved. Reload the dashboard and check the saved rules.');
    successText='Saved and verified: '+actual.rounds.length+' area rules · detector v'+actual.detectorVersion+' · '+(actual.cycleWeeks*7)+'-day fallback evidence window.';
  }
  businesses = result.businesses || [];
  selectedId = payload.action==='create_business'?(businesses.find(b=>!oldIds.has(b.id))?.id||businesses[0]?.id||null):businesses.some(b => b.id === selectedId) ? selectedId : businesses[0]?.id || null;
  if (payload.action === 'connect_squeegee' || payload.action === 'disconnect_squeegee') {
    serviceCatalog = [];
    catalogBusinessId = null;
    testJobCatalog = [];
    testJobCatalogBusinessId = null;
    testJobAlreadyReserved = false;
    customerSearchResults = [];
    customerSearchBusinessId = null;
  }
  render(['save_settings','connect_squeegee','disconnect_squeegee','create_business'].includes(payload.action));
  notice(successText);
}
el('auth-toggle').addEventListener('click', () => {
  creating = !creating;
  setAuthView('login');
  el('auth-password').autocomplete = creating ? 'new-password' : 'current-password';
});
el('forgot-password').addEventListener('click', () => {
  el('forgot-email').value = el('auth-email').value.trim();
  clearNotice();
  setAuthView('forgot');
});
el('forgot-back').addEventListener('click', () => {
  creating = false;
  clearNotice();
  setAuthView('login');
});
el('forgot-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = el('forgot-email').value.trim();
  const button = el('forgot-submit');
  if (!email) return;
  button.disabled = true;
  clearNotice();
  try {
    await authFetch(recoveryEndpoint(window.location.origin), { email });
    // Do not reveal whether an email address is registered.
    notice('If an account exists for that email, we have sent a password reset link. Check your inbox and spam folder.');
  } catch (error) {
    const msg = /rate|429|too many/i.test(error.message)
      ? 'Too many reset attempts. Please try again later.'
      : 'We could not send the reset email right now. Please try again later.';
    notice(msg, true);
  } finally {
    button.disabled = false;
  }
});
el('reset-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!recoveryMode || !account) {
    notice('This reset link is no longer valid. Request a new email.', true);
    setAuthView('forgot');
    return;
  }
  const password = el('reset-password').value;
  const confirmation = el('reset-confirm').value;
  const validationError = passwordValidationError(password, confirmation);
  if (validationError) {
    notice(validationError, true);
    return;
  }
  const button = el('reset-submit');
  button.disabled = true;
  clearNotice();
  try {
    const token = await accessToken();
    const url = client.supabaseUrl.replace(/\/$/, '') + '/auth/v1/user';
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        apikey: client.publishableKey,
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ password }),
      cache: 'no-store'
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(result.msg || result.error_description || result.message ||
        'Password update failed. Request a fresh reset link and try again.');
    }
    // The password has been updated by Supabase Auth. Do not keep a
    // password-recovery session active after this operation.
    try {
      await fetch(client.supabaseUrl.replace(/\/$/, '') + '/auth/v1/logout', {
        method: 'POST',
        headers: { apikey: client.publishableKey, Authorization: 'Bearer ' + token }
      });
    } catch { /* Local sign out remains mandatory even when network fails. */ }
    account = null;
    recoveryMode = false;
    creating = false;
    sessionStorage.removeItem('bookingkit_session');
    el('signout').hidden = true;
    el('reset-password').value = '';
    el('reset-confirm').value = '';
    setAuthView('login');
    show('auth-panel');
    notice('Password updated successfully. Sign in with your new password.');
  } catch (error) {
    notice(error.message || 'Password update failed. Please request another reset link.', true);
  } finally {
    button.disabled = false;
  }
});
el('auth-form').addEventListener('submit', async (event) => {
  event.preventDefault(); clearNotice();
  const email = el('auth-email').value.trim();
  const password = el('auth-password').value;
  const button = el('auth-submit'); button.disabled = true;
  try {
    const authEndpoint = creating
      ? 'signup?redirect_to=' + encodeURIComponent(window.location.origin + '/dashboard.html')
      : 'token?grant_type=password';
    const result = await authFetch(authEndpoint, { email, password });
    if (result.access_token) {
      saveSession(result);
      el('signout').hidden = false;
      show('workspace'); await refresh();
      notice('Signed in successfully');
    } else {
      notice('Account created. Check your email for a confirmation link, then sign in.');
    }
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});
el('signout').addEventListener('click', () => { if (!savingSettings && mayDiscardSettings()) logOut(); });
el('business-picker').addEventListener('change', () => {
  if (savingSettings || !mayDiscardSettings()) { el('business-picker').value = selectedId || ''; return; }
  selectedId = el('business-picker').value;
  onboardingPreview=null;onboardingControls=null;onboardingControlRequest++;
  el('squeegee-key').value='';
  activeTab = 'overview';
  clearNotice();
  serviceCatalog = [];
  catalogBusinessId = null;
  testJobCatalog = [];
  testJobCatalogBusinessId = null;
  testJobAlreadyReserved = false;
  customerSearchResults = [];
  customerSearchBusinessId = null;
  el('test-job-ack').checked = false;
  el('customer-search').value = '';
  el('customer-picker').replaceChildren();
  el('customer-picker').disabled = true;
  el('customer-search-info').textContent = 'Search Squeegee and select a customer to fill the details automatically.';
  el('customer-match-form').reset();
  el('customer-match-result').hidden = true;
  el('booking-dry-run-result').hidden = true;
  render();
});
el('add-business').addEventListener('click', () => {
  if (savingSettings || !mayDiscardSettings()) return;
  draftBusinessId = null;
  savedDraftFingerprint = null;
  activeTab = 'overview';
  clearNotice();
  el('business-editor').hidden = true; el('empty-business').hidden = false;
  el('new-business-name').focus();
});
el('create-business-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter; button.disabled = true;
  try {
    await execute({ action: 'create_business', name: el('new-business-name').value.trim() }, 'Business created');
    el('new-business-name').value = '';
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});
for (const tab of DASHBOARD_TABS) {
  const button = el('tab-' + tab);
  button.addEventListener('click', () => selectDashboardTab(tab,true));
  button.addEventListener('keydown', event => {
    const next = keyboardTab(tab,event.key);
    if (next) {
      event.preventDefault();
      selectDashboardTab(next,true,true);
    }
  });
}
for (const button of document.querySelectorAll('[data-open-tab]')) {
  button.addEventListener('click', () => selectDashboardTab(button.dataset.openTab,true,true));
}
el('form-terms-enabled').addEventListener('change',()=>{el('form-terms-fields').hidden=!el('form-terms-enabled').checked;});
el('settings-form').addEventListener('input', updateDraftStatus);
el('settings-form').addEventListener('change', updateDraftStatus);
window.addEventListener('beforeunload', event => {
  if (!hasUnsavedSettings()) return;
  event.preventDefault();
  event.returnValue = '';
});
el('settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (savingSettings || revealInvalidSettings()) return;
  const button = el('save-form-settings');
  let validationTab = 'services';
  savingSettings = true;
  button.disabled = true;
  el('business-picker').disabled = true;
  el('settings-form').inert = true;
  updateDraftStatus();
  try {
    const services = serviceSettingsFromDrafts(serviceDrafts);
    // A grouped layout requires each service to have the configured group fields.
    const layoutSettings = bookingLayoutSettings({
      ...layoutFromDesignerChoice(el('form-booking-layout').value),
      groupLabel: el('form-group-label').value,
      subgroupLabel: el('form-subgroup-label').value,
      frequencyLabelText: el('form-frequency-label').value,
      selectionOrder: el('form-selection-order').value,
      ...Object.fromEntries(Object.entries(PRESENTATION_FIELDS).map(([key,id])=>[key,el(id).value]))
    }, services);
    validationTab = 'scheduling';
    const schedule = readScheduleDraft();
    const settings = {
      ...layoutSettings,
      schedule,
      heading: el('form-heading').value, description: el('form-description').value,
      accent: el('form-accent').value,
      emailRequired: el('form-email-required').value === 'true',
      phoneRequired: el('form-phone-required').checked,
      notesEnabled: el('form-notes-enabled').checked,
      termsEnabled: el('form-terms-enabled').checked,
      termsUrl: el('form-terms-url').value,
      termsText: el('form-terms-text').value,
      services,
      allowedOrigins: el('form-domains').value.split('\n').map(x => x.trim()).filter(Boolean)
    };
    validationTab = null;
    await execute({ action: 'save_settings', businessId: selectedId, settings }, 'Form settings saved');
  } catch (error) {
    if (validationTab) selectDashboardTab(validationTab,true);
    notice(error.message, true);
  } finally {
    savingSettings = false;
    button.disabled = false;
    el('business-picker').disabled = !selectedId;
    el('settings-form').inert = false;
    updateDraftStatus();
  }
});
el('form-booking-layout').addEventListener('change', refreshLayoutControls);
el('form-group-label').addEventListener('change', refreshLayoutControls);
el('form-subgroup-label').addEventListener('change', refreshLayoutControls);
el('form-frequency-label').addEventListener('change', () => refreshSelectionOrder());
el('import-squeegee-service').addEventListener('change', () => {
  el('add-squeegee-service').disabled = !el('import-squeegee-service').value ||
    catalogBusinessId !== selectedId || catalogueLoading || serviceDrafts.length >= MAX_SERVICES;
});
el('add-squeegee-service').addEventListener('click', () => {
  try {
    const current = selected();
    const id = el('import-squeegee-service').value;
    const item = serviceCatalog.find(entry => entry.id === id);
    if (!account || !current?.connected || current.verificationStatus !== 'verified' ||
        catalogueLoading || catalogBusinessId !== selectedId || !item) {
      throw new Error('Load the current Squeegee services first');
    }
    addServiceDraft(item);
    el('import-squeegee-service').value = '';
    el('add-squeegee-service').disabled = true;
    notice(item.defaultFrequency
      ? 'Service and its supplied frequency added. Check the frequency, set the price and save form settings.'
      : 'Service added. No usable frequency was supplied by Squeegee; enter its price and frequency, then save.');
  } catch (error) { notice(error.message, true); }
});
el('add-manual-service').addEventListener('click', () => {
  try { addServiceDraft(); } catch (error) { notice(error.message, true); }
});
el('load-squeegee-services').addEventListener('click', async () => {
  const button = el('load-squeegee-services');
  const requestBusinessId = selectedId;
  if (!requestBusinessId || !account || catalogueLoading) return;
  catalogueLoading = true;
  serviceCatalog = [];
  catalogBusinessId = null;
  button.textContent = 'Loading services…';
  renderServiceMappings();
  clearNotice();
  try {
    const result = await admin('POST', {
      action: 'list_squeegee_services',
      businessId: requestBusinessId
    });
    if (selectedId !== requestBusinessId || !account || !selected()?.connected || selected()?.verificationStatus !== 'verified') return;
    serviceCatalog = result.services || [];
    catalogBusinessId = requestBusinessId;
    renderServiceMappings();
    notice('Loaded ' + serviceCatalog.length + ' Squeegee services. Choose which ones to add to your booking form.');
  } catch (error) {
    if (account && selectedId === requestBusinessId) notice(error.message, true);
  } finally {
    catalogueLoading = false;
    button.textContent = 'Load Squeegee services (read only)';
    if (account && selected()) renderServiceMappings();
  }
});
el('key-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = event.submitter;
  if(savingSettings||hasUnsavedSettings()&&!confirm('Changing the Squeegee key resets service and round mappings. Discard unsaved form edits?'))return;
  button.disabled = true;
  try {
    await execute({ action: 'connect_squeegee', businessId: selectedId, apiKey: el('squeegee-key').value }, 'API key encrypted and stored (not yet verified)');
    el('squeegee-key').value = '';
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});
el('test-squeegee').addEventListener('click', async () => {
  const button = el('test-squeegee');
  button.disabled = true;
  button.textContent = 'Checking Squeegee…';
  clearNotice();
  try {
    const result = await admin('POST', { action: 'test_squeegee', businessId: selectedId });
    await refresh();
    notice('Squeegee API access verified. Found ' + result.serviceCount + ' available services. No customer or job records were changed.');
  } catch (error) {
    try { await refresh(); } catch { /* original error stays visible */ }
    notice(error.message, true);
  } finally {
    button.disabled = false;
    button.textContent = 'Test Squeegee connection (read only)';
  }
});
el('disconnect-key').addEventListener('click', async () => {
  if(savingSettings||!confirm('Disconnect the Squeegee API key? Saved service and round mappings will be cleared, along with unsaved form edits.'))return;
  try { await execute({ action: 'disconnect_squeegee', businessId: selectedId }, 'Squeegee key disconnected'); }
  catch (error) { notice(error.message, true); }
});

const matchDescriptions = {
  matched: 'Existing active customer identified by property and name, email or phone. No changes were made.',
  reactivation_required: 'An existing customer appears inactive. Reactivation must be reviewed manually.',
  not_found: 'No matching customer was found in the complete scan. A new customer may be needed, but no record was created.',
  needs_review: 'A safe automatic match could not be established. Review the customer manually before creating a booking.'
};
const matchReasons = {
  multiple_customers_at_property: 'More than one account uses this property.',
  same_property_different_name: 'The property exists, but none of the supplied name, email or phone confirms the account.',
  identity_conflict: 'Contact details may be associated with another record.',
  possible_existing_identity: 'The email or phone may belong to an existing customer.',
  incomplete_customer_record: 'A potential match has incomplete details.',
  unrecognised_customer_status: 'The existing customer status needs checking.',
  legacy_addresses_need_review: 'Some Squeegee records have incomplete addresses, so the scan cannot rule out duplicates.',
  scan_page_limit: 'Customer pagination was incomplete.',
  scan_time_limit: 'Customer pagination exceeded the time limit.',
  squeegee_temporarily_unavailable: 'Squeegee could not be reached throughout the scan.',
  squeegee_page_timeout: 'A Squeegee customer page exceeded its read timeout.',
  squeegee_rate_limited: 'Squeegee is rate limiting the scan.',
  squeegee_unavailable: 'Squeegee reported an upstream error.',
  unexpected_response: 'Squeegee returned an unexpected response.',
  unexpected_page_shape: 'Squeegee returned an unexpected customer page.',
  missing_pagination_token: 'Squeegee omitted the pagination identifier.',
  pagination_token_changed: 'The pagination identifier changed unexpectedly.',
  unexpected_empty_page: 'Squeegee returned an empty page while reporting more customers.',
  too_many_candidates: 'Too many possible matches to classify safely.',
  malformed_customer_records: 'One or more Squeegee customer records were unreadable.',
  invalid_property: 'The house number and postcode could not be matched reliably.',
  property_and_name: 'Exactly one active customer matched the property and name.',
  property_and_email: 'Exactly one active customer matched the property and email address.',
  property_and_phone: 'Exactly one active customer matched the property and phone number.',
  inactive_existing_customer: 'An existing matching account is inactive.',
  complete_scan_no_match: 'The complete customer scan found no matching account.',
  unknown_reason: 'The exact reason is unavailable; keep the booking on hold.'
};
el('match-service').addEventListener('change', () => {
  const b = selected();
  el('booking-dry-run-button').disabled =
    !(b?.connected && b?.verificationStatus === 'verified' && el('match-service').value);
  el('booking-dry-run-result').hidden = true;
});

const dryRunJobReasons = {
  same_squeegee_service_exists: 'The selected service already exists on this customer.',
  mapped_service_not_in_existing_jobs: 'No exact mapped-service duplicate was found.',
  invalid_customer_or_service_id: 'The customer or service reference was invalid.',
  customer_lookup_unavailable: 'The individual Squeegee customer record could not be loaded.',
  missing_view_customer_permission: 'The API key needs permission to view individual customers.',
  customer_lookup_invalid_response: 'Squeegee returned an unexpected customer-detail response.',
  customer_id_mismatch: 'Squeegee returned a different customer record.',
  customer_address_changed: 'The individual customer address no longer matches the lookup.',
  customer_status_changed: 'The customer is not currently active.',
  customer_identity_changed: 'The individual customer no longer matches the submitted identity details.',
  jobs_not_included: 'Squeegee did not include a readable job list.',
  job_list_too_large: 'Too many jobs to inspect safely.',
  unreadable_job_services: 'The existing job services are incomplete or unreadable.',
  ambiguous_job_service_id: 'An existing job has conflicting service references.',
  ambiguous_matched_customer: 'The matched customer reference was ambiguous.',
  unknown_reason: 'Existing jobs could not be verified.'
};
const incompleteScanReasons = new Set([
  'scan_time_limit', 'scan_page_limit', 'squeegee_temporarily_unavailable',
  'squeegee_rate_limited', 'squeegee_unavailable', 'unexpected_response',
  'unexpected_page_shape', 'missing_pagination_token',
  'pagination_token_changed', 'unexpected_empty_page', 'too_many_candidates'
]);

const dryRunWarnings = {
  customer_match_not_confirmed: 'Customer identity has not been safely confirmed.',
  existing_service_duplicate: 'The selected Squeegee service already exists on this customer.',
  existing_jobs_unverified: 'Existing customer jobs could not be verified.',
  other_service_variants_not_checked: 'Other service types or recurring plans may still overlap.',
  date_and_round_not_independently_verified: 'Date and cleaning round must be independently verified.',
  no_atomic_booking_reservation: 'Duplicate-proof booking reservation is not enabled yet.',
  squeegee_booking_writes_disabled: 'Automatic Squeegee writes remain disabled.'
};


async function loadSupervisedTestStatus() {
  const b = selected();
  if (!b?.id || !account) return;
  const token = await accessToken();
  const r = await fetch('/api/supervised-test-job?businessId=' + encodeURIComponent(b.id), {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store'
  });
  if (!r.ok) return;
  const data = await r.json();
  if (selectedId !== b.id) return;
  const statusBox = el('test-job-result');
  testJobAlreadyReserved = Boolean(data.test);
  if (data.test) {
    statusBox.hidden = false;
    statusBox.classList.toggle('error', data.test.status !== 'verified');
    statusBox.textContent = data.test.status === 'verified'
      ? 'The £0 unscheduled test job was verified in Squeegee. Do not schedule or invoice it. No further test can be sent for this business.'
      : 'A previous test is ' + data.test.status + '. Inspect Squeegee before taking further action. No automatic retry is allowed.';
  } else {
    statusBox.hidden = true;
  }
  renderTestJobChoices();
}

el('load-test-job-options').addEventListener('click', async () => {
  const button = el('load-test-job-options');
  const businessId = selectedId;
  if (!businessId) return;
  button.disabled = true;
  button.textContent = 'Loading Squeegee services…';
  testJobCatalog = [];
  testJobCatalogBusinessId = null;
  el('test-job-service').disabled = true;
  updateTestJobButton();
  try {
    const result = await admin('POST', {
      action: 'list_squeegee_services', businessId
    });
    if (selectedId !== businessId) return;
    testJobCatalog = result.services || [];
    testJobCatalogBusinessId = businessId;
    renderTestJobChoices();
    const choices = eligibleSqueegeeJobChoices(testJobCatalog);
    notice(choices.length
      ? 'Loaded ' + choices.length + ' job type(s) directly from Squeegee. Select one in the dropdown below.'
      : 'Squeegee returned no usable service entries. Check its service catalogue.');
  } catch (error) {
    notice(error.message, true);
  } finally {
    button.textContent = 'Load job types from Squeegee (read only)';
    renderTestJobChoices();
  }
});
el('test-job-service').addEventListener('change', updateTestJobButton);
el('test-job-ack').addEventListener('change', updateTestJobButton);

el('send-test-job').addEventListener('click', async () => {
  const button = el('send-test-job');
  if (button.disabled || !selectedId) return;
  const box = el('test-job-result');
  box.hidden = false;
  box.classList.remove('error');
  const choice = el('test-job-service').value;
  const choices = eligibleSqueegeeJobChoices(testJobCatalog);
  if (!el('test-job-ack').checked || !choice ||
      testJobCatalogBusinessId !== selectedId ||
      !choices.some(entry => entry.selectable && entry.id === choice)) {
    box.classList.add('error');
    box.textContent = 'Select a supported job type from the Squeegee list and tick the acknowledgement. You do not need to type a job name.';
    return;
  }
  const selectedJob = choices.find(entry => entry.id === choice);
  // Browser confirmation is UX only. The server independently checks user
  // ownership, the live service catalogue, zero price and a one-time claim.
  if (!confirm('Create ONE REAL £0 UNSCHEDULED test job for: ' + selectedJob.label +
      '\nThis could trigger Squeegee notifications. Continue?')) return;
  const businessId = selectedId;
  button.disabled = true;
  button.textContent = 'Sending one test…';
  box.textContent = 'Checking customer, jobs and a one-time reservation. A single job may be sent; never retry if the outcome is uncertain.';
  try {
    const token = await accessToken();
    const booking = {
      customerName: el('match-name').value.trim(),
      addressLine: el('match-address').value.trim(),
      postcode: el('match-postcode').value.trim(),
      email: el('match-email').value.trim(),
      phone: el('match-phone').value.trim()
    };
    const result = await fetch('/api/supervised-test-job', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        businessId, booking, squeegeeServiceId: choice,
        confirmation: 'CREATE UNSCHEDULED TEST JOB', acknowledged: true
      })
    });
    const data = await result.json().catch(() => ({}));
    if (result.status === 401) {
      logOut();
      throw new Error('Your session expired. Sign in to inspect the test status.');
    }
    if (!result.ok && result.status !== 202) throw new Error(data.error || 'Test was blocked. No job was confirmed.');
    box.classList.toggle('error', data.status !== 'verified');
    box.textContent = data.message || 'Test status: ' + (data.status || 'unknown');
    if (data.jobId && data.status === 'verified') {
      box.textContent += ' Squeegee test job ID: ' + data.jobId;
    }
  } catch (error) {
    box.classList.add('error');
    box.textContent = (error.message || 'Unknown response') +
      ' If a test may have been sent, check Squeegee before trying anything else.';
  } finally {
    button.textContent = 'Create selected £0 test job';
    button.disabled = true;
    // Explicitly query the permanent claim after any response. Never
    // automatically resubmit this POST.
    try { await loadSupervisedTestStatus(); } catch {}
  }
});

el('booking-dry-run-button').addEventListener('click', async () => {
  const button = el('booking-dry-run-button');
  const businessId = selectedId;
  const serviceId = el('match-service').value;
  const scheduledDate = el('dry-run-date').value;
  const resultBox = el('booking-dry-run-result');
  resultBox.hidden = false;
  resultBox.classList.remove('error');
  if (!serviceId || !scheduledDate) {
    resultBox.textContent = 'Choose a mapped service and a proposed first cleaning date to run a preview.';
    resultBox.classList.add('error');
    return;
  }
  button.disabled = true;
  button.textContent = 'Running read-only checks…';
  resultBox.textContent = 'Running a private dry run. This will not create or modify any Squeegee records.';
  try {
    const token = await accessToken();
    const booking = {
      customerName: el('match-name').value.trim(),
      addressLine: el('match-address').value.trim(),
      postcode: el('match-postcode').value.trim(),
      email: el('match-email').value.trim(),
      phone: el('match-phone').value.trim(),
      serviceId
    };
    const r = await fetch('/api/booking-dry-run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ businessId, booking, scheduledDate }),
      cache: 'no-store'
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) {
      logOut();
      throw new Error('Your login expired. Please sign in again.');
    }
    if (!r.ok || data.simulationOnly !== true || data.approvedToWrite !== false) {
      throw new Error(data.error || 'Dry run could not be completed safely.');
    }
    if (selectedId !== businessId) return;
    const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' })
      .format(data.service.pricePence / 100);
    const frequency = frequencyLabel(data.service.frequencyType, data.service.frequencyInterval);
    const warnings = (data.warnings || [])
      .map(code => dryRunWarnings[code] || 'An additional check is required.');
    const matchLabels = {
      matched: 'Matched',
      needs_review: 'Needs review',
      reactivation_required: 'Reactivation required',
      not_found: 'Not found'
    };
    const jobLabels = {
      duplicate: 'Duplicate found',
      no_exact_duplicate: 'No exact service-ID duplicate',
      unknown: 'Needs manual review',
      not_checked: 'Not checked'
    };
    const matchReason = matchReasons[data.match.reason] ||
      'This result could not be classified; no changes were made.';
    const jobReason = dryRunJobReasons[data.match.jobReason];
    const incomplete = incompleteScanReasons.has(data.match.reason);
    resultBox.classList.toggle('error', data.status !== 'review_required');
    resultBox.textContent = [
      'DRY RUN ONLY — NO BOOKING CREATED',
      'Website service: ' + data.service.name,
      'Saved website price: ' + money,
      'Frequency: ' + frequency,
      'Proposed initial date (not independently verified): ' + data.service.firstAppointmentDate,
      '',
      'Customer result: ' + (matchLabels[data.match.status] || 'Unknown'),
      'Reason: ' + matchReason,
      'Diagnostic code: ' + (data.match.reason || 'not_provided'),
      (incomplete ? 'Scan interrupted after ' : 'Pages checked: ') + data.match.pagesScanned,
      'Job check: ' + (jobLabels[data.match.jobCheck] || 'Not checked') +
        (data.match.jobReason && data.match.jobReason !== 'not_checked'
          ? ' — ' + (jobReason || 'Manual review required.') : ''),
      '',
      data.status === 'review_required'
        ? 'Result: customer and exact service checked; manual approval and safety checks are still required.'
        : 'Result: held — resolve the reason above before a supervised booking test.',
      ...warnings.map(w => '• ' + w)
    ].join('\n');
  } catch (error) {
    resultBox.classList.add('error');
    resultBox.textContent = error.message || 'The dry run was unavailable.';
  } finally {
    button.textContent = 'Run booking dry run';
    const b = selected();
    button.disabled = !(b?.connected && b?.verificationStatus === 'verified' && el('match-service').value);
  }
});

el('search-squeegee-customers').addEventListener('click', async () => {
  const button = el('search-squeegee-customers');
  const businessId = selectedId;
  const query = el('customer-search').value.trim();
  const picker = el('customer-picker');
  if (!businessId || query.length < 3) {
    notice('Enter at least three characters of a customer name, postcode or address.', true);
    return;
  }
  button.disabled = true;
  button.textContent = 'Searching Squeegee…';
  picker.disabled = true;
  customerSearchResults = [];
  customerSearchBusinessId = null;
  el('customer-search-info').textContent = 'Reading the connected Squeegee customer list…';
  try {
    const token = await accessToken();
    const r = await fetch('/api/squeegee-customer-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ businessId, query }), cache: 'no-store'
    });
    const result = await r.json().catch(() => ({}));
    if (r.status === 401) {
      logOut();
      throw new Error('Your session expired. Please sign in again.');
    }
    if (!r.ok) throw new Error(result.error || 'The customer search is unavailable.');
    if (selectedId !== businessId) return;
    customerSearchResults = Array.isArray(result.results) ? result.results : [];
    customerSearchBusinessId = businessId;
    picker.replaceChildren();
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = customerSearchResults.length ? 'Choose a Squeegee customer…' : 'No matching active customers';
    picker.append(blank);
    for (const customer of customerSearchResults) {
      const option = document.createElement('option');
      option.value = customer.id;
      option.textContent = customer.name + ' — ' + customer.address;
      picker.append(option);
    }
    picker.disabled = customerSearchResults.length === 0;
    el('customer-search-info').textContent = customerSearchResults.length
      ? customerSearchResults.length + ' matching active customers. Select the correct one from the list.' +
        (result.moreMatches ? ' More matches exist; narrow your search.' : '')
      : 'No matching active customers with complete contact and address details. Try a different search.';
  } catch (error) {
    el('customer-search-info').textContent = 'Customer search unavailable. Existing details have not been changed.';
    notice(error.message, true);
  } finally {
    button.textContent = 'Find customers in Squeegee';
    button.disabled = !(selected()?.connected && selected()?.verificationStatus === 'verified');
  }
});
el('customer-picker').addEventListener('change', () => {
  if (customerSearchBusinessId !== selectedId) return;
  const customer = customerSearchResults.find(x => x.id === el('customer-picker').value);
  if (!customer) return;
  el('match-name').value = customer.name || '';
  el('match-address').value = customer.address || '';
  const p = customer.postcode || '';
  el('match-postcode').value = p.length > 3 ? p.slice(0,-3) + ' ' + p.slice(-3) : p;
  el('match-email').value = customer.email || '';
  el('match-phone').value = customer.phone || '';
  el('customer-match-result').hidden = true;
  el('booking-dry-run-result').hidden = true;
  el('customer-search-info').textContent = 'Selected from Squeegee. Customer details filled automatically. No records changed.';
  notice('Selected an existing Squeegee customer. Now choose the service or job type from the dropdown.');
});

el('customer-match-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = el('match-preview-button');
  if (button.disabled || !selectedId) return;
  const requestBusinessId = selectedId;
  const resultBox = el('customer-match-result');
  resultBox.hidden = false;
  resultBox.classList.remove('error');
  resultBox.textContent = 'Checking Squeegee customers. No records will be changed.';
  button.disabled = true;
  button.textContent = 'Checking customers…';
  try {
    const lookup = {
      customerName: el('match-name').value.trim(),
      addressLine: el('match-address').value.trim(),
      postcode: el('match-postcode').value.trim(),
      email: el('match-email').value.trim(),
      phone: el('match-phone').value.trim()
    };
    if (!lookup.email && !lookup.phone) throw new Error('Enter either email or phone.');
    const token = await accessToken();
    const r = await fetch('/api/customer-match-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        businessId: requestBusinessId,
        lookup,
        serviceId: el('match-service').value || undefined
      }),
      cache: 'no-store'
    });
    const result = await r.json().catch(() => ({}));
    if (r.status === 401) {
      logOut();
      throw new Error('Your session expired. Please sign in again.');
    }
    if (!r.ok) throw new Error(result.error || 'Customer matching is temporarily unavailable.');
    if (selectedId !== requestBusinessId) return;
    const description = matchDescriptions[result.status] || matchDescriptions.needs_review;
    const reason = matchReasons[result.reason] || '';
    const scanned = Number.isInteger(result.pagesScanned)
      ? ' Pages checked: ' + result.pagesScanned + '.' : '';
    const check = result.jobCheck;
    let jobMessage = '';
    if (check?.status === 'duplicate') {
      jobMessage = ' Job check: this exact service is already on the existing customer. Do not add a duplicate.';
    } else if (check?.status === 'no_exact_duplicate') {
      const count = Number.isInteger(check.jobsInspected) ? check.jobsInspected : 0;
      jobMessage = ' Job check: no exact service-ID duplicate found among ' + count +
        ' existing jobs. Other services or plans could still overlap; this is NOT approval to create a job.';
    } else if (check?.status === 'unknown') {
      jobMessage = ' Job check: existing jobs could not be verified. Hold for manual review.';
    } else if (el('match-service').value && result.status !== 'matched') {
      jobMessage = ' Job check skipped: customer matching must be unambiguous first.';
    }
    resultBox.classList.toggle('error', result.status === 'needs_review' ||
      check?.status === 'duplicate' || check?.status === 'unknown');
    resultBox.textContent = description + (reason ? ' ' + reason : '') + scanned + jobMessage;
  } catch (error) {
    resultBox.classList.add('error');
    resultBox.textContent = error.message;
  } finally {
    button.textContent = 'Check customer and jobs (read only)';
    button.disabled = !(selected()?.connected && selected()?.verificationStatus === 'verified');
    // The customer name, contact and address are not stored server-side.
  }
});

el('copy-embed').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(el('embed-code').textContent); notice('Embed code copied'); }
  catch { notice('Copy the embed code from the box above.'); }
});
async function initialize() {
  try {
    const r = await fetch('/api/client-config');
    if (!r.ok) throw new Error('Not configured');
    client = await r.json();
    if (!client.configured) { el('setup-badge').textContent = 'Setup needed'; show('setup-panel'); return; }
    el('setup-badge').textContent = 'Platform connected';
    const callback = processEmailConfirmation();
    if (callback === 'recovery' || callback === 'error') {
      el('signout').hidden = true;
      show('auth-panel');
      return;
    }
    if (callback === 'none') account = readSession();
    if (account) {
      el('signout').hidden = false;
      show('workspace');
      try { await refresh(); }
      catch (error) { logOut(); notice(error.message, true); }
    } else {
      setAuthView('login');
      show('auth-panel');
    }
  } catch {
    el('setup-badge').textContent = 'Setup needed'; show('setup-panel');
  }
}
initialize();

 
// Live controls are in the Overview; advanced diagnostics remain in Testing.
let productionPanelBusiness=null;
let productionPanelSettings=null;
async function productionRequest(action,body={},businessId=selectedId){
  const token=await accessToken();
  const r=await fetch('/api/production-booking',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({businessId,action,...body}),cache:'no-store'});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(data.error||'Production booking check unavailable.');
  return data;
}
function productionOutput(id,message,error=false){
  const box=el(id);box.hidden=false;box.classList.toggle('error',error);box.textContent=message;box.style.whiteSpace='pre-wrap';
}
function addProductionLine(){
  const lines=el('production-lines');if(lines.children.length>=20)return;
  const row=document.createElement('div');row.className='field-stack';
  const label=document.createElement('label');label.textContent='Service';
  const select=document.createElement('select');select.className='production-service';
  const none=document.createElement('option');none.value='';none.textContent='Choose mapped service';select.append(none);
  for(const s of selected()?.settings?.services||[]){
    if(!s.squeegeeServiceId)continue;const o=document.createElement('option');o.value=s.id;o.textContent=s.name+' — £'+(s.pricePence/100).toFixed(2);select.append(o);
  }
  label.append(select);
  const qlabel=document.createElement('label');qlabel.textContent='Quantity';const qty=document.createElement('input');qty.type='number';qty.min='1';qty.max='100';qty.value='1';qty.className='production-quantity';qlabel.append(qty);
  const dlabel=document.createElement('label');dlabel.textContent='Next emptying date';const date=document.createElement('input');date.type='date';date.className='production-date';dlabel.append(date);
  const remove=document.createElement('button');remove.type='button';remove.className='button button-outline';remove.textContent='Remove bin line';remove.addEventListener('click',()=>{if(lines.children.length>1)row.remove();});
  row.append(label,qlabel,dlabel,remove);lines.append(row);
}
async function refreshProductionStatus(businessId){
  const request=++onboardingControlRequest,key=setupKey(selected());
  onboardingControls=null;el('production-status').textContent='Checking booking availability…';el('production-enabled').disabled=true;renderOnboarding();
  let data;
  try{data=await productionRequest('status',{},businessId);}
  catch(e){if(request!==onboardingControlRequest)return;throw e;}
  if(!account||selectedId!==businessId||request!==onboardingControlRequest||key!==setupKey(selected()))return;
  const c=data.controls;onboardingControls={key,controls:c};el('production-enabled').checked=c.available;
  el('production-status').textContent=[
    c.available?'Automatic booking active':'Public bookings disabled',
    c.verified?'API verified':'API verification required',c.mapped?'Services mapped':'Complete service mappings',
    'Free access',c.scheduleConfigured?'Cleaning rota configured':'Set up your cleaning rota',c.contractReady?(c.schedulingReady?'Supported booking frequencies':'Review booking frequencies'):'Platform scheduling tests pending',
    c.approved?'Configuration approved':'Enable bookings once ready'
  ].join(' · ');
  renderOnboarding();
}
function renderProductionPanel(b){
  const fingerprint=JSON.stringify(b.settings?.services||[]);
  if(productionPanelBusiness!==b.id||productionPanelSettings!==fingerprint){
    productionPanelBusiness=b.id;productionPanelSettings=fingerprint;el('production-lines').replaceChildren();addProductionLine();
    el('production-result').hidden=true;el('production-history-result').hidden=true;el('production-enabled').checked=false;el('production-enabled').disabled=true;
  }
  el('production-preview').disabled=!b.connected||b.verificationStatus!=='verified';
  void refreshProductionStatus(b.id).catch(()=>{if(selectedId===b.id&&onboardingControls===null){el('production-enabled').disabled=true;el('production-status').textContent='Cannot confirm production status; automatic booking remains locked.';renderOnboarding();}});
}
el('production-add').addEventListener('click',addProductionLine);
el('production-enabled').addEventListener('change',async()=>{
  const businessId=selectedId,enabled=el('production-enabled').checked;
  if(enabled&&(hasUnsavedSettings()||onboardingControls?.key!==setupKey(selected())||!onboardingControls?.controls?.canActivate)){el('production-enabled').checked=false;notice('Save your settings and check booking availability first.',true);return;}
  el('production-enabled').disabled=true;
  try{await productionRequest('set_enabled',{enabled},businessId);if(selectedId===businessId)await refreshProductionStatus(businessId);}
  catch(e){if(selectedId===businessId){notice(e.message,true);await refreshProductionStatus(businessId).catch(()=>{el('production-enabled').checked=false;el('production-enabled').disabled=true;});}}
});
el('production-disable').addEventListener('click',async()=>{
  const businessId=selectedId;try{await productionRequest('set_enabled',{enabled:false},businessId);if(selectedId===businessId)await refreshProductionStatus(businessId);}
  catch(e){if(selectedId===businessId)notice(e.message,true);}
});
el('production-preview').addEventListener('click',async()=>{
  const businessId=selectedId,button=el('production-preview');button.disabled=true;
  productionOutput('production-result','Running read-only multi-bin checks…');
  try{
    const booking={customerName:el('match-name').value,addressLine:el('match-address').value,postcode:el('match-postcode').value,email:el('match-email').value,phone:el('match-phone').value,items:[...el('production-lines').children].map(r=>({serviceId:r.querySelector('.production-service').value,quantity:Number(r.querySelector('.production-quantity').value),nextEmptyDate:r.querySelector('.production-date').value}))};
    const result=await productionRequest('preview',{booking},businessId);if(selectedId!==businessId)return;
    const lines=result.jobs.map(j=>'Bin '+j.ordinal+': '+j.name+' — £'+(j.pricePence/100).toFixed(2)+' — '+j.frequencyType+(j.frequencyInterval?' / '+j.frequencyInterval:'')+' — emptying '+j.nextEmptyDate+' — '+(j.firstCleaningDate?'first clean '+j.firstCleaningDate:j.proposedCleaningDate?'proposed clean '+j.proposedCleaningDate+' / round '+j.proposedRound+(j.scheduleReason!=='proposed_schedule_only'?' — '+(SCHEDULE_REASONS[j.scheduleReason]||'Review required'):''):SCHEDULE_REASONS[j.scheduleReason]||'first clean not verified'));
    productionOutput('production-result',['READ ONLY — no customer or job created','Customer: '+result.match,(result.matchReason?'Reason: '+customerMatchReasonLabel(result.matchReason):''),(Number.isInteger(result.pagesScanned)?'Customer pages checked: '+result.pagesScanned:''),(result.existingOverlap===true?'Existing same-service job requires review':''),...lines,'Total: £'+((result.totalPricePence||0)/100).toFixed(2),'Booking not approved for production.'].filter(Boolean).join('\n'));
  }catch(e){if(selectedId===businessId)productionOutput('production-result',e.message,true);}
  finally{if(selectedId===businessId)button.disabled=false;}
});
el('production-history').addEventListener('click',async()=>{
  const businessId=selectedId;try{
    const r=await productionRequest('history',{},businessId);if(selectedId!==businessId)return;
    const lines=r.bookings.flatMap(b=>[b.reference+' — '+b.state+(b.reason?' / '+b.reason:''),...b.jobs.map(j=>'  Bin '+j.ordinal+' — '+j.plan.name+' — '+(j.state==='verified'&&j.plan.scheduleBasis==='tested_squeegee_api_contract'?'Job created; schedule requested':j.state)+(j.external_job_id?' / '+j.external_job_id:'')+(j.failure_code?' / '+j.failure_code:''))]);
    productionOutput('production-history-result',lines.length?lines.join('\n'):'No production bookings recorded.');
  }catch(e){if(selectedId===businessId)productionOutput('production-history-result',e.message,true);}
});

 
// A scheduled test is deliberately separate from production and the original
// single unscheduled test. Only an authenticated owner can authorise each POST.
let scheduledBusiness=null,scheduledRun=null,scheduledLoaded=false,scheduledBusy=false,scheduledCatalogueLoaded=false;
const scheduledFields=['scheduled-prepare','scheduled-create-job','scheduled-observe','scheduled-cleanup'];
async function scheduledRequest(action,fields={},businessId=selectedId){
 const token=await accessToken();
 const r=await fetch('/api/scheduled-booking-test',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({businessId,action,...fields}),cache:'no-store'});
 const data=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(data.error||'Scheduled test unavailable.');
 return data;
}
function scheduledOptions(id,entries,label){
 const select=el(id);select.replaceChildren();
 const blank=document.createElement('option');blank.value='';blank.textContent=label;select.append(blank);
 for(const entry of entries){const o=document.createElement('option');o.value=entry.id;o.textContent=entry.description;select.append(o);}
}
function canObserveScheduled(run){
 if(!run||run.cleanup_confirmed_at)return false;
 const review=run.state==='review'&&['manual_schedule_or_duration_mismatch','manual_schedule_mismatch'].includes(run.failure_code);
 if(run.state!=='job_visible'&&!review)return false;
 return run.jobs.filter(j=>j.status===(review?'mismatch':'visible')&&j.externalJobId).length===1;
}
function scheduledButtons(){
 const connected=selected()?.connected&&selected()?.verificationStatus==='verified';
 const ready=connected&&scheduledLoaded&&!scheduledBusy;
 el('scheduled-refresh').disabled=scheduledBusy;
 el('scheduled-catalogue').disabled=!ready;
 el('scheduled-prepare').disabled=!(ready&&!scheduledRun&&scheduledCatalogueLoaded&&el('scheduled-prepare-ack').checked);
 const next=scheduledRun?.jobs?.find(j=>j.status==='pending');
 const nowParts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const nowMap=Object.fromEntries(nowParts.map(p=>[p.type,p.value]));
 const min=new Date(Date.parse(nowMap.year+'-'+nowMap.month+'-'+nowMap.day+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
 const tooClose=!!next&&next.firstCleaningDate<min;
 const movable=scheduledRun?.state==='ready'&&tooClose&&scheduledRun.jobs.filter(j=>j.frequencyType==='weeks').every(j=>j.status==='pending');
 el('scheduled-move-dates').hidden=!movable;el('scheduled-move-dates').disabled=!(ready&&movable);
 el('scheduled-create-job').disabled=!(ready&&scheduledRun?.state==='ready'&&!tooClose&&el('scheduled-job-ack').checked);
 el('scheduled-observe').disabled=!(ready&&canObserveScheduled(scheduledRun)&&el('scheduled-observe-ack').checked);
 el('scheduled-observe-match').disabled=el('scheduled-observe').disabled;
 el('scheduled-cleanup').disabled=!(ready&&scheduledRun&&!scheduledRun.cleanup_confirmed_at&&['completed','review','customer_uncertain'].includes(scheduledRun.state)&&el('scheduled-cleanup-ack').checked);
}
function displayScheduled(run){
 scheduledRun=run;scheduledLoaded=true;
 el('scheduled-setup').hidden=!!run;
 el('scheduled-job-step').hidden=run?.state!=='ready';
 el('scheduled-observe-step').hidden=!canObserveScheduled(run);
 el('scheduled-cleanup-step').hidden=!run||!!run.cleanup_confirmed_at||!['completed','review','customer_uncertain'].includes(run.state);
 for(const id of ['scheduled-prepare-ack','scheduled-job-ack','scheduled-observe-ack','scheduled-cleanup-ack'])el(id).checked=false;
 for(const id of ['scheduled-observed-date','scheduled-observed-frequency','scheduled-observed-interval','scheduled-observed-group'])el(id).value='';
 if(!run){productionOutput('scheduled-result','No scheduled test has been reserved. Load the catalogue to begin.');scheduledButtons();return;}
 const next=run.jobs.find(j=>j.status==='pending');
 const visible=run.jobs.find(j=>j.status==='visible');
 const observedJob=run.jobs.find(j=>['visible','mismatch'].includes(j.status)&&j.externalJobId);
 el('scheduled-expected').textContent=observedJob?'Job '+observedJob.ordinal+': '+observedJob.name+' — first clean '+observedJob.firstCleaningDate+' — '+(observedJob.frequencyType==='weeks'?'every 4 weeks':'one-off')+' — £0 — group '+observedJob.jobGroup:'';
 let lines=['Test reference: '+run.run_id,'Customer: '+run.customer_name+(run.customer_id?' / '+run.customer_id:''),'State: '+run.state.replace(/_/g,' ')];
 for(const j of run.jobs){
  lines.push('Job '+j.ordinal+' — '+j.name+' — £0 — '+j.firstCleaningDate+' — '+(j.frequencyType==='weeks'?'every 4 weeks':'one-off')+' — '+j.status+(j.externalJobId?' / '+j.externalJobId:''));
  if(j.observation){const o=j.observation;lines.push('Observed: '+o.actualDate+' / '+o.actualFrequency+(o.actualInterval?' '+o.actualInterval:'')+' / group '+(o.groupMatches?'matches':'differs')+(j.mismatches?.length?' / mismatches: '+j.mismatches.join(', '):''));}
 }
 if(run.state==='ready'&&next)lines.push('Next: job '+next.ordinal+'. Approve only when ready.');
 if(run.state==='job_visible'&&visible)lines.push('Inspect job '+visible.ordinal+' in Squeegee before continuing.');
 if(run.state==='job_attempted'||run.state==='customer_attempted')lines.push('A write was reserved or attempted. If interrupted, inspect Squeegee manually. Never repeat it.');
 if(run.failure_code)lines.push('Review: '+run.failure_code);
 if(run.state==='review'&&canObserveScheduled(run))lines.push('You can correct the recorded observation for this existing job below. No new Squeegee job will be created.');
 if(run.cleanup_confirmed_at)lines.push('Owner confirmed manual cleanup.');
 if(run.state==='completed')lines.push('All four job observations match. Public booking activation remains locked.');
 productionOutput('scheduled-result',lines.join('\n'),['review','customer_uncertain','job_attempted','customer_attempted'].includes(run.state));scheduledButtons();
}
function renderScheduledPanel(b){
 if(scheduledBusiness!==b.id){
  scheduledBusiness=b.id;scheduledRun=null;scheduledLoaded=false;scheduledBusy=false;scheduledCatalogueLoaded=false;
  for(const id of ['scheduled-address','scheduled-postcode','scheduled-date-one','scheduled-date-two'])el(id).value='';
  for(const id of ['scheduled-oneoff','scheduled-recurring','scheduled-group'])scheduledOptions(id,[],'Load catalogue first');
  for(const id of ['scheduled-setup','scheduled-job-step','scheduled-observe-step','scheduled-cleanup-step'])el(id).hidden=true;
  void refreshScheduled();
 }
 scheduledButtons();
}
async function refreshScheduled(){
 const id=selectedId;if(!id||scheduledBusy)return;
 scheduledBusy=true;scheduledButtons();
 try{const data=await scheduledRequest('status',{},id);if(selectedId===id)displayScheduled(data.test);}
 catch(e){if(selectedId===id){scheduledLoaded=false;productionOutput('scheduled-result',e.message,true);}}
 finally{if(selectedId===id){scheduledBusy=false;scheduledButtons();}}
}
async function scheduledAction(action,fields){
 const id=selectedId;if(!id||scheduledBusy)return;
 scheduledBusy=true;scheduledButtons();
 try{const data=await scheduledRequest(action,fields,id);if(selectedId===id)displayScheduled(data.test);}
 catch(e){if(selectedId===id){scheduledLoaded=false;productionOutput('scheduled-result',e.message+' Refresh test status before continuing.',true);}}
 finally{if(selectedId===id){scheduledBusy=false;scheduledButtons();}}
}
el('scheduled-refresh').addEventListener('click',refreshScheduled);
el('scheduled-move-dates').addEventListener('click',()=>{
 if(!scheduledRun||!confirm('Move only the uncreated test jobs forward? Existing Squeegee jobs will not change.'))return;
 void scheduledAction('move_pending_dates',{confirmation:'MOVE ONLY UNSENT TEST DATES',runId:scheduledRun.run_id,revision:scheduledRun.revision});
});
el('scheduled-observe-match').addEventListener('click',()=>{
 if(!scheduledRun||!el('scheduled-observe-ack').checked)return;
 void scheduledAction('observe',{observed:true,matchesExpected:true,runId:scheduledRun.run_id,revision:scheduledRun.revision});
});
el('scheduled-catalogue').addEventListener('click',async()=>{
 const id=selectedId;if(!id||scheduledBusy)return;
 scheduledBusy=true;scheduledButtons();
 try{
  const data=await scheduledRequest('catalogue',{},id);if(selectedId!==id)return;
  if(data.test){displayScheduled(data.test);return;}
  scheduledOptions('scheduled-oneoff',data.services,'Select one-off service');
  scheduledOptions('scheduled-recurring',data.services,'Select recurring service');
  scheduledOptions('scheduled-group',data.jobGroups,'Select a non-operational test group');
  scheduledCatalogueLoaded=true;
  productionOutput('scheduled-result',data.jobGroups.length?'Catalogue loaded. Select a test-only job group and the test dates.':'No job groups returned. Create a non-operational test group in Squeegee before proceeding.',!data.jobGroups.length);
 }catch(e){if(selectedId===id)productionOutput('scheduled-result',e.message,true);}
 finally{if(selectedId===id){scheduledBusy=false;scheduledButtons();}}
});
for(const id of ['scheduled-prepare-ack','scheduled-job-ack','scheduled-observe-ack','scheduled-cleanup-ack'])el(id).addEventListener('change',scheduledButtons);
el('scheduled-prepare').addEventListener('click',()=>scheduledAction('prepare',{
 confirmation:'CREATE DEDICATED SCHEDULED TEST',acknowledged:el('scheduled-prepare-ack').checked,
 addressLine:el('scheduled-address').value,postcode:el('scheduled-postcode').value,oneOffService:el('scheduled-oneoff').value,recurringService:el('scheduled-recurring').value,
 jobGroup:el('scheduled-group').value,firstDate:el('scheduled-date-one').value,secondDate:el('scheduled-date-two').value
}));
el('scheduled-create-job').addEventListener('click',()=>scheduledAction('create_job',{
 confirmation:'CREATE ONE ZERO PRICE TEST JOB',acknowledged:el('scheduled-job-ack').checked,runId:scheduledRun?.run_id,revision:scheduledRun?.revision
}));
el('scheduled-observe').addEventListener('click',()=>{
 const group=el('scheduled-observed-group').value;
 if(!group){productionOutput('scheduled-result','Select whether the actual group matches.',true);return;}
 void scheduledAction('observe',{runId:scheduledRun?.run_id,revision:scheduledRun?.revision,observed:el('scheduled-observe-ack').checked,
 actualDate:el('scheduled-observed-date').value,actualFrequency:el('scheduled-observed-frequency').value,actualInterval:Number(el('scheduled-observed-interval').value),
 groupMatches:group==='yes'});
});
el('scheduled-cleanup').addEventListener('click',()=>scheduledAction('cleanup',{
 confirmation:'MANUALLY REMOVED TEST RECORDS',acknowledged:el('scheduled-cleanup-ack').checked,runId:scheduledRun?.run_id,revision:scheduledRun?.revision
}));

// Real test requires a separate direct owner click. The iframe bridge remains GET-only upstream.
function clearExistingTest(){existingTestDraft=null;el('existing-test-ack').checked=false;el('existing-test-result').textContent='Run a read-only test first.';paintExistingTest();}
function paintExistingTest(){
 const ready=!!existingTestDraft&&!!account&&activeTab==='preview'&&existingTestDraft.businessId===selectedId&&existingTestDraft.key===previewKey(selected())&&!hasUnsavedSettings();
 el('existing-test-ack-label').hidden=!ready;el('existing-test-send').hidden=!ready;el('existing-test-send').disabled=!ready||!el('existing-test-ack').checked||existingTestSending;
 el('existing-test-refresh').disabled=existingTestSending;
}
function existingTestText(test){
 if(!test)return 'No real existing-customer test has been sent.';
 if(test.state==='blocked')return 'A previous reservation exists. Do not send another job.';
 const j=test.job||{},frequency=j.frequencyType==='adhoc'?'One-off':'Every '+j.frequencyInterval+' weeks';
 return (test.state==='job_visible'?'One real job found in Squeegee. Inspect the actual first date, frequency and round before removing it.':test.state==='attempted'?'Test was reserved and may have been attempted. Check Squeegee; do not send it again.':'Test needs manual review. Do not resend.')+'\n'+(j.name||'')+' — £'+((j.pricePence||0)/100).toFixed(2)+' — '+frequency+' — '+(j.firstCleaningDate||'')+' — round '+(j.roundLabel||'')+(test.jobId?'\nJob ID: '+test.jobId:'')+'\nDo not delete the existing customer. Public bookings remain locked.';
}
el('existing-test-ack').addEventListener('change',paintExistingTest);
el('existing-test-refresh').addEventListener('click',async()=>{
 const businessId=selectedId;try{const r=await productionRequest('existing_test_status',{},businessId);if(selectedId!==businessId)return;if(r.test){clearExistingTest();productionOutput('existing-test-result',existingTestText(r.test));}else productionOutput('existing-test-result',existingTestDraft?'No real job sent yet. Review the confirmed preview and tick the box to send.':existingTestText(null));}catch(e){if(selectedId===businessId)productionOutput('existing-test-result',e.message,true);}
});
el('existing-test-send').addEventListener('click',async()=>{
 const draft=existingTestDraft;if(!draft||existingTestSending||el('existing-test-send').disabled)return;
 const j=draft.offer.job;
 if(!confirm('Create ONE real Squeegee job on the existing customer from your preview?\n'+draft.booking.customerName+' — '+draft.booking.addressLine+' — '+draft.booking.postcode+'\n'+j.name+' — £'+(j.pricePence/100).toFixed(2)+' — '+j.firstCleaningDate+' — round '+j.roundLabel+'\nThis is not a simulation. Remove only the test job before the visit. Squeegee may apply its own notifications or billing rules.'))return;
 const businessId=draft.businessId;existingTestSending=true;clearExistingTest();paintExistingTest();productionOutput('existing-test-result','Sending one real test job. Do not repeat the request.');
 try{const r=await productionRequest('existing_test_send',{booking:draft.booking,offerHash:draft.offer.offerHash,confirmation:'CREATE ONE REAL JOB ON MY TEST CUSTOMER',acknowledged:true},businessId);if(selectedId===businessId)productionOutput('existing-test-result',r.test?existingTestText(r.test):r.error||'Inspect Squeegee before taking further action.',r.test?.state!=='job_visible');}
 catch(e){if(selectedId===businessId)productionOutput('existing-test-result',e.message+' Check real test status and inspect Squeegee before taking further action.',true);}
 finally{existingTestSending=false;paintExistingTest();}
});
// Owner-only bridge: the iframe never receives an auth token. This handler can
// call only the read-only form_preview action, never the live booking endpoint.
let customerPreviewInFlight=null;
window.addEventListener('message',async event=>{
 const b=selected(),frame=el('preview-frame');
 if(!isPreviewFrameMessage(event,{origin:location.origin,frame:frame.contentWindow,widgetId:b?.public_id,active:!!account&&activeTab==='preview'}))return;
 const {requestId,widgetId,booking}=event.data;
 const target=event.source,businessId=b.id,testKey=previewKey(b);
 const reply=fields=>{
  if(account&&selectedId===businessId&&frame.contentWindow===target&&activeTab==='preview')
   target.postMessage({type:PREVIEW_RESULT,requestId,widgetId,...fields},location.origin);
 };
 if(customerPreviewInFlight){reply({error:'A test is already running. Try again after it finishes.'});return;}
 customerPreviewInFlight=requestId;
 clearExistingTest();
 onboardingPreview=null;renderOnboarding();
 try{
  // Always take business ID from the authenticated dashboard, not the message.
  const result=await productionRequest('form_preview',{booking},businessId);
  if(result.simulationOnly!==true||result.approvedToWrite!==false)throw Error('Invalid test response.');
  if(account&&selectedId===businessId&&previewKey(selected())===testKey&&frame.contentWindow===target&&activeTab==='preview'){
   onboardingPreview={key:testKey,outcome:previewOutcome(result)};renderOnboarding();
   const offer=result.existingTestOffer;
   if(offer?.offerHash&&offer.job&&previewOutcome(result)==='tested'){
    existingTestDraft={businessId,key:testKey,booking,offer};
    productionOutput('existing-test-result','Ready for your confirmation: '+offer.job.name+' — £'+(offer.job.pricePence/100).toFixed(2)+' — '+offer.job.firstCleaningDate+' — round '+offer.job.roundLabel+'. One real job, existing customer only.');
   }else if(offer?.test)productionOutput('existing-test-result',existingTestText(offer.test));
   else if(offer?.message)productionOutput('existing-test-result',offer.message);
   paintExistingTest();
  }
  const {existingTestOffer:privateOffer,...previewResult}=result;
  reply({result:previewResult});
 }catch(e){reply({error:e.message||'Could not complete the read-only test.'});}
 finally{if(customerPreviewInFlight===requestId)customerPreviewInFlight=null;}
});
el('reload-preview').addEventListener('click',()=>{
 const b=selected();if(!b)return;
 clearExistingTest();
 el('preview-frame').src='/api/widget-frame?id='+encodeURIComponent(b.public_id)+'&preview=1&reload='+Date.now();
});

// Scheduling uses the same saved settings form and tenant-specific catalogue.
function scheduleKey(b){return b?.id+':'+(b?.verifiedAt||'')+':'+(b?.verificationStatus||'');}
function scheduleSelections(){
 return [...el('schedule-grid').querySelectorAll('select')].filter(s=>s.value).map(s=>({week:Number(s.dataset.week),day:Number(s.dataset.day),groupId:s.value,label:s.selectedOptions[0]?.textContent||''}));
}
function paintScheduleGrid(rows){
 const values=new Map(rows.map(r=>[r.week+':'+r.day,r]));
 const all=new Map(scheduleStoredRounds.map(r=>[r.groupId,{id:r.groupId,description:r.label||'Saved round'}]));
 for(const r of rows)if(!all.has(r.groupId))all.set(r.groupId,{id:r.groupId,description:r.label||'Saved round'});
 for(const g of scheduleCatalogue)all.set(g.id,g);
 const grid=el('schedule-grid');grid.replaceChildren();
 const weeks=Number(el('form-schedule-cycle').value);
 for(let w=1;w<=weeks;w++){
  const card=document.createElement('div');card.className='schedule-week';
  const title=document.createElement('h4');title.textContent=weeks===1?'Every week':'Week '+w;card.append(title);
  for(let day=0;day<WEEKDAYS.length;day++){
   const label=document.createElement('label');label.textContent=WEEKDAYS[day];
   const select=document.createElement('select');select.id='form-schedule-round-'+w+'-'+day;select.dataset.week=w;select.dataset.day=day;
   const blank=document.createElement('option');blank.value='';blank.textContent='No cleaning round';select.append(blank);
   for(const group of all.values()){const o=document.createElement('option');o.value=group.id;o.textContent=group.description;select.append(o);}
   select.value=values.get(w+':'+day)?.groupId||'';label.append(select);card.append(label);
  }
  grid.append(card);
 }
}
function scheduleVisibility(){
 const mode=el('form-schedule-mode').value;
 el('schedule-fields').hidden=mode==='manual';
 el('backup-round-panel').hidden=mode!=='backup';
 el('manual-round-panel').hidden=mode!=='rounds';
 el('schedule-anchor-label').hidden=mode!=='rounds'||el('form-schedule-cycle').value==='1';
}
function initialiseScheduleFields(b){
 const key=scheduleKey(b);
 if(scheduleCatalogueKey!==key){scheduleCatalogue=[];scheduleCatalogueKey=key;}
 const s=normaliseSchedule(b.settings?.schedule);
 resetBackupAnalysis();
 scheduleStoredRounds=s.mode==='rounds'?(s.rounds||[]):[];
 el('form-backup-rules').value=s.mode==='backup'?JSON.stringify({asOf:s.backupAsOf,cycleWeeks:s.cycleWeeks,anchorMonday:s.anchorMonday,detectorVersion:s.detectorVersion,areaMode:s.areaMode??'postcode',rules:s.rounds}):'';
 el('form-backup-area-mode').value=s.areaMode??'postcode';
 paintApprovedBackup();
 el('form-schedule-mode').value=s.mode;
 el('form-schedule-delay').value=String(s.delayDays??0);
 el('form-collection-cycle').value=String(s.collectionCycleWeeks??0);
 el('form-schedule-cycle').value=String(s.cycleWeeks??4);
 el('form-schedule-anchor').value=s.anchorMonday||'';
 el('form-schedule-same-day').checked=s.allowSameDay===true;
 el('form-schedule-blocked').value=(s.blockedDates||[]).join('\n');
 el('load-schedule-rounds').disabled=!(b.connected&&b.verificationStatus==='verified');
 el('schedule-round-status').textContent=b.connected&&b.verificationStatus==='verified'?(scheduleCatalogue.length?'Squeegee rounds loaded.':'Load rounds from your connected account.'): 'Verify your Squeegee connection first.';
 paintScheduleGrid(scheduleStoredRounds);scheduleVisibility();
}
function readScheduleDraft(){
 const mode=el('form-schedule-mode').value;
 if(mode==='manual')return {mode:'manual'};
 if(mode==='backup'){
  const raw=el('form-backup-rules').value;
  if(!raw)throw Error('Detect and approve your Squeegee backup rounds first.');
  const p=JSON.parse(raw);
  if(backupAnalysisPending)throw Error('Finish the new backup analysis and press Approve and save rounds first, or cancel the analysis.');
  if(p.cycleWeeks!==Number(el('form-schedule-cycle').value)||(p.areaMode??'postcode')!==el('form-backup-area-mode').value)throw Error('The rota cycle or area matching method changed. Detect and approve the rounds again.');
  const schedule=normaliseSchedule({mode:'backup',cycleWeeks:p.cycleWeeks,anchorMonday:p.anchorMonday,backupAsOf:p.asOf,detectorVersion:p.detectorVersion,areaMode:p.areaMode??'postcode',rounds:p.rules,delayDays:Number(el('form-schedule-delay').value),collectionCycleWeeks:Number(el('form-collection-cycle').value),allowSameDay:el('form-schedule-same-day').checked,blockedDates:el('form-schedule-blocked').value.split(/\s+/).filter(Boolean)});
  assertCurrentBackupSchedule(schedule);return schedule;
 }
 return normaliseSchedule({mode:'rounds',cycleWeeks:Number(el('form-schedule-cycle').value),delayDays:Number(el('form-schedule-delay').value),collectionCycleWeeks:Number(el('form-collection-cycle').value),anchorMonday:el('form-schedule-anchor').value,allowSameDay:el('form-schedule-same-day').checked,rounds:scheduleSelections(),blockedDates:el('form-schedule-blocked').value.split(/\s+/).filter(Boolean)});
}
el('form-schedule-mode').addEventListener('change',()=>{resetBackupAnalysis();scheduleVisibility();updateDraftStatus();});
el('form-schedule-cycle').addEventListener('change',()=>{resetBackupAnalysis();paintScheduleGrid(scheduleSelections());scheduleVisibility();updateDraftStatus();});
el('form-backup-area-mode').addEventListener('change',()=>{resetBackupAnalysis(true);updateDraftStatus();});
el('load-schedule-rounds').addEventListener('click',async()=>{
 const b=selected(),button=el('load-schedule-rounds'),key=scheduleKey(b);
 if(!b?.id)return;button.disabled=true;
 el('schedule-round-status').textContent='Reading your Squeegee job groups…';
 try{
  const result=await admin('POST',{action:'list_squeegee_job_groups',businessId:b.id});
  if(scheduleKey(selected())!==key)return;
  const rows=scheduleSelections();scheduleCatalogue=result.jobGroups||[];scheduleCatalogueKey=key;paintScheduleGrid(rows);
  el('schedule-round-status').textContent=scheduleCatalogue.length?scheduleCatalogue.length+' Squeegee rounds loaded. Select your cleaning days.':'No Squeegee rounds found. Create job groups in Squeegee first.';
  updateDraftStatus();
 }catch(error){if(scheduleKey(selected())===key)el('schedule-round-status').textContent=error.message;}
 finally{if(scheduleKey(selected())===key)button.disabled=false;}
});


// Native backup parsing runs in an isolated worker. Never upload the file,
// full addresses, or customer/job identities to any endpoint.
let backupWorker=null,backupRun=0,backupProposal=null,backupAnalysisPending=false;
function resetBackupAnalysis(keepFile=false){
 backupRun++;if(backupWorker)backupWorker.terminate();backupWorker=null;backupProposal=null;backupAnalysisPending=false;
 if(keepFile!==true)el('backup-round-file').value='';el('backup-round-progress').hidden=true;el('backup-round-progress').value=0;
 el('backup-round-proposal').hidden=true;el('backup-round-table').replaceChildren();el('backup-normal-rounds').replaceChildren();el('backup-review-areas').replaceChildren();el('backup-review-panel').hidden=true;
 el('backup-round-analyze').disabled=false;el('backup-round-cancel').hidden=true;
 el('backup-round-status').textContent='Select a recent backup and use a verified Squeegee connection.';
}
function renderBackupTable(target,rules,selectable=false){
 target.replaceChildren();
 const table=document.createElement('table'),head=document.createElement('thead'),hr=document.createElement('tr');
 const townMode=rules.some(r=>r.town!=null);
 const columns=[...(selectable?['Use']:[]),'Week / day','Squeegee round',townMode?'Town / village':'Postcode sector','Customers'];
 for(const c of columns){const th=document.createElement('th');th.textContent=c;hr.append(th);}
 head.append(hr);table.append(head);
 const body=document.createElement('tbody');
 // Keep every area as its own selectable rule; sort only the presentation.
 const ordered=rules.map((r,i)=>({r,i})).sort((a,b)=>a.r.week-b.r.week||a.r.day-b.r.day||(a.r.label||'').localeCompare(b.r.label||'',undefined,{numeric:true})||areaRuleKey(a.r).localeCompare(areaRuleKey(b.r)));
 for(const {r,i} of ordered){
  const tr=document.createElement('tr');
  const area=townMode?townLabel(r.town):r.sector;
  if(selectable){const cell=document.createElement('td'),check=document.createElement('input');check.type='checkbox';check.checked=true;check.dataset.ruleIndex=String(i);check.setAttribute('aria-label','Use '+area+' week '+r.week+' '+WEEKDAYS[r.day]);cell.append(check);tr.append(cell);}
  for(const v of ['Week '+r.week+' / '+WEEKDAYS[r.day],r.label||r.groupId,area,String(r.evidence)]){const td=document.createElement('td');td.textContent=v;tr.append(td);}
  body.append(tr);
 }
 table.append(body);target.append(table);
}
function renderReviewAreas(areas,total){
 const target=el('backup-review-areas'),panel=el('backup-review-panel');
 target.replaceChildren();panel.hidden=!areas.length;
 const reasons={conflicting_rounds:'Conflicting rounds',low_evidence:'Fewer than 3 customers',uncertain_round:'Round timing needs review'};
 for(const r of areas){
  const row=document.createElement('div');row.className='backup-round-pattern';
  const title=document.createElement('strong');title.textContent=r.town?townLabel(r.town):r.sector;
  const details=document.createElement('span');details.textContent='Week '+r.week+' · '+WEEKDAYS[r.day]+' · '+(reasons[r.reason]||'Review required')+' · '+r.candidates.map(c=>(c.label||'Unnamed round')+' ('+c.evidence+' customers)').join(', ');
  row.append(title,details);target.append(row);
 }
 if(total>areas.length){
  const note=document.createElement('p');note.className='hint';note.textContent='Showing '+areas.length+' of '+total+' areas needing review.';target.append(note);
 }
}
function renderNormalRoundPatterns(patterns,rules){
 const target=el('backup-normal-rounds');target.replaceChildren();
 for(const r of patterns){
  const row=document.createElement('div');row.className='backup-round-pattern';
  const title=document.createElement('strong');title.textContent=r.label||'Unnamed round';
  const details=document.createElement('span');details.textContent=r.status==='detected'?'Week '+r.weeks.join(' / ')+' · '+WEEKDAYS[r.day]+' · '+r.support+'/'+r.customers+' customers ('+r.share+'%)'+(r.exceptionVisits?' · '+r.exceptionVisits+' off-cycle visits ignored':''):'Needs review · strongest pattern '+r.support+'/'+r.customers+' customers ('+r.share+'%)';
  row.append(title,details);
  const areas=[...new Set(rules.filter(a=>a.groupId===r.groupId).map(a=>a.town?townLabel(a.town):a.sector))].sort((a,b)=>a.localeCompare(b));
  if(areas.length){
   const coverage=document.createElement('span');coverage.textContent=areas.length+' approved candidates: '+areas.join(', ');row.append(coverage);
  }
  target.append(row);
 }
}
function paintApprovedBackup(){
 const raw=el('form-backup-rules').value;el('backup-round-saved').hidden=!raw;
 if(!raw){el('backup-round-saved-table').replaceChildren();return;}
 const p=JSON.parse(raw);
 const validVersion=p.detectorVersion===BACKUP_DETECTOR_VERSION;
 const saved=selected()?.settings?.schedule;
 const inDatabase=backupSaveMatches({mode:'backup',backupAsOf:p.asOf,cycleWeeks:p.cycleWeeks,anchorMonday:p.anchorMonday,detectorVersion:p.detectorVersion,areaMode:p.areaMode??'postcode',rounds:p.rules,delayDays:saved?.delayDays??0,collectionCycleWeeks:saved?.collectionCycleWeeks??0,allowSameDay:saved?.allowSameDay===true,blockedDates:saved?.blockedDates||[]},saved);
 el('backup-round-saved-summary').textContent=(inDatabase?'Saved in database: ':'Approved, not yet saved: ')+p.rules.length+' rules · '+(p.areaMode==='town'?'town matching':'postcode matching')+' · detector v'+(p.detectorVersion||1)+' · backup '+p.asOf+' · week 1 starts '+p.anchorMonday+' · '+p.cycleWeeks+'-week cycle'+(validVersion?' · current recurring jobs, fallback visits '+backupEvidenceWindowStart(p.asOf,p.cycleWeeks)+' to '+p.asOf:' · Older detector — reanalyse your backup before saving.');
 el('backup-round-saved-summary').classList.toggle('error',!validVersion);
 renderBackupTable(el('backup-round-saved-table'),p.rules);
}
el('backup-round-cancel').addEventListener('click',()=>resetBackupAnalysis());
el('backup-round-file').addEventListener('change',()=>{resetBackupAnalysis(true);if(el('backup-round-file').files?.length)el('backup-round-status').textContent='File selected. Press Detect rounds.';});
el('backup-round-analyze').addEventListener('click',async()=>{
 const b=selected(),file=el('backup-round-file').files?.[0],status=el('backup-round-status');
 if(!b?.connected||b.verificationStatus!=='verified'){status.textContent='Verify your Squeegee connection first.';return;}
 if(!file||!/\.sqg$/i.test(file.name)||file.size>65000000){status.textContent='Select a .sqg backup under 65 MB.';return;}
 const cycleWeeks=Number(el('form-schedule-cycle').value),areaMode=el('form-backup-area-mode').value,key=scheduleKey(b);
 resetBackupAnalysis(true);const run=backupRun;backupAnalysisPending=true;
 if(el('workspace-notice').textContent==='Detect and approve your Squeegee backup rounds first.')clearNotice();
 el('backup-round-analyze').disabled=true;el('backup-round-cancel').hidden=false;el('backup-round-progress').hidden=false;
 status.textContent='Loading the current Squeegee rounds…';
 const current=()=>run===backupRun&&!!account&&scheduleKey(selected())===key&&el('form-schedule-mode').value==='backup'&&cycleWeeks===Number(el('form-schedule-cycle').value)&&areaMode===el('form-backup-area-mode').value;
 const finish=()=>{if(backupWorker)backupWorker.terminate();backupWorker=null;el('backup-round-analyze').disabled=false;el('backup-round-cancel').hidden=true;el('backup-round-progress').hidden=true;};
 try{
  const result=await admin('POST',{action:'list_squeegee_job_groups',businessId:b.id});
  if(!current()){if(run===backupRun)finish();return;}
  if(!result.jobGroups?.length)throw Error('No current Squeegee rounds found.');
  const worker=new Worker('/assets/backup-round-worker.js?v=local-towns-v5',{type:'module'});backupWorker=worker;
  let liveLookupStarted=false;
  worker.onmessage=async e=>{
   if(!current()){worker.terminate();if(run===backupRun)finish();return;}
   const m=e.data||{};
   if(m.type==='progress'){status.textContent=m.stage;el('backup-round-progress').value=m.percent;return;}
   if(m.type==='need-live-rounds'&&!liveLookupStarted){
    liveLookupStarted=true;
    try{
     const assignments=[];let pagedRequestId=null,complete=false,customersWithJobs=0;
     for(let page=1;page<=45;page++){
      if(!current())return;
      status.textContent='Reading current Squeegee round assignments (page '+page+')…';
      const token=await accessToken();
      if(!current())return;
      const r=await fetch('/api/round-assignments',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({businessId:b.id,page,pagedRequestId}),signal:AbortSignal.timeout(20000)});
      const d=await r.json();
      if(!r.ok||!Array.isArray(d.assignments)||typeof d.hasMore!=='boolean')throw Error('Round lookup incomplete.');
      assignments.push(...d.assignments);customersWithJobs+=Number(d.customersWithJobs)||0;
      if(assignments.length>100000)throw Error('Round lookup too large.');
      if(!d.hasMore){complete=true;break;}
      pagedRequestId=d.pagedRequestId;
     }
     if(current())worker.postMessage({type:'live-rounds',ok:complete,assignments:complete?assignments:[],customersWithJobs});
    }catch{if(current())worker.postMessage({type:'live-rounds',ok:false});}
    return;
   }
   if(m.type==='error'){finish();el('backup-round-cancel').hidden=false;status.textContent=m.message+' (Diagnostic '+(m.code||'BK00')+')';return;}
   if(m.type==='complete'){
    finish();
    try{backupProposal=validateBackupProposal(m.result,cycleWeeks,undefined,areaMode);}catch(error){backupProposal=null;status.textContent=error.message;el('backup-round-cancel').hidden=false;return;}
    const s=backupProposal.summary;
    status.textContent=backupProposal.rules.length?'Backup analysed locally. Review the detected rounds, then approve and save.':'No unambiguous area rounds detected. Check the backup and cycle, or configure rounds manually.';
    el('backup-round-summary').textContent='Detector v'+backupProposal.detectorVersion+' · '+(areaMode==='town'?'Town matching':'Postcode matching')+' · '+s.configuredJobs+' jobs with current recurring dates · '+s.historyFallbackJobs+' jobs using fallback visits ('+backupProposal.windowStart+' to '+backupProposal.asOf+') · '+s.configurationConflicts+' conflicting configured weekdays · '+s.ignoredHistoricalVisits+' historical visits ignored for configured jobs · '+s.olderOccurrences+' older visits ignored · week 1 starts '+backupProposal.anchorMonday+' · '+s.activeCustomers+' active customers · '+s.matchedJobs+' jobs with recent schedule evidence · '+backupProposal.rules.length+' suggested area rules · '+new Set(backupProposal.rules.map(areaRuleKey)).size+' distinct areas · '+s.normalRounds+' normal round patterns · '+s.uncertainRounds+' rounds need review · '+s.uncertainAreaSlots+' area/day slots with uncertain rounds · '+s.ignoredExceptionVisits+' off-cycle visits ignored · '+s.outsideCycleJobs+' jobs without recent normal-cycle evidence · '+s.ambiguous+' conflicting area/day slots · '+s.lowEvidence+' slots with too little evidence · '+s.missingPostcodes+' customers without a recognized postcode · '+s.missingTowns+' without a recognized town · '+s.missingAreaJobs+' jobs without a usable selected area · '+s.unknownGroups+' jobs with unavailable groups. '+s.activeJobs+' active job records · '+s.weeklyJobs+' compatible weekly jobs · '+s.eligibleJobs+' eligible job IDs · '+s.recentOccurrences+' recent dated occurrences · '+s.missingGroupJobs+' missing backup round IDs · '+s.liveResolved+' matched via current Squeegee · '+s.unresolvedGroups+' still without round IDs · '+s.invalidIdentityJobs+' invalid job identities · '+s.noDates+' jobs without matching visit dates'+(s.liveLookup==='unavailable'?' · current Squeegee lookup incomplete; missing rounds held for review':s.liveLookup==='complete'?' · '+s.liveAssignmentCount+' current round assignments returned from '+s.liveCustomersWithJobs+' customers with jobs':'')+'.';
    el('backup-round-proposal').hidden=false;
    el('backup-round-apply').disabled=!backupProposal.rules.length;
    el('backup-round-cancel').hidden=false;
    renderNormalRoundPatterns(backupProposal.roundPatterns||[],backupProposal.rules);
    renderReviewAreas(backupProposal.reviewAreas||[],backupProposal.reviewAreasTotal||0);
    renderBackupTable(el('backup-round-table'),backupProposal.rules,true);
   }
  };
  worker.onerror=()=>{if(current()){finish();el('backup-round-cancel').hidden=false;status.textContent='Backup reader stopped unexpectedly or exceeded device memory. Try on a computer, or retry after refreshing. (Diagnostic BK12)';}};
  worker.postMessage({file,cycleWeeks,areaMode,groups:result.jobGroups});
 }catch(e){if(current()){finish();el('backup-round-cancel').hidden=false;status.textContent=e.message||'Could not load current rounds.';}}
});
el('backup-round-apply').addEventListener('click',()=>{
 if(savingSettings||!backupProposal)return;
 try{validateBackupProposal(backupProposal,Number(el('form-schedule-cycle').value),undefined,el('form-backup-area-mode').value);}catch(error){el('backup-round-status').textContent=error.message;return;}
 const rules=[...el('backup-round-table').querySelectorAll('input[data-rule-index]:checked')].map(c=>backupProposal.rules[Number(c.dataset.ruleIndex)]);
 if(!rules.length){el('backup-round-status').textContent='Select at least one correct rule.';return;}
 if(!confirm('Approve and save '+rules.length+' detected area rules and your other form settings? Review all selected rounds first.'))return;
 const p={asOf:backupProposal.asOf,cycleWeeks:backupProposal.cycleWeeks,anchorMonday:backupProposal.anchorMonday,detectorVersion:backupProposal.detectorVersion,areaMode:backupProposal.areaMode,rules};
 backupAnalysisPending=false;
 el('form-backup-rules').value=JSON.stringify(p);paintApprovedBackup();updateDraftStatus();
 el('backup-round-status').textContent='Approved — saving form settings. Check the saved rules confirmation; any validation error must be resolved before the save completes.';
 el('settings-form').requestSubmit(el('save-form-settings'));
});


// Guided setup is a presentation of saved configuration and read-only results.
// No checklist button can bypass the production approval endpoint.
function renderOnboarding(){
 const b=selected();if(!account||!b||el('business-editor').hidden)return;
 const key=setupKey(b),dirty=hasUnsavedSettings(),controls=onboardingControls?.key===key?onboardingControls.controls:null;
 const p=setupProgress(b,{preview:onboardingPreview,dirty,controls});
 el('onboarding-count').textContent=p.done+' of '+p.total+' steps complete';
 el('onboarding-progress').max=p.total;el('onboarding-progress').value=p.done;
 el('onboarding-draft-note').hidden=!dirty;
 el('onboarding-form-status').textContent=p.configurationComplete?'Setup reviewed':p.done?'Setup in progress':'Not set up';
 const container=el('onboarding-steps');container.replaceChildren();
 for(const [i,step] of p.steps.entries()){
  const button=document.createElement('button');button.type='button';button.className='onboarding-step'+(step.done?' complete':'');
  const number=document.createElement('span');number.className='onboarding-number';number.textContent=step.done?'✓':String(i+1);number.setAttribute('aria-hidden','true');
  const words=document.createElement('span');words.className='onboarding-step-text';
  const title=document.createElement('strong');title.textContent=step.title;
  const desc=document.createElement('small');desc.textContent=step.done?step.detail:step.description+' '+step.detail+'.';
  words.append(title,desc);
  const status=document.createElement('span');status.className='onboarding-step-status';status.textContent=step.done?'Done':'Set up →';
  button.append(number,words,status);button.addEventListener('click',()=>selectDashboardTab(step.tab,true,true));container.append(button);
 }
 const next=el('onboarding-continue');next.textContent=p.configurationComplete?'Review go-live status':p.done===p.total?'Save your changes':p.done===0?'Start setup':'Continue setup';
 next.disabled=savingSettings;
 el('onboarding-launch').textContent={
  active:'Automatic bookings are active.',
  eligible:'The server reports that activation is available. Review your saved settings before enabling.',
  platform_pending:'Not live yet — platform integration verification is still required. You do not need to repeat the platform’s controlled tests.',
  requirements_pending:'Not live yet — complete your Squeegee connection, service mappings and scheduling requirements.',
  unknown:'Booking availability has not been confirmed. Live activation remains locked until the server responds.'
 }[p.launch];
 el('production-enabled').disabled=savingSettings||dirty||!controls?.canActivate;
 const index=p.steps.findIndex(step=>step.tab===activeTab);
 el('onboarding-nav').hidden=activeTab==='overview'||activeTab==='testing';
 el('onboarding-nav-title').textContent=index>=0?'Step '+(index+1)+' of '+p.total+' — '+p.steps[index].title:'Optional customisation';
 el('onboarding-nav-detail').textContent=index>=0?p.steps[index].detail+(dirty?' · Save your form changes before continuing.':''):'Return to setup at any time. These options are not required to launch.';
 const advance=el('onboarding-next');
 advance.textContent=index===p.total-1?'Review setup':index>=0?'Next: '+p.steps[index+1].title:'Continue setup';
 advance.disabled=savingSettings||(index>=0&&(!p.steps[index].done||dirty));
}
el('onboarding-continue').addEventListener('click',()=>{
 const b=selected();if(!b)return;
 const p=setupProgress(b,{preview:onboardingPreview,dirty:hasUnsavedSettings()});
 if(p.configurationComplete){el('launch-panel').scrollIntoView({block:'start'});return;}
 if(p.done===p.total){selectDashboardTab('services',true,true);notice('Save your pending form changes, then review your setup.');return;}
 selectDashboardTab(p.nextTab,true,true);
});
el('onboarding-back').addEventListener('click',()=>selectDashboardTab('overview',true,true));
el('onboarding-next').addEventListener('click',()=>{
 if(el('onboarding-next').disabled)return;
 const i=SETUP_STEPS.findIndex(s=>s.tab===activeTab);
 if(i>=0)selectDashboardTab(SETUP_STEPS[i+1]?.tab||'overview',true,true);
 else {const p=setupProgress(selected(),{preview:onboardingPreview,dirty:hasUnsavedSettings()});selectDashboardTab(p.nextTab,true,true);}
});
