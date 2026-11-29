import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSqueegeeCustomers } from '../lib/squeegee-customer-picker.mjs';

const pageId='11111111-1111-4111-8111-111111111111';
const a={ _id:'22222222-2222-4222-8222-222222222222',name:'Example Person',
  status:'active',address:{addressDescription:'78 Example Road, Bangor, BT20 5NF'},
  email:'example@test.invalid',phoneNumber:'07700123456' };
const b={_id:'33333333-3333-4333-8333-333333333333',name:'Another Customer',
  status:'active',address:{addressDescription:'12 Another Street, Belfast BT1 1AA'},
  email:'another@test.invalid'};
function paged(rowsByPage) {
  const calls=[];
  return {calls,fetch:async(url,opts)=>{
    const u=new URL(url);
    assert.equal(u.pathname,'/api/v3/public/customers');
    assert.equal(opts.method,'GET');
    assert.equal(opts.headers.Authorization,'Bearer secret');
    const p=Number(u.searchParams.get('page'));
    calls.push(p);
    const rows=rowsByPage[p-1];
    if(!rows)throw Error('Unexpected page');
    return {ok:true,status:200,json:async()=>({
      success:true,data:{customers:rows,hasMore:p<rowsByPage.length,
        page:p,pagedRequestId:pageId}
    })};
  }};
}
test('owner customer picker reads all pages and filters results',async()=>{
  const q=paged([[b],[a]]);
  const data=await searchSqueegeeCustomers('secret','Example',q.fetch);
  assert.deepEqual(q.calls,[1,2]);
  assert.equal(data.pagesScanned,2);
  assert.equal(data.results.length,1);
  assert.equal(data.results[0].id,a._id);
  assert.equal(data.results[0].name,'Example Person');
  assert.equal(data.results[0].postcode,'BT205NF');
  assert.equal(data.results[0].email,'example@test.invalid');
});
test('postcode lookup works with or without a space',async()=>{
  const q=paged([[a]]);
  const result=await searchSqueegeeCustomers('secret','BT20 5NF',q.fetch);
  assert.equal(result.results.length,1);
});
test('inactive, malformed and uncontactable records are excluded',async()=>{
  const q=paged([[null,{...a,status:'inactive'},{...b,email:'',phoneNumber:''}]]);
  const r=await searchSqueegeeCustomers('secret','Customer',q.fetch);
  assert.deepEqual(r.results,[]);
});
test('a partial scan cannot impersonate a complete customer list',async()=>{
  const q=paged([[b],[a]]);
  await assert.rejects(searchSqueegeeCustomers('secret','Example',q.fetch,{
    maxPages:1
  }),/more pages/);
  assert.deepEqual(q.calls,[1]);
});
test('no customer data returned on invalid upstream shape',async()=>{
  await assert.rejects(searchSqueegeeCustomers('secret','Example',async()=>({
    ok:true,status:200,json:async()=>({success:true,data:{customers:[a],hasMore:'unknown',page:1}})
  })),/incomplete/);
});
test('must have a specific search query',async()=>{
  await assert.rejects(searchSqueegeeCustomers('secret','x',()=>{throw Error('should never run');}),/three characters/);
});
