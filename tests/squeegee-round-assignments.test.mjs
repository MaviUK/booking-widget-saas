import test from 'node:test';
import assert from 'node:assert/strict';
import {readRoundAssignmentPage,validAssignmentPage} from '../lib/squeegee-round-assignments.mjs';
import endpoint from '../netlify/functions/round-assignments.mjs';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const json=data=>new Response(JSON.stringify({success:true,data}));
test('round lookup GET projects only current customer/job/group IDs and validates pagination',async()=>{
 const result=await readRoundAssignmentPage('synthetic',2,id(9),{request:async(url,opts)=>{
  assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(new URL(url).searchParams.get('pagedRequestId'),id(9));
  return json({page:2,hasMore:false,customers:[{_id:id(1),name:'PRIVATE',email:'secret@example.invalid',jobs:[{_id:id(2),jobGroup:{_id:id(3)},notes:'PRIVATE'},{_id:id(4),jobGroupId:id(5),state:'inactive'}]}]});
 }});
 assert.deepEqual(result.assignments,[{customerId:id(1),jobId:id(2),groupId:id(3)}]);
 assert.ok(!JSON.stringify(result).includes('PRIVATE'));assert.ok(!JSON.stringify(result).includes('@'));
 assert.equal(validAssignmentPage(2,null),false);assert.equal(validAssignmentPage(46,id(9)),false);
 await assert.rejects(()=>readRoundAssignmentPage('synthetic',2,id(9),{request:async()=>json({page:2,hasMore:true,pagedRequestId:id(8),customers:[{_id:id(1)}]})}));
});
test('unauthenticated callers cannot read round assignments',async()=>{
 const r=await endpoint(new Request('https://example.invalid/api/round-assignments',{method:'POST',body:JSON.stringify({businessId:id(1),page:1})}));
 assert.equal(r.status,401);
});
