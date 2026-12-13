import {connectorReady} from '../../lib/squeegee.mjs';
import {drainBookingEmailQueue} from '../../lib/booking-email-worker.mjs';
export default async ()=>{
 // Netlify runs scheduled functions on the published production deploy.
 // Until live booking integration is released, do not send queued messages.
 if(!connectorReady)return new Response(null,{status:204});
 try{await drainBookingEmailQueue();return new Response(null,{status:204});}
 catch{return new Response('Email queue temporarily unavailable',{status:503});}
};
export const config={schedule:'*/5 * * * *'};
