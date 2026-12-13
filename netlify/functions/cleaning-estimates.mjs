import {getPublicBusiness,readJSON,response} from '../../lib/server.mjs';
import {estimateCleaningDates} from '../../lib/cleaning-estimates.mjs';
export default async req=>{
 if(req.method!=='POST')return response({error:'Method not allowed'},405);
 let body;
 try{body=await readJSON(req,5000);}catch{return response({error:'Invalid estimate request.'},400);}
 try{
  const tenant=await getPublicBusiness(body?.widgetId);
  if(!tenant)return response({error:'Form not found'},404);
  try{return response(estimateCleaningDates(tenant.settings,body));}
  catch{return response({error:'Check your selected area, services and collection dates.'},422);}
 }catch{return response({error:'Cleaning date estimate unavailable.'},503);}
};
export const config={path:'/api/cleaning-estimates',method:'POST',rateLimit:{action:'rate_limit',aggregateBy:'ip',windowSize:60,windowLimit:60}};
