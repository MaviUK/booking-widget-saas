import { getPublicBusiness, errorResponse } from '../../lib/server.mjs';

export default async (req) => {
  try {
    const params = new URL(req.url).searchParams;
    const id = params.get('id');
    const tenant = await getPublicBusiness(id);
    if (!tenant) return new Response('Booking form not found', { status: 404 });
    // Browser-enforced anti-leeching control: only authorised customer sites may frame.
    const allowed = tenant.settings.allowedOrigins || [];
    const frameAncestors = params.get('preview')==='1' ? "'self'" : ["'self'", ...allowed].join(' ');
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Book online</title><link rel="stylesheet" href="/assets/widget.css?v=simple-booking-20261212"></head>' +
      '<body><main id="booking-root"></main>' +
      '<script type="module" src="/assets/widget.js?v=backup-rounds-20261213"></script></body></html>';
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': 'frame-ancestors ' + frameAncestors,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      }
    });
  } catch (error) { return errorResponse(error); }
};
export const config = { path: '/api/widget-frame', method: 'GET' };
