# Booking Widget SaaS

An independent, multi-tenant booking form platform for businesses using Squeegee. This project is **not connected to NI Bin Guy**.

## Status
Foundation in development. Stripe billing, a production Squeegee connector, and production database deployment are intentionally **not enabled** yet.

## Design goals
- Each business has a private account and customisable services, form colours, coverage and contact requirements.
- A copy-and-paste script embeds the form on an approved business website.
- All Squeegee credentials stay on the server, encrypted at rest; no keys in the browser or GitHub.
- Subscription entitlement is checked **on the server before every booking** (including after a cancelled subscription).
- Booking completion is only shown when Squeegee confirms creation; failure states never imply success.
- Tenant isolation is enforced with both application checks and Supabase RLS.

## Setup
1. Deploy as a separate Netlify site (do not attach the NI Bin Guy site). The build runs `npm run build` and publishes only `dist/`, never backend source or SQL.
2. Create a **separate Supabase project**, then apply `supabase/schema.sql`.
3. Set Netlify Functions environment variables:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server only)
   - `BOOKING_ENCRYPTION_KEY` (32 random bytes, base64; server only)
4. Configure Supabase Auth site URL and redirect to `https://<new-site>/dashboard.html`.
5. Visit `/dashboard.html` to register a business and customise its form.
6. Add its production Squeegee API credentials and verify the live adapter *before* enabling real bookings.
7. Connect a **new** Stripe account later; the subscription ledger and fail-closed checks are already designed for it.

### Important
The connected Squeegee API has limited public technical documentation. The production adapter will remain deliberately fail-closed until the actual customer/job API contract has been verified with a test account. A copied script must never be described as fully operational before this step.

The repository is currently public: do not commit passwords, API keys, customer data, or Stripe secrets.
