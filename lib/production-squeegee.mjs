import { TESTED_SCHEDULE_BASIS } from './production-schedule.mjs';
import { UUID } from './production-engine.mjs';
import { classifyCustomerMatch } from './customer-match.mjs';
import { previewCustomerMatch, CustomerLookupError } from './squeegee-customers.mjs';
import {safeCustomerMatchReason} from '../assets/customer-match-reasons.js';
const BASE='https://api02.sqgee.com/api/v3/public/customers';
const idOf=v=>{const id=typeof v==='string'?v:v?._id??v?.id;return UUID.test(id||'')?id.toLowerCase():null;};
const normEmail=v=>String(v||'').trim().toLowerCase();
function normPhone(v){let p=String(v||'').replace(/[^\d+]/g,'');if(p.startsWith('+44'))p='0'+p.slice(3);if(p.startsWith('0044'))p='0'+p.slice(4);return p;}
export function matchesProductionCustomer(row,lookup){
  // The full list scan detects conflicts with other records. Rechecking
  // the same ID uses the same property + name/email/phone rule, without
  // overwriting any existing customer contact details.
  return !!idOf(row)&&classifyCustomerMatch(lookup,[row]).status==='matched';
}
// A new customer POST retains the original stricter readback check.
export function matchesCreatedCustomer(row,lookup){
  const result=classifyCustomerMatch(lookup,[row]);
  if(!idOf(row)||result.status!=='matched'||result.reason!=='property_and_name')return false;
  const em=normEmail(lookup.email),saved=normEmail(row.email);
  const ph=normPhone(lookup.phone),phones=[row.phoneNumber,row.phoneNumberOther].map(normPhone).filter(Boolean);
  return !(em&&saved&&em!==saved)&&!(ph&&phones.length&&!phones.includes(ph));
}
export function jobBaseline(row){
  if(!Array.isArray(row?.jobs)||row.jobs.length>500)throw new Error('job baseline unavailable');
  const out=row.jobs.map(j=>{
    const id=idOf(j), services=Array.isArray(j?.services)?j.services.map(idOf):[];
    if(!id||!services.length||services.some(s=>!s))throw new Error('job baseline incomplete');
    return {id,services};
  });
  if(new Set(out.map(j=>j.id)).size!==out.length)throw new Error('ambiguous job IDs');
  return out;
}
export function identifyPostedJob(row,job,before,write){
  const after=jobBaseline(row);
  const prior=new Set(before.map(j=>j.id));
  // The baseline must still be intact and exactly one new job must appear.
  if(after.length!==before.length+1||before.some(j=>!after.some(a=>a.id===j.id&&JSON.stringify(a.services)===JSON.stringify(j.services))))return null;
  const returned=idOf(write?.data?.job)||idOf(write?.data)||idOf(write?.job);
  const found=row.jobs.filter(j=>{
    const id=idOf(j),services=j.services.map(idOf);
    const group=idOf(j.jobGroup);
    return !prior.has(id)&&(!returned||returned===id)&&services.length===1&&services[0]===job.serviceId&&
      (job.jobGroup?group===job.jobGroup:!j.jobGroup)&&
      j.price!==undefined&&j.price!==null&&Number.isFinite(Number(j.price))&&Math.abs(Number(j.price)*100-job.pricePence)<0.001;
  });
  return found.length===1?{jobId:idOf(found[0]),scheduleVerified:false}:null;
}
// A successful POST and unique readback do not independently verify dates.
// Only a released, tested contract can classify the schedule as requested.
export function productionSqueegee(apiKey,{request=fetch,mayWrite=async()=>false,verifiedScheduleContract=null}={}){
  async function call(method,url,body){
    if(method==='POST'&&!(await mayWrite()))throw new Error('writes disabled');
    const r=await request(url,{method,headers:{Authorization:'Bearer '+apiKey,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},
      redirect:'error',cache:'no-store',signal:AbortSignal.timeout(method==='POST'?12000:7000),
      ...(body?{body:JSON.stringify(body)}:{})});
    if(!r.ok)throw new Error('Squeegee request failed');
    const data=await r.json();if(data?.success!==true)throw new Error('Squeegee did not confirm request');return data;
  }
  const customerUrl=id=>{if(!UUID.test(id||''))throw new Error('invalid customer');return BASE+'/'+id;};
  const getCustomer=async id=>{
    const row=(await call('GET',customerUrl(id))).data;
    if(idOf(row)!==id.toLowerCase())throw new Error('customer ID mismatch');
    return row;
  };
  return {
    async match(lookup){
      let record=null;
      let result;
      try{result=await previewCustomerMatch(apiKey,lookup,request,{onMatchedRecord:r=>{record=r;},maxDurationMs:12000});}
      catch(error){
        if(!(error instanceof CustomerLookupError))throw error;
        const codes={FORBIDDEN:'customer_list_permission_missing',UNAUTHORIZED:'customer_key_rejected',NO_KEY:'customer_key_missing'};
        return {status:'needs_review',reason:codes[error.code]||'unknown_reason'};
      }
      const diagnostics={reason:safeCustomerMatchReason(result.reason),pagesScanned:result.pagesScanned};
      if(result.status!=='matched')return {status:result.status,...diagnostics};
      if(!idOf(record))return {status:'needs_review',...diagnostics,reason:'incomplete_customer_record'};
      if(!matchesProductionCustomer(record,lookup))return {status:'needs_review',...diagnostics,reason:'customer_record_changed'};
      return {status:'matched',customerId:idOf(record),...diagnostics};
    },
    getCustomer,matchesCustomer:matchesProductionCustomer,matchesCreatedCustomer,baseline:jobBaseline,
    async createCustomer(payload){return idOf((await call('POST',BASE,payload)).data);},
    createJob:(id,payload)=>call('POST',customerUrl(id)+'/jobs',payload),
    async verifyJob(id,job,before,write){
      // GET only: a repeat read is safe, unlike a repeat write.
      for(let i=0;i<2;i++){
        try{
          const observed=identifyPostedJob(await getCustomer(id),job,before,write);
          if(observed){
            const cadence=job.frequencyType==='adhoc'?'adhoc':job.frequencyType+':'+job.frequencyInterval;
            const accepted=write?.success===true&&job.scheduleBasis===TESTED_SCHEDULE_BASIS&&
              verifiedScheduleContract?.verified===true&&verifiedScheduleContract.cadences?.includes(cadence)===true;
            return accepted?{...observed,scheduleAccepted:true}:observed;
          }
        }catch{}
      }
      return null;
    }
  };
}
