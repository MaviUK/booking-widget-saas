// Shared, side-effect-free business email designer. No credentials live here.
export const EMAIL_KINDS=Object.freeze(['customer','business','review']);
export const EMAIL_LABELS=Object.freeze({customer:'Customer booking received',business:'Business booking notification',review:'Booking needs attention'});
export const EMAIL_VARIABLES=Object.freeze(['business_name','customer_name','customer_email','customer_phone','address','postcode','comments','booking_reference','bins','total_price','booking_status','review_reason']);
export const EMAIL_FLAGS=Object.freeze({customer:'customerEnabled',business:'businessEnabled',review:'reviewEnabled'});
const layout=(heading,body)=>'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#eef4f5;font-family:Arial,sans-serif;color:#20383f"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 10px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border-radius:12px"><tr><td style="background:#135e64;color:white;padding:24px;border-radius:12px 12px 0 0"><strong>{{business_name}}</strong><h1 style="font-size:24px;margin:12px 0 0">'+heading+'</h1></td></tr><tr><td style="padding:24px;line-height:1.6">'+body+'<p style="font-size:12px;color:#526971">Booking reference: {{booking_reference}}</p></td></tr></table></td></tr></table></body></html>';
export const DEFAULT_EMAIL_TEMPLATES=Object.freeze({
 customer:Object.freeze({subject:'Your booking with {{business_name}}',html:layout('Booking received','<p>Hi {{customer_name}},</p><p>Thank you for booking with us. We have received your booking and requested the cleaning schedule below. We will confirm your cleaning dates.</p>{{bins}}<p><strong>Total for one clean of each selected bin: {{total_price}}</strong></p><p>Address: {{address}}, {{postcode}}</p><p>Thank you,<br>{{business_name}}</p>')}),
 business:Object.freeze({subject:'New booking: {{customer_name}}',html:layout('New booking received','<p>A booking has been processed. Check the requested cleaning dates in Squeegee.</p><p><strong>{{customer_name}}</strong><br>{{address}}, {{postcode}}<br>{{customer_email}}<br>{{customer_phone}}</p>{{bins}}<p>Total for one clean of each bin: {{total_price}}</p><p>Comments: {{comments}}</p>')}),
 review:Object.freeze({subject:'Booking needs attention — {{booking_reference}}',html:layout('Booking needs attention','<p>A booking needs manual review. Check the booking history and Squeegee before making any changes. Do not repeat an uncertain job creation.</p><p><strong>Reason:</strong> {{review_reason}}</p><p>{{customer_name}}<br>{{address}}, {{postcode}}<br>{{customer_email}}<br>{{customer_phone}}</p>{{bins}}<p>Comments: {{comments}}</p>')})
});
export const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function singleEmail(value){
 const v=typeof value==='string'?value.trim():'';
 return v.length<=180&&/^[a-z0-9.!#$%&'*+/=?^_~\x60{|}-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(v)&&!v.includes('..')?v:'';
}
export function defaultEmailSettings(name='Your business'){
 return {fromName:String(name).replace(/[\x00-\x1f\x7f<>,"]/g,' ').trim().slice(0,100)||'Your business',fromEmail:'',notificationEmail:'',customerEnabled:false,businessEnabled:false,reviewEnabled:false,
 templates:Object.fromEntries(EMAIL_KINDS.map(k=>[k,{...DEFAULT_EMAIL_TEMPLATES[k]}]))};
}
function validateTokens(value){
 for(const m of value.matchAll(/\{\{([^{}]*)\}\}/g)){
  if(!EMAIL_VARIABLES.includes(m[1].trim()))throw Error('Unknown email variable: '+m[1].slice(0,50));
 }
 // Malformed markers are rejected instead of silently sending them.
 if(/\{\{/.test(value.replace(/\{\{[^{}]*\}\}/g,'')))throw Error('Check the template variable brackets.');
}
export function normaliseTemplate(input){
 const subject=typeof input?.subject==='string'?input.subject.trim():'';
 const html=typeof input?.html==='string'?input.html.trim():'';
 if(!subject||subject.length>200||/[\x00-\x1f\x7f]/.test(subject))throw Error('Enter a subject of 1–200 characters on one line.');
 if(!html||html.length>30000)throw Error('Enter an HTML template of up to 30,000 characters.');
 validateTokens(subject);validateTokens(html);
 if(/\{\{\s*bins\s*\}\}/.test(subject))throw Error('Use {{bins}} in the HTML body, not the subject.');
 // Substitutions are text, not URLs, attributes or CSS. Business-authored
 // HTML can include normal email styling and images.
 if(/<[^>]*\{\{/s.test(html)||[...html.matchAll(/<(style|script)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].some(m=>m[2].includes('{{')))
  throw Error('Place email variables in visible text, not HTML attributes or styles.');
 if(/<\s*\/?\s*(?:script|iframe|frame|frameset|object|embed|form|base|svg|math)\b/i.test(html)||/<\s*meta\b[^>]*http-equiv\s*=/i.test(html))
  throw Error('Use email-safe HTML without scripts, embedded pages, forms or redirects.');
 return {subject,html};
}
export function normaliseEmailSettings(input){
 if(!input||typeof input!=='object')throw Error('Invalid email settings.');
 const fromName=typeof input.fromName==='string'?input.fromName.trim():'';
 if(!fromName||fromName.length>100||/[\x00-\x1f\x7f<>,"]/.test(fromName))throw Error('Enter a valid sender name.');
 const fromEmail=singleEmail(input.fromEmail),notificationEmail=singleEmail(input.notificationEmail);
 if(input.fromEmail&&!fromEmail)throw Error('Enter a single valid sender email address.');
 if(fromEmail&&/(?:^|\.)resend\.dev$/i.test(fromEmail.split('@')[1]))throw Error('Use your own verified Resend sending domain, not the Resend test domain.');
 if(input.notificationEmail&&!notificationEmail)throw Error('Enter a single valid business notification email address.');
 const flags=Object.fromEntries(EMAIL_KINDS.map(k=>[EMAIL_FLAGS[k],input[EMAIL_FLAGS[k]]===true]));
 if(Object.values(flags).some(Boolean)&&!fromEmail)throw Error('Set your sender email before enabling emails.');
 if((flags.businessEnabled||flags.reviewEnabled)&&!notificationEmail)throw Error('Set a business notification email.');
 return {fromName,fromEmail,notificationEmail,...flags,templates:Object.fromEntries(EMAIL_KINDS.map(k=>[k,normaliseTemplate(input.templates?.[k])]))};
}
const money=p=>'£'+(p/100).toFixed(2);
const dateLabel=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T12:00:00Z'))?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z')):'Not confirmed';
const freq=j=>j.frequencyType==='adhoc'?'One-off':('Every '+j.frequencyInterval+' '+(j.frequencyType==='dayOfMonth'?'months':j.frequencyType));
const REASONS=Object.freeze({inactive_customer:'Existing customer is inactive',customer_match_review:'Customer details need review',existing_service_review:'An existing job uses the same service',customer_conflict:'Customer details conflict',customer_uncertain:'Customer creation could not be confirmed',job_uncertain:'Job creation or scheduling could not be confirmed',partial_success:'Only some jobs were created',ledger_uncertain:'Booking record needs reconciliation',production_disabled:'Automatic booking was disabled'});
export function emailData(business,booking,jobs,kind,reference,reason){
 const lines=jobs.map(j=>String(j.name)+' — '+money(j.pricePence)+' — '+freq(j)+' — bin emptying '+dateLabel(j.nextEmptyDate)+(j.firstCleaningDate?' — requested clean '+dateLabel(j.firstCleaningDate):''));
 return {business_name:business,customer_name:booking.customerName||'',customer_email:booking.email||'',customer_phone:booking.phone||'',address:booking.addressLine||'',postcode:booking.postcode||'',comments:booking.notes||'None',booking_reference:reference,
 bins:lines,total_price:money(jobs.reduce((a,j)=>a+j.pricePence,0)),booking_status:kind==='review'?'Needs attention':'Booking received',review_reason:kind==='review'?(REASONS[reason]||'Review the booking history before taking action'):'Not applicable'};
}
export function sampleEmailData(name,kind){
 return emailData(name||'Your business',{customerName:'Alex Example',email:'alex@example.invalid',phone:'07700 900123',addressLine:'12 Example Road',postcode:'BT20 1AB',notes:'Please leave the bins by the gate.'},[
 {name:'Black bin',pricePence:500,frequencyType:'weeks',frequencyInterval:4,nextEmptyDate:'2027-01-04',firstCleaningDate:'2027-01-04'},
 {name:'Brown bin',pricePence:1500,frequencyType:'adhoc',nextEmptyDate:'2027-01-07',firstCleaningDate:'2027-01-07'}
 ],kind,'BK-EXAMPLE-001','existing_service_review');
}
export function renderEmail(template,data){
 const t=normaliseTemplate(template);
 const substitute=(text,html)=>text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g,(_,k)=>{
  const value=data[k]??'';
  if(k==='bins'&&html)return '<ul style="padding-left:20px">'+(Array.isArray(value)?value:[]).map(s=>'<li style="margin:8px 0">'+escapeHtml(s)+'</li>').join('')+'</ul>';
  return html?escapeHtml(value):String(value).replace(/[\x00-\x1f\x7f]/g,' ');
 });
 const subject=substitute(t.subject,false).slice(0,250);
 return {subject,html:substitute(t.html,true)};
}
export function previewDocument(html){
 // Sandboxed srcdoc is a non-interactive preview. No remote content can load.
 // Drop all meta tags (including redirects), external stylesheets and base tags
 // before inserting our own policy. The actual sent template is unchanged.
 return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'; frame-src \'none\'"></head><body>'+html.replace(/<\s*(?:meta|link|base)\b[^>]*>/gi,'')+'</body></html>';
}
