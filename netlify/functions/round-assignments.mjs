import {db,decrypt,getUser,getOwnerBusiness,readJSON,response} from '../../lib/server.mjs';
import {validAssignmentPage,readRoundAssignmentPage} from '../../lib/squeegee-round-assignments.mjs';
export default async req=>{
 try{
  const user=await getUser(req);if(!user)return response({error:'Sign in as the business owner.'},401);
  const b=await readJSON(req,2000);
  if(!validAssignmentPage(b.page,b.pagedRequestId??null))return response({error:'Invalid round lookup page.'},400);
  const business=await getOwnerBusiness(b.businessId,user.id);if(!business)return response({error:'Business not found.'},404);
  const rows=await db('/integration_credentials?business_id=eq.'+business.id+'&select=cipher_text,iv,verification_status');
  if(rows?.length!==1||rows[0].verification_status!=='verified')return response({error:'Verify your Squeegee connection first.'},422);
  const result=await readRoundAssignmentPage(await decrypt(rows[0]),b.page,b.pagedRequestId??null);
  return response(result);
 }catch(e){
  const safe=new Set(['Squeegee is rate-limiting the read-only round lookup. Try again later.','The saved API key must have permission to list Squeegee customers.','Could not read current Squeegee job assignments.','Unexpected Squeegee customer page.','The current job list could not be scanned completely.','The round lookup page is too large.']);
  return response({error:safe.has(e?.message)?e.message:'Current Squeegee round lookup unavailable.'},422);
 }
};
export const config={path:'/api/round-assignments',method:'POST',rateLimit:{action:'rate_limit',aggregateBy:'ip',windowSize:60,windowLimit:60}};
