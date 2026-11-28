-- Apply ONLY to a new, dedicated Supabase project for booking-widget-saas.
-- Neither NI Bin Guy nor any existing project is involved.
create extension if not exists pgcrypto;

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  public_id uuid not null unique default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists businesses_owner_idx on public.businesses (owner_id);

create table if not exists public.form_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  settings jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.subscriptions (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  status text not null default 'incomplete'
    check (status in ('incomplete', 'active', 'trialing', 'past_due', 'unpaid', 'canceled', 'paused')),
  paid_through_at timestamptz,
  trial_ends_at timestamptz,
  grace_until timestamptz,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  updated_at timestamptz not null default now()
);

-- Server-side AES-GCM ciphertext only, never plaintext Squeegee API keys.
create table if not exists public.integration_credentials (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  cipher_text text not null,
  iv text not null,
  verified_at timestamptz,
  verification_status text not null default 'untested'
    check (verification_status in ('untested', 'verified', 'failed')),
  updated_at timestamptz not null default now()
);

create table if not exists public.booking_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_ref uuid not null,
  state text not null check (state in ('processing', 'confirmed', 'failed')),
  payload jsonb not null,
  external_reference text,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(business_id, client_ref)
);
create index if not exists booking_requests_owner_lookup on public.booking_requests (business_id, created_at desc);

alter table public.businesses enable row level security;
alter table public.form_settings enable row level security;
alter table public.subscriptions enable row level security;
alter table public.integration_credentials enable row level security;
alter table public.booking_requests enable row level security;

-- Authenticated account owners have read-only visibility of their own records.
-- All writes, billing changes and credential storage require the checked server functions.
create policy "Owner reads businesses" on public.businesses for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "Owner reads form settings" on public.form_settings for select to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy "Owner reads booking history" on public.booking_requests for select to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));

revoke all on public.businesses, public.form_settings, public.subscriptions, public.integration_credentials, public.booking_requests
  from anon, authenticated;
grant select on public.businesses, public.form_settings, public.booking_requests to authenticated;
-- service_role bypasses RLS; protect its key in Netlify Functions environment variables only.

-- Single, permanent owner-supervised Squeegee test-job claim per business.
-- Do not clear these rows to retry an uncertain real Squeegee POST.
create table if not exists public.supervised_test_jobs (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  attempt_id uuid not null unique default gen_random_uuid(),
  service_id text not null,
  scheduled_date date not null, -- PROPOSED date for audit, NOT sent to Squeegee
  status text not null default 'reserved'
    check (status in ('reserved', 'post_attempted', 'verified', 'uncertain')),
  external_job_id text,
  failure_code text,
  created_at timestamptz not null default now(),
  attempted_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.supervised_test_jobs enable row level security;
revoke all on public.supervised_test_jobs from anon, authenticated;
