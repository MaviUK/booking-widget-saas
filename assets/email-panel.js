import {EMAIL_KINDS,EMAIL_FLAGS,EMAIL_LABELS,EMAIL_VARIABLES,DEFAULT_EMAIL_TEMPLATES,normaliseEmailSettings,renderEmail,sampleEmailData,previewDocument} from './email-templates.js?v=emails-live-20261213';
export function setupEmailPanel({el,getBusiness,getToken,isSignedIn}){
 let businessId=null,snapshot=null,draft=null,kind='customer',busy=false,generation=0;
 const flags={customer:'email-enable-customer',business:'email-enable-business',review:'email-enable-review'};
 const valueIds=['email-from-name','email-from-address','email-notify-address','email-subject','email-html',...Object.values(flags)];
 const say=(message,error=false)=>{el('email-status').textContent=message;el('email-status').classList.toggle('error',error);};
 const read=()=>{
  if(!draft)return null;
  draft.fromName=el('email-from-name').value;draft.fromEmail=el('email-from-address').value;draft.notificationEmail=el('email-notify-address').value;
  for(const k of EMAIL_KINDS)draft[EMAIL_FLAGS[k]]=el(flags[k]).checked;
  draft.templates[kind]={subject:el('email-subject').value,html:el('email-html').value};
  return draft;
 };
 const canonical=()=>{try{return JSON.stringify(normaliseEmailSettings(read()));}catch{return null;}};
 const dirty=()=>!!draft&&(!!el('email-key').value||canonical()!==JSON.stringify(normaliseEmailSettings(snapshot?.settings)));
 const current=(id,g)=>isSignedIn()&&businessId===id&&generation===g&&getBusiness()?.id===id;
 const statusLabels={untested:'Not tested yet',attempted:'A test was attempted; check your inbox before sending another',accepted:'Resend accepted the last test',failed:'Resend rejected the last test',uncertain:'Test outcome uncertain; check Resend before sending another'};
 function buttons(){
  const loaded=!!snapshot&&!!draft;
  el('email-editor-fields').disabled=busy||!loaded;
  el('email-refresh').disabled=busy;
  el('email-test').disabled=busy||!snapshot?.connected||!snapshot?.testRecipient||dirty()||!snapshot.settings.fromEmail;
  el('email-disconnect').hidden=!snapshot?.connected;el('email-disconnect').disabled=busy;
  el('email-key-status').textContent=snapshot?.connected?'Encrypted key stored. Leave blank to keep the existing key.':'No key saved. Enter your own Resend sending key.';
  el('email-test-recipient').textContent=snapshot?.testRecipient?'Test recipient: '+snapshot.testRecipient+'. Save any changes before sending.':'Your confirmed sign-in email is required to test.';
 }
 function preview(){
  const frame=el('email-preview'),error=el('email-preview-error');
  try{
   const result=renderEmail({subject:el('email-subject').value,html:el('email-html').value},sampleEmailData(getBusiness()?.name,kind));
   el('email-preview-subject').textContent='Subject: '+result.subject;
   frame.srcdoc=previewDocument(result.html);error.hidden=true;
  }catch(e){frame.srcdoc='';el('email-preview-subject').textContent='';error.textContent=e.message;error.hidden=false;}
 }
 function paintTemplate(){el('email-kind').value=kind;el('email-subject').value=draft.templates[kind].subject;el('email-html').value=draft.templates[kind].html;preview();}
 function paint(data){
  snapshot={...data,settings:normaliseEmailSettings(data.settings)};draft=JSON.parse(JSON.stringify(snapshot.settings));
  el('email-key').value='';el('email-from-name').value=draft.fromName;el('email-from-address').value=draft.fromEmail;el('email-notify-address').value=draft.notificationEmail;
  for(const k of EMAIL_KINDS)el(flags[k]).checked=draft[EMAIL_FLAGS[k]];
  paintTemplate();say(data.connected?statusLabels[data.testState]||'Key saved':'Resend not connected — email sending is optional.');buttons();
 }
 function paintHistory(rows){
  const target=el('email-history');target.replaceChildren();
  if(!rows?.length){target.textContent='No booking emails recorded yet.';return;}
  for(const row of rows){
   const card=document.createElement('div');card.className='email-delivery';
   const title=document.createElement('strong');title.textContent=(EMAIL_LABELS[row.kind]||row.kind)+' — '+(row.state==='accepted'?'Accepted by Resend':row.state==='attempted'?'Attempted; outcome not recorded':row.state);
   const details=document.createElement('small');details.textContent=new Date(row.created_at).toLocaleString('en-GB')+' · '+row.booking_id+(row.failure_code?' · '+row.failure_code:'')+(row.provider_id?' · Resend ID '+row.provider_id:'');
   card.append(title,details);target.append(card);
  }
 }
 async function request(id,body){
  const token=await getToken();
  const r=await fetch('/api/business-emails',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({businessId:id,...body}),cache:'no-store'});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(data.error||'Email settings unavailable.');
  return data;
 }
 async function load(force=false){
  const id=businessId,g=generation;
  if(!id||busy||(!force&&snapshot))return;
  busy=true;buttons();say('Loading email settings…');
  try{const data=await request(id,{action:'status'});if(!current(id,g))return;paint(data);paintHistory(data.deliveries);}
  catch(e){if(current(id,g))say(e.message,true);}
  finally{if(current(id,g)){busy=false;buttons();}}
 }
 function clear(){
  generation++;businessId=null;snapshot=null;draft=null;kind='customer';busy=false;
  el('email-key').value='';for(const id of valueIds){if(el(id).type==='checkbox')el(id).checked=false;else el(id).value='';}
  el('email-preview').srcdoc='';el('email-preview-subject').textContent='';el('email-preview-error').hidden=true;el('email-history').textContent='No delivery history loaded.';say('Load your email settings to get started.');buttons();
 }
 function selectBusiness(id){if(id===businessId)return;clear();businessId=id;}
 async function perform(action,fields,success){
  const id=businessId,g=generation;if(!id||busy||!snapshot)return;
  busy=true;buttons();say(action==='test'?'Sending the sample through your Resend account…':'Saving email settings…');
  try{
   const data=await request(id,{action,revision:snapshot.revision,...fields});
   if(!current(id,g))return;
   paint(data);
   if(action==='test')say(data.outcome==='accepted'?'Resend accepted the test email. Check your inbox and spam folder.':(statusLabels[data.outcome]||'Test outcome unknown')+(data.reason?' ('+data.reason+')':''),data.outcome!=='accepted');
   else say(success);
  }catch(e){if(current(id,g))say(e.message,true);}
  finally{if(current(id,g)){el('email-key').value='';busy=false;buttons();}}
 }
 el('email-settings-form').addEventListener('submit',event=>{
  event.preventDefault();if(!draft||busy)return;
  let settings;try{settings=normaliseEmailSettings(read());}catch(e){say(e.message,true);return;}
  void perform('save',{settings,apiKey:el('email-key').value},'Email settings saved. Send a test if your key or sender changed.');
 });
 el('email-kind').addEventListener('change',()=>{if(!draft)return;read();kind=el('email-kind').value;paintTemplate();buttons();});
 for(const id of [...valueIds,'email-key'])el(id).addEventListener('input',()=>{if(!draft)return;read();if(id==='email-subject'||id==='email-html')preview();buttons();});
 for(const k of EMAIL_VARIABLES){
  const b=document.createElement('button');b.type='button';b.textContent='{{'+k+'}}';b.addEventListener('click',()=>{
   if(!draft||busy)return;const field=el('email-html');field.setRangeText(b.textContent,field.selectionStart,field.selectionEnd,'end');field.focus();read();preview();buttons();
  });el('email-variables').append(b);
 }
 el('email-reset-template').addEventListener('click',()=>{if(!draft||busy||!confirm('Restore this template to the default HTML and subject?'))return;draft.templates[kind]={...DEFAULT_EMAIL_TEMPLATES[kind]};paintTemplate();buttons();});
 el('email-test').addEventListener('click',()=>{
  if(el('email-test').disabled||!confirm('Send a real sample of "'+EMAIL_LABELS[kind]+'" to '+snapshot.testRecipient+' using your Resend account?'))return;
  void perform('test',{kind,confirmation:'SEND SAMPLE EMAIL'});
 });
 el('email-disconnect').addEventListener('click',()=>{if(!confirm('Disconnect your Resend key and turn off all automatic emails?'))return;void perform('disconnect',{},'Resend disconnected. All notifications are off.');});
 el('email-refresh').addEventListener('click',()=>{if(!dirty()||confirm('Discard unsaved email edits and reload?'))void load(true);});
 return {selectBusiness,show:()=>{selectBusiness(getBusiness()?.id||null);return load();},clear,mayLeave:()=>!dirty()||confirm('You have unsaved email settings. Leave this business without saving?')};
}
