-- BookingKit Stage 4: additive, server-only production ledger.
alter table public.booking_requests add column if not exists engine_mode text;
alter table public.booking_requests add column if not exists booking_fingerprint text;
alter table public.booking_requests add column if not exists property_key text;
alter table public.booking_requests add column if not exists identity_keys text[] not null default '{}';
alter table public.booking_requests add column if not exists customer_state text not null default 'pending';
alter table public.booking_requests add column if not exists external_customer_id text;
alter table public.booking_requests add constraint booking_requests_engine_mode_check check (engine_mode is null or engine_mode in ('production'));
alter table public.booking_requests add constraint booking_requests_customer_state_check check (customer_state in ('pending','attempted','matched','created','held','uncertain'));
alter table public.booking_requests add constraint booking_requests_tenant_id_unique unique (business_id,id);
create unique index booking_requests_fingerprint_unique on public.booking_requests(business_id,booking_fingerprint) where engine_mode='production';
create index booking_requests_property_lookup on public.booking_requests(business_id,property_key) where engine_mode='production';

create table public.production_booking_controls (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  automatic_enabled boolean not null default false,
  verified_config_hash text,
  verified_at timestamptz,
  updated_at timestamptz not null default now(),
  check (not automatic_enabled or (verified_config_hash is not null and verified_at is not null))
);
create table public.production_booking_jobs (
  business_id uuid not null,
  booking_id uuid not null,
  ordinal integer not null check (ordinal between 1 and 100),
  plan jsonb not null,
  state text not null default 'pending' check (state in ('pending','attempted','verified','uncertain','held')),
  external_job_id text,
  failure_code text,
  updated_at timestamptz not null default now(),
  primary key (business_id,booking_id,ordinal),
  foreign key (business_id,booking_id) references public.booking_requests(business_id,id) on delete cascade,
  check (state <> 'verified' or external_job_id is not null)
);
create unique index production_booking_job_external_unique on public.production_booking_jobs(business_id,external_job_id) where external_job_id is not null;
alter table public.production_booking_controls enable row level security;
alter table public.production_booking_jobs enable row level security;
revoke all on public.production_booking_controls,public.production_booking_jobs from public,anon,authenticated;
grant select,insert,update on public.production_booking_controls,public.production_booking_jobs to service_role;

-- One transaction reserves a booking and all individual bins, BEFORE any Squeegee write.
-- Only service_role can execute; caller must already resolve/authorise the tenant.
create function public.reserve_production_booking(p_business uuid,p_client uuid,p_hash text,p_property text,p_identity text[],p_payload jsonb,p_jobs jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare existing public.booking_requests%rowtype; new_id uuid; job jsonb; n int := 0;
begin
  if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or p_property is null or p_identity is null or jsonb_typeof(p_jobs) is distinct from 'array' or jsonb_array_length(p_jobs) not between 1 and 100 then raise exception 'invalid booking plan'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text, 0));
  select * into existing from public.booking_requests where business_id=p_business and client_ref=p_client;
  if found then
    return jsonb_build_object('kind',case when existing.booking_fingerprint=p_hash then 'duplicate' else 'conflict' end,'id',existing.id,'state',existing.state);
  end if;
  select * into existing from public.booking_requests where business_id=p_business and engine_mode='production' and booking_fingerprint=p_hash;
  if found then return jsonb_build_object('kind','duplicate','id',existing.id,'state',existing.state); end if;
  -- A concurrent booking may be creating a customer. Serialize per business;
  -- unresolved writes additionally block the same property or contact identity.
  if exists(select 1 from public.booking_requests where business_id=p_business and engine_mode='production' and
    (state='processing' or (state='failed' and (customer_state='uncertain' or failure_code in ('job_uncertain','customer_uncertain','partial_success','ledger_uncertain')) and (property_key=p_property or identity_keys && p_identity)))) then
    return jsonb_build_object('kind','busy_or_review');
  end if;
  insert into public.booking_requests(business_id,client_ref,state,payload,engine_mode,booking_fingerprint,property_key,identity_keys)
    values(p_business,p_client,'processing',p_payload,'production',p_hash,p_property,p_identity) returning id into new_id;
  for job in select value from jsonb_array_elements(p_jobs) loop
    n := n+1;
    insert into public.production_booking_jobs(business_id,booking_id,ordinal,plan) values(p_business,new_id,n,job);
  end loop;
  return jsonb_build_object('kind','reserved','id',new_id,'state','processing');
end; $$;
revoke all on function public.reserve_production_booking(uuid,uuid,text,text,text[],jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.reserve_production_booking(uuid,uuid,text,text,text[],jsonb,jsonb) to service_role;
