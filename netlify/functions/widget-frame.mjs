import { getPublicBusiness, errorResponse } from '../../lib/server.mjs';

export default async (req) => {
  try {
    const id = new URL(req.url).searchParams.get('id');
    const tenant = await getPublicBusiness(id);
    if (!tenant) return new Response('Booking form not found', { status: 404 });
    // Browser-enforced anti-leeching control: only authorised customer sites may frame.
    const allowed = tenant.settings.allowedOrigins || [];
    const frameAncestors = ["'self'", ...allowed].join(' ');
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Book online</title><link rel="stylesheet" href="/assets/widget.css?v=grouped-layout-20261129"></head>' +
      '<body><main id="booking-root"></main>' +
      '<script type="module" src="/assets/widget.js?v=grouped-layout-20261129"></script></body></html>';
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
