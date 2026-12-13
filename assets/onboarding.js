import { normaliseSchedule } from './scheduling.js?v=backup-save-guard';
import { backupFresh,BACKUP_DETECTOR_VERSION } from './backup-round-analysis.js?v=backup-save-guard';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SETUP_STEPS=Object.freeze([
 {tab:'connection',title:'Connect Squeegee',description:'Save your API key and verify read access.'},
 {tab:'services',title:'Choose services and prices',description:'Add your booking options and map every option to a Squeegee service.'},
 {tab:'scheduling',title:'Set your cleaning schedule',description:'Detect rounds from a recent backup, or set your rota manually.'},
 {tab:'preview',title:'Review and test your form',description:'Check the customer form and submit a read-only test using an appropriate postcode and date.'},
 {tab:'website',title:'Prepare your website',description:'Save your approved website address and copy the embed code.'}
]);
// Session-only key: a changed saved setting or verified credential invalidates
// the previous preview. No customer details or test payloads are retained.
export function setupKey(b){
 return b?.id?JSON.stringify([b.id,b.connected,b.verificationStatus,b.verifiedAt,b.settings]):null;
}
// Website allow-list edits do not change the booking plan. Other saved form
// or credential changes require a new read-only preview.
export function previewKey(b){
 if(!b?.id)return null;
 const {allowedOrigins,...bookingSettings}=b.settings||{};
 return JSON.stringify([b.id,b.connected,b.verificationStatus,b.verifiedAt,bookingSettings]);
}
export function previewOutcome(result){
 if(result?.simulationOnly!==true||result.approvedToWrite!==false||!Array.isArray(result.jobs)||!result.jobs.length)return 'review';
 const matchOK=result.match==='not_found'||result.match==='matched'&&result.existingOverlap===false;
 return matchOK&&!result.reason&&result.jobs.every(j=>j.proposedCleaningDate&&j.proposedRound&&j.scheduleReason==='proposed_schedule_only')?'tested':'review';
}
function approvedWebsite(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&(u.pathname==='/'||u.pathname==='');}catch{return false;}
}
export function setupProgress(b,{preview=null,dirty=false,controls=null,today}={}){
 const settings=b?.settings||{};
 const connected=!!b?.connected&&b.verificationStatus==='verified'&&!!b.verifiedAt;
 const services=Array.isArray(settings.services)?settings.services:[];
 const mapped=services.filter(s=>UUID.test(s?.squeegeeServiceId||'')).length;
 let schedule=false,stale=false,backup=false,reanalysis=false;
 try{
  const s=normaliseSchedule(settings.schedule);
  backup=s.mode==='backup';stale=backup&&!backupFresh(s.backupAsOf,today);
  reanalysis=backup&&s.detectorVersion!==BACKUP_DETECTOR_VERSION;
  schedule=s.mode!=='manual'&&!stale&&!reanalysis;
 }catch{/* invalid saved settings are not complete */}
 const tested=preview&&preview.key===previewKey(b)?preview.outcome:null;
 const website=Array.isArray(settings.allowedOrigins)&&settings.allowedOrigins.some(approvedWebsite);
 const statuses=[
  {done:connected,detail:connected?'API access verified':b?.connected?'Key saved — verify access':'Add your Squeegee API key'},
  {done:mapped>0&&mapped===services.length,detail:mapped+' of '+services.length+' saved options mapped'},
  {done:schedule,detail:stale?'Backup expired — upload a fresh copy':reanalysis?'Reanalyse the backup using the improved detector':schedule?backup?'Detected area rules saved':'Manual rota saved':'Save a cleaning rota'},
  {done:tested==='tested',detail:tested==='tested'?'Read-only test planned successfully in this session':tested==='review'?'Test needs review — check the result':'Run a read-only test with the saved form'},
  {done:website,detail:website?'Website address saved — copy and install code separately':'Save your HTTPS website address'}
 ];
 const steps=SETUP_STEPS.map((step,i)=>({...step,...statuses[i]}));
 const first=steps.find(s=>!s.done)||null;
 const done=steps.filter(s=>s.done).length;
 return {steps,done,total:steps.length,nextTab:first?.tab||'overview',configurationComplete:!first&&!dirty,
  launch:controls?.available===true?'active':controls?.canActivate===true?'eligible':controls?.platformReady===false||controls?.contractReady===false?'platform_pending':controls?'requirements_pending':'unknown'};
}
