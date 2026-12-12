import { UUID } from '../../lib/production-engine.mjs';
import { connectorReady } from '../../lib/squeegee.mjs';
import { submitProductionBooking } from '../../lib/production-runtime.mjs';
import { getPublicBusiness,readJSON,response } from '../../lib/server.mjs';

export default async req=>{
  try{
    const body=await readJSON(req);
    if(!UUID.test(body?.widgetId||'')||!UUID.test(body?.clientRef||''))return response({error:'Invalid request'},400);
    // This is intentionally before any reservation or Squeegee call.
    if(!connectorReady)return response({error:'Bookings are currently unavailable'},403);
    const tenant=await getPublicBusiness(body.widgetId);
    if(!tenant)return response({error:'Form not found'},404);
    if(!tenant.connected)return response({error:'Bookings are currently unavailable'},403);
    const result=await submitProductionBooking(tenant.business.id,body.booking,body.clientRef);
    if(result.status==='confirmed'||(result.status==='duplicate'&&result.state==='confirmed'))
      return response({ok:true,reference:result.reference,scheduleStatus:result.scheduleStatus==='verified'?'verified':'requested'});
    if(result.status==='review'||(result.status==='duplicate'&&result.state==='failed'))
      return response({error:'Your booking needs review. Contact the business with reference '+result.reference+'. Do not resubmit.',reference:result.reference},202);
    if(result.status==='held')return response({error:'Bookings are currently unavailable'},403);
    return response({error:'This booking is already reserved or needs review. Please contact the business.'},409);
  }catch{
    // Never log the submitted booking, upstream body or credentials.
    return response({error:'We could not confirm your booking. Please contact the business; do not repeat the booking.'},503);
  }
};
export const config={path:'/api/submit-booking',method:'POST',rateLimit:{action:'rate_limit',aggregateBy:'ip',windowSize:60,windowLimit:20}};
