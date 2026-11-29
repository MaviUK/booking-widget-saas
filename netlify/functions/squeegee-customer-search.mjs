import { getUser, getOwnerBusiness, db, decrypt, readJSON, response } from '../../lib/server.mjs';
import { searchSqueegeeCustomers } from '../../lib/squeegee-customer-picker.mjs';

/**
 * Signed-in business owner: read-only, bounded customer search.
 * Uses only that business's encrypted Squeegee API credential.
 * The response is intentionally private, minimal and never cached.
 */
export default async function handler(req){
  try{
    if(req.method!=='POST')return response({error:'Method not allowed'},405);
    const user=await getUser(req);
    if(!user)return response({error:'Sign in to search customers.'},401);
    let body;
    try{body=await readJSON(req,600);}catch{return response({error:'Invalid search request.'},400);}
    const business=await getOwnerBusiness(body?.businessId,user.id);
    if(!business)return response({error:'Business not found.'},404);
    const credentials=await db('/integration_credentials?business_id=eq.'+business.id+
      '&select=cipher_text,iv,verification_status');
    if(!credentials?.length||credentials[0].verification_status!=='verified'){
      return response({error:'Test the Squeegee connection first.'},422);
    }
    const query=typeof body?.query==='string'?body.query.trim():'';
    if(query.length<3||query.length>60){
      return response({error:'Search for at least three characters of a name or postcode.'},400);
    }
    const key=await decrypt(credentials[0]);
    const result=await searchSqueegeeCustomers(key,query);
    return response(result);
  }catch(error){
    // Never log customer details, account data, or credentials.
    return response({error:typeof error?.message==='string'?
      error.message:'Squeegee customer search is unavailable.'},422);
  }
}
export const config={
  path:'/api/squeegee-customer-search',
  method:'POST',
  rateLimit:{action:'rate_limit',aggregateBy:'ip',windowSize:60,windowLimit:5}
};
