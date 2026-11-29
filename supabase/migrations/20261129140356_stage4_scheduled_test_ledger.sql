-- Owner-controlled scheduled Squeegee tests, isolated from production bookings.
create table public.scheduled_booking_tests (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 run_id uuid not null unique,
 credential_hash text not null check (credential_hash ~ '^[a-f0-9]{64}$'),
 property_hash text not null check (property_hash ~ '^[a-f0-9]{64}$'),
 customer_name text not null,
 customer_id text,
 state text not null check (state in ('customer_attempted','ready','customer_uncertain','job_attempted','job_visible','review','completed')),
 revision integer not null default 0 check (revision>=0),
 jobs jsonb not null check (jsonb_typeof(jobs)='array' and jsonb_array_length(jobs)=4),
 failure_code text,
 cleanup_confirmed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.scheduled_booking_tests enable row level security;
revoke all on public.scheduled_booking_tests from public,anon,authenticated;
grant select,insert,update on public.scheduled_booking_tests to service_role;
-- One run per tenant, permanently. A lost response or uncertain POST is never retried.
