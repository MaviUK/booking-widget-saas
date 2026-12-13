import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EMAIL_KINDS,DEFAULT_EMAIL_TEMPLATES,normaliseTemplate,normaliseEmailSettings,defaultEmailSettings,emailData,renderEmail,sampleEmailData,previewDocument,singleEmail} from '../assets/email-templates.js';
import {sendResendEmail,validResendKey} from '../lib/resend-email.mjs';
const config={...defaultEmailSettings('Example Cleaning'),fromEmail:'bookings@example.com',notificationEmail:'owner@example.com'};
const key='re_SYNTHETIC_ONLY_12345',id='11111111-1111-4111-8111-111111111111';
test('all three HTML templates render useful sample information',()=>{
 const s=normaliseEmailSettings(config);
 for(const k of EMAIL_KINDS){
  const r=renderEmail(s.templates[k],sampleEmailData('Example Cleaning',k));
  assert.ok(r.subject.length);assert.match(r.html,/Alex Example/);assert.match(r.html,/Black bin/);assert.match(r.html,/Brown bin/);assert.match(r.html,/BK-EXAMPLE-001/);assert.doesNotMatch(r.html,/\{\{/);
  if(k==='review')assert.match(r.html,/manual review/);else assert.match(r.html,/£20\.00/);
 }
});
test('custom responsive HTML supports CSS closing braces but rejects unsafe or invalid tokens',()=>{
 const t={subject:'Booking {{customer_name}}',html:'<style>@media(max-width:480px){.x{color:red}}</style><p class="x">{{customer_name}}</p>'};
 assert.equal(normaliseTemplate(t).html,t.html);
 for(const html of ['<script>alert(1)</script>','<iframe src="x"></iframe>','<meta http-equiv="refresh" content="0">','<p>{{unknown}}</p>','<img src="{{customer_email}}">','<style>p{color:{{customer_name}}}</style>','<p>{{customer_name</p>'])
  assert.throws(()=>normaliseTemplate({...t,html}));
 assert.throws(()=>normaliseTemplate({...t,subject:'{{bins}}'}));
 assert.throws(()=>normaliseTemplate({...t,subject:'Hello\nBcc: example'}));
});
test('customer inputs are HTML-escaped and subjects cannot inject newlines',()=>{
 const data=emailData('<Business>',{customerName:'<img src=x>\nBcc: evil',notes:'<script>bad</script>',addressLine:'12 "Example" Road',postcode:'BT20 4AA'},[{name:'<Black>',pricePence:500,frequencyType:'weeks',frequencyInterval:4,nextEmptyDate:'2027-01-01'}],'business',id);
 const r=renderEmail(DEFAULT_EMAIL_TEMPLATES.business,data);
 assert.match(r.html,/&lt;img src=x&gt;/);assert.match(r.html,/&lt;script&gt;bad&lt;\/script&gt;/);assert.match(r.html,/&lt;Black&gt;/);assert.doesNotMatch(r.subject,/\n/);assert.doesNotMatch(r.html,/<img src=x>/);
});
test('configuration requires a single valid verified-domain sender and business recipient when enabled',()=>{
 assert.equal(singleEmail('a@b.com,c@d.com'),'');assert.equal(singleEmail('person@example.com\nBcc:x@y.com'),'');
 assert.throws(()=>normaliseEmailSettings({...config,fromEmail:'onboarding@resend.dev'}));
 assert.throws(()=>normaliseEmailSettings({...config,customerEnabled:true,fromEmail:''}));
 assert.throws(()=>normaliseEmailSettings({...config,reviewEnabled:true,notificationEmail:''}));
 assert.equal(normaliseEmailSettings(config).customerEnabled,false);
});
test('preview uses isolated frame, sample data and a policy denying external content',()=>{
 const html=previewDocument('<meta http-equiv="refresh" content="0"><link rel="stylesheet" href="https://x.invalid"><img src="https://x.invalid/pixel">');
 assert.match(html,/default-src 'none'/);assert.match(html,/img-src data:/);assert.doesNotMatch(html,/http-equiv="refresh"/);assert.doesNotMatch(html,/<link/);
 const page=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');assert.match(page,/id="email-preview"[^>]*sandbox=""/);
});
test('Resend request uses tenant key, one recipient and stable idempotency key',async()=>{
 let calls=0;const r=await sendResendEmail(key,config,'recipient@example.com',{subject:'Sample',html:'<p>Sample</p>'},id,{request:async(url,opts)=>{
  calls++;assert.equal(url,'https://api.resend.com/emails');assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer '+key);assert.equal(opts.headers['Idempotency-Key'],'bookingkit/'+id);
  assert.deepEqual(JSON.parse(opts.body),{from:'Example Cleaning <bookings@example.com>',to:['recipient@example.com'],subject:'Sample',html:'<p>Sample</p>'});
  return new Response(JSON.stringify({id}),{status:200});
 }});
 assert.equal(calls,1);assert.deepEqual(r,{state:'accepted',providerId:id});assert.equal(validResendKey(key),true);
});
test('provider rejection or uncertainty never retries and never leaks provider response text',async()=>{
 for(const [status,state] of [[401,'failed'],[429,'failed'],[500,'uncertain'],[409,'uncertain']]){
  let calls=0;const r=await sendResendEmail(key,config,'recipient@example.com',{subject:'Sample',html:'<p>Sample</p>'},id,{request:async()=>{calls++;return new Response('secret provider response',{status});}});
  assert.equal(r.state,state);assert.equal(calls,1);assert.doesNotMatch(JSON.stringify(r),/secret/);
 }
 let calls=0;const r=await sendResendEmail(key,config,'recipient@example.com',{subject:'Sample',html:'<p>Sample</p>'},id,{request:async()=>{calls++;throw Error('private data');}});
 assert.equal(r.state,'uncertain');assert.equal(calls,1);assert.doesNotMatch(JSON.stringify(r),/private/);
});
