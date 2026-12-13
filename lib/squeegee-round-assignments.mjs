// Owner-only minimal projection of the existing Squeegee customer list.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=v=>{const x=typeof v==='string'?v:v?._id||v?.id;return typeof x==='string'&&UUID.test(x)?x.toLowerCase():null;};
export const validAssignmentPage=(page,token)=>Number.isInteger(page)&&page>=1&&page<=45&&(page===1?token==null:typeof token==='string'&&UUID.test(token));
export async function readRoundAssignmentPage(apiKey,page,token,{request=fetch}={}){
 if(!validAssignmentPage(page,token))throw Error('Invalid Squeegee page request.');
 const u=new URL('https://api02.sqgee.com/api/v3/public/customers');
 u.searchParams.set('page',String(page));if(token)u.searchParams.set('pagedRequestId',token);
 const r=await request(u.href,{method:'GET',headers:{Authorization:'Bearer '+apiKey,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
 if(r.status===429)throw Error('Squeegee is rate-limiting the read-only round lookup. Try again later.');
 if(r.status===401||r.status===403)throw Error('The saved API key must have permission to list Squeegee customers.');
 if(!r.ok)throw Error('Could not read current Squeegee job assignments.');
 const data=await r.json(),d=data?.data;
 if(data?.success!==true||!Array.isArray(d?.customers)||d.customers.length>500||typeof d.hasMore!=='boolean'||(d.page!==undefined&&d.page!==page)||d.hasMore&&!d.customers.length)throw Error('Unexpected Squeegee customer page.');
 const next=d.hasMore?id(d.pagedRequestId):null;
 if(d.hasMore&&(!next||token&&next!==token.toLowerCase()||page===45))throw Error('The current job list could not be scanned completely.');
 const assignments=[];let customersWithJobs=0;
 for(const c of d.customers){
  const customer=id(c);
  if(!customer||c.status==='inactive'||c.state==='inactive'||c._deleted||!Array.isArray(c.jobs)||c.jobs.length>500)continue;
  if(c.jobs.length)customersWithJobs++;
  for(const j of c.jobs){
   if(!j||j._deleted||j.isQuote||j.state==='inactive'||j.status==='inactive')continue;
   const job=id(j),a=id(j.jobGroup),b=id(j.jobGroupId);
   if(a&&b&&a!==b)continue;
   const group=a||b;
   if(job&&group)assignments.push({customerId:customer,jobId:job,groupId:group});
   if(assignments.length>10000)throw Error('The round lookup page is too large.');
  }
 }
 return {assignments,customers:d.customers.length,customersWithJobs,hasMore:d.hasMore,pagedRequestId:next};
}
