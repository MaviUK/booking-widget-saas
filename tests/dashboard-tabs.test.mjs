import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DASHBOARD_TABS, SETTINGS_TABS, dashboardTab, tabUsesSettings, keyboardTab, applyDashboardTab } from '../assets/dashboard-tabs.js';

test('all dashboard sections have exactly one selected tab and keep form fields mounted',()=>{
  const elements=new Map();
  for(const key of DASHBOARD_TABS){
    elements.set('tab-'+key,{attrs:{},setAttribute(name,value){this.attrs[name]=value;}});
    elements.set('pane-'+key,{hidden:true, draftValue:'untouched '+key});
  }
  elements.set('settings-form',{hidden:true});
  for(const key of [...DASHBOARD_TABS,'services','appearance','unknown']){
    const selected=applyDashboardTab(id=>elements.get(id),key);
    assert.equal(selected,dashboardTab(key));
    assert.deepEqual(DASHBOARD_TABS.filter(key=>!elements.get('pane-'+key).hidden),[selected]);
    assert.deepEqual(DASHBOARD_TABS.filter(key=>elements.get('tab-'+key).attrs['aria-selected']==='true'),[selected]);
    assert.deepEqual(DASHBOARD_TABS.filter(key=>elements.get('tab-'+key).tabIndex===0),[selected]);
    assert.equal(elements.get('settings-form').hidden,!tabUsesSettings(selected));
    for(const key of DASHBOARD_TABS)assert.equal(elements.get('pane-'+key).draftValue,'untouched '+key);
  }
});
test('keyboard tab navigation wraps and supports Home and End',()=>{
  assert.equal(keyboardTab('overview','ArrowLeft'),'preview');
  assert.equal(keyboardTab('preview','ArrowRight'),'overview');
  assert.equal(keyboardTab('services','ArrowDown'),'layout');
  assert.equal(keyboardTab('testing','ArrowUp'),'emails');
  assert.equal(keyboardTab('connection','ArrowRight'),'emails');
  assert.equal(keyboardTab('testing','Home'),'overview');
  assert.equal(keyboardTab('services','End'),'preview');
  assert.equal(keyboardTab('services','Enter'),null);
});
test('dashboard markup keeps each tab, the shared settings form and independent diagnostic forms',()=>{
  const html=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
  assert.equal(new Set(ids).size,ids.length);
  const formStart=html.indexOf('<form id="settings-form"');
  const formEnd=html.indexOf('</form>',formStart);
  assert.ok(formStart>=0 && formEnd>formStart);
  const settings=html.slice(formStart,formEnd);
  assert.match(settings,/novalidate/);
  assert.equal((settings.match(/<form\b/g)||[]).length,1);
  assert.equal((settings.match(/type="submit"/g)||[]).length,1);
  for(const key of DASHBOARD_TABS){
    assert.match(html,new RegExp('id="tab-'+key+'"[^>]*aria-controls="pane-'+key+'"'));
    assert.match(html,new RegExp('id="pane-'+key+'"[^>]*aria-labelledby="tab-'+key+'"'));
    assert.equal(settings.includes('id="pane-'+key+'"'),SETTINGS_TABS.includes(key));
  }
  for(const id of ['form-heading','form-accent','form-booking-layout','form-flow','form-selection-order',
    'form-schedule-mode','form-schedule-cycle','form-backup-area-mode','form-backup-rules','backup-round-file','backup-round-apply','form-email-required','form-phone-required','form-notes-enabled','squeegee-mapping-list','form-domains','copy-embed','save-form-settings']){
    assert.ok(settings.includes('id="'+id+'"'),id);
  }
  for(const id of ['key-form','customer-match-form','test-job-service','send-test-job','subscription-status','preview-frame','email-settings-form','email-key','email-html','email-preview','onboarding-progress','onboarding-steps','onboarding-next','production-enabled','production-disable']){
    assert.ok(ids.includes(id),id);
    assert.ok(!settings.includes('id="'+id+'"'),id);
  }
  assert.match(settings,/id="copy-embed" type="button"/);
});
