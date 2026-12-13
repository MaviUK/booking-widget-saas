import { SCHEDULE_REASONS } from './scheduling.js?v=next-clean-v1';
import {customerMatchReasonLabel} from './customer-match-reasons.js?v=property-match-v2';
// Keep the customer-form dry run separate from real public submissions.
// No credentials are ever included in iframe messages.
export const PREVIEW_REQUEST='bookingkit:preview-submit';
export const PREVIEW_RESULT='bookingkit:preview-result';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isPreviewFrameMessage(event,{origin,frame,widgetId,active}){
 if(!active||!frame||event.origin!==origin||event.source!==frame)return false;
 const m=event.data;
 return m?.type===PREVIEW_REQUEST&&m.widgetId===widgetId&&UUID.test(m.requestId||'')&&
   !!m.booking&&typeof m.booking==='object'&&!Array.isArray(m.booking);
}
export function isPreviewResultMessage(event,{origin,parent,requestId,widgetId}){
 const m=event.data;
 return event.origin===origin&&event.source===parent&&m?.type===PREVIEW_RESULT&&m.requestId===requestId&&m.widgetId===widgetId;
}
export function previewResultLines(result){
 if(result?.simulationOnly!==true||result.approvedToWrite!==false||!Array.isArray(result.jobs))throw Error('Could not verify the test result.');
 const labels={matched:'Existing customer found',not_found:'New customer would be created',reactivation_required:'Inactive customer — review required',needs_review:'Customer details or lookup require review'};
 const lines=[labels[result.match]||'Customer matching requires review'];
 if(result.existingOverlap===true)lines.push('An existing job uses a selected service — review required.');
 if(result.match==='matched'&&result.matchReason)lines.push('Matched by: '+customerMatchReasonLabel(result.matchReason)+' Existing customer details are kept unchanged.');
 if(result.match==='needs_review'||result.match==='reactivation_required')lines.push('Reason: '+customerMatchReasonLabel(result.matchReason||result.reason));
 if(Number.isInteger(result.pagesScanned)&&result.pagesScanned>=0&&result.pagesScanned<=45)lines.push('Customer pages checked: '+result.pagesScanned+'.');
 for(const j of result.jobs){
  const frequency=j.frequencyType==='adhoc'?'One-off':('Every '+j.frequencyInterval+' '+j.frequencyType);
  lines.push('Bin '+j.ordinal+': '+j.name+' — £'+(j.pricePence/100).toFixed(2)+' — '+frequency+' — next emptied '+j.nextEmptyDate+(j.firstCleaningDate?' — first clean '+j.firstCleaningDate:j.proposedCleaningDate?' — proposed clean '+j.proposedCleaningDate+' — round '+j.proposedRound+(j.scheduleReason!=='proposed_schedule_only'?' — '+(SCHEDULE_REASONS[j.scheduleReason]||'Review required'):''):j.scheduleReason?' — '+(SCHEDULE_REASONS[j.scheduleReason]||'Scheduling review required'):''));
 }
 if(result.jobs.length)lines.push('Total for one clean of each bin: £'+(result.totalPricePence/100).toFixed(2));
 if(result.jobs.some(j=>j.proposedCleaningDate))lines.push('Proposed dates and rounds are calculated from your saved rules, not confirmed in Squeegee.');
 if(result.jobs.some(j=>!j.firstCleaningDate&&!j.proposedCleaningDate))lines.push('First cleaning dates still need business scheduling rules or review.');
 lines.push('Test only. No customers, jobs, emails or charges created.');
 return lines;
}
