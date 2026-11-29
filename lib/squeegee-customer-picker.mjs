import { propertyKey, ukPostcode } from './customer-match.mjs';

const API = 'https://api02.sqgee.com/api/v3/public/customers';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function string(v, max=160) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function addressText(v) {
  return typeof v === 'string' ? string(v, 200)
    : v && typeof v === 'object' ?
      string(v.addressDescription || v.text || v.formattedAddress || v.fullAddress, 200) : '';
}
/**
 * Owner-only, private, read-only search through the connected Squeegee
 * customer's paginated account list. Return no results on an incomplete scan:
 * a partial list must never be represented as all the matching customers.
 * Records are neither cached nor persisted. Only active, usable records are
 * returned to populate the business owner's selection form.
 */
export async function searchSqueegeeCustomers(apiKey, query, request=fetch, opts={}) {
  const q = string(query, 65).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
  if (q.length < 3 || q.length > 60 || !apiKey) {
    throw new Error('Enter at least three characters of a customer name, address or postcode.');
  }
  const pageLimit = Math.min(Math.max(1,opts.maxPages || 45),45);
  const maxMatches = 20;
  const deadline = Date.now() + (opts.timeoutMs || 34000);
  let pagingId=null;
  const results = [];
  const found = new Set();
  let pagesScanned=0;
  let moreMatches=false;
  for(let page=1;page<=pageLimit;page++){
    const timeLeft=deadline-Date.now();
    if(timeLeft<700) throw new Error('Customer search timed out. Use a more specific search.');
    const url=new URL(API);
    url.searchParams.set('page',String(page));
    if(pagingId)url.searchParams.set('pagedRequestId',pagingId);
    let response;
    try{
      response=await request(url.href,{
        method:'GET',
        headers:{Authorization:'Bearer '+apiKey.trim(),Accept:'application/json'},
        redirect:'error',cache:'no-store',
        signal:AbortSignal.timeout(Math.min(timeLeft,8000))
      });
    }catch{throw new Error('Unable to load customer list. Try again.');}
    if(response.status===401||response.status===403)throw new Error('The Squeegee key cannot list customers.');
    if(!response.ok)throw new Error('Squeegee customer search is temporarily unavailable.');
    let json;
    try{json=await response.json();}catch{throw new Error('Unexpected Squeegee customer response.');}
    const data=json?.data;
    if(json?.success!==true||!data||!Array.isArray(data.customers)||
       typeof data.hasMore!=='boolean'||data.customers.length>500||
       (data.page!==undefined&&data.page!==page)||
       (data.hasMore&&data.customers.length===0)){
      throw new Error('The Squeegee customer listing is incomplete.');
    }
    for(const row of data.customers){
      if(!row||typeof row!=='object'||!UUID.test(row._id||'')||found.has(row._id))continue;
      const name=string(row.name,100);
      const address=addressText(row.address);
      const postcode=ukPostcode(address);
      const email=string(row.email,180);
      const phone=string(row.phoneNumber || row.phoneNumberOther,35);
      if(!name||!address||!postcode||!propertyKey(address,null)||
         (!email&&!phone) || !['active','enabled'].includes(string(row.status).toLowerCase()))continue;
      const haystack=(name+' '+address+' '+postcode+' '+email).toLowerCase().replace(/\s+/g,' ');
      if(!haystack.includes(q.replace(/\s/g,''))&&!haystack.includes(q))continue;
      found.add(row._id);
      if(results.length<maxMatches){
        results.push({id:row._id,name,address,postcode,email,phone});
      }else moreMatches=true;
    }
    pagesScanned=page;
    if(!data.hasMore) {
      results.sort((a,b)=>a.name.localeCompare(b.name)||a.postcode.localeCompare(b.postcode));
      return {results,pagesScanned,moreMatches};
    }
    const id=String(data.pagedRequestId||'');
    if(!UUID.test(id)||(pagingId&&pagingId!==id)){
      throw new Error('Squeegee customer search pagination failed.');
    }
    pagingId=id;
  }
  throw new Error('Squeegee has more pages than this search supports. Contact support.');
}
