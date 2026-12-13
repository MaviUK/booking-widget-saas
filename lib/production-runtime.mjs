import { VERIFIED_SCHEDULE_CONTRACT, scheduleCompatibility, createScheduleResolver } from './production-schedule.mjs';
import { createHash } from 'node:crypto';
import { db, decrypt } from './server.mjs';
import { ACCESS_MODE } from './core.mjs';
import { connectorReady, getSqueegeeServices, getSqueegeeJobGroups } from './squeegee.mjs';
import { planProductionBooking, executeProductionBooking, UUID } from './production-engine.mjs';
import { productionLedger } from './production-ledger.mjs';
import { productionSqueegee } from './production-squeegee.mjs';

// Global launch gate remains hard-coded false in squeegee.mjs.
// An owner switch cannot override the platform's unverified API contract.
export async function productionContext(businessId, request=db){
  if(!UUID.test(businessId||''))throw new Error('invalid business');
  const query='?business_id=eq.'+businessId;
  const [forms,keys,controls]=await Promise.all([
    request('/form_settings'+query+'&select=settings,updated_at'),
    request('/integration_credentials'+query+'&select=cipher_text,iv,verification_status,verified_at'),
    request('/production_booking_controls'+query+'&select=automatic_enabled,verified_config_hash,verified_at')
  ]);
  const form=forms?.[0],credential=keys?.[0],control=controls?.[0]||{};
  const settings=form?.settings;
  const verified=credential?.verification_status==='verified'&&!!credential.verified_at;
  const mapped=Array.isArray(settings?.services)&&settings.services.length>0&&settings.services.every(s=>UUID.test(s.squeegeeServiceId||''));
  // Configuration approval is tied to this exact settings revision AND key.
  // A credential or service change invalidates the approval automatically.
  const configHash=createHash('sha256').update(JSON.stringify([businessId,form?.updated_at,settings,credential?.cipher_text,credential?.iv,credential?.verified_at])).digest('hex');
  const approved=!!control.verified_at&&control.verified_config_hash===configHash;
  const scheduleConfigured=['rounds','backup'].includes(settings?.schedule?.mode);
  const contractReady=VERIFIED_SCHEDULE_CONTRACT?.verified===true;
  const schedulingReady=scheduleCompatibility(settings);
  // canActivate indicates eligibility to approve the exact current revision.
  // Availability additionally requires that revision's explicit owner approval.
  const canActivate=connectorReady&&schedulingReady&&verified&&mapped;
  return {settings,credential,configHash,control,verified,mapped,accessMode:ACCESS_MODE,approved,scheduleConfigured,contractReady,schedulingReady,canActivate,
    available:canActivate&&approved&&control.automatic_enabled===true};
}

export function publicControlStatus(c){
  return {enabled:c.control.automatic_enabled===true,platformReady:connectorReady,verified:c.verified,mapped:c.mapped,
    accessMode:c.accessMode,scheduleConfigured:c.scheduleConfigured,contractReady:c.contractReady,schedulingReady:c.schedulingReady,approved:c.approved,canActivate:c.canActivate,available:c.available};
}

export async function submitProductionBooking(businessId,raw,clientRef){
  const context=await productionContext(businessId);
  if(!context.available)return {status:'held',reason:'production_disabled'};
  const mayWrite=async()=>{
    const fresh=await productionContext(businessId);
    return fresh.available&&fresh.configHash===context.configHash;
  };
  const apiKey=await decrypt(context.credential);
  const [catalogue,groups]=await Promise.all([getSqueegeeServices(apiKey),getSqueegeeJobGroups(apiKey)]);
  const resolver=createScheduleResolver(context.settings,groups,{allowWritePlan:context.available});
  const plan=await planProductionBooking(raw,context.settings,catalogue,resolver);
  return executeProductionBooking({plan,clientRef,ledger:productionLedger(businessId),api:productionSqueegee(apiKey,{mayWrite,verifiedScheduleContract:VERIFIED_SCHEDULE_CONTRACT}),mayWrite});
}
