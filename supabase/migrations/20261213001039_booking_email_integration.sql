-- Per-business encrypted credentials and durable notification outbox.
create table public.business_email_settings (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 revision uuid not null default gen_random_uuid(),
 settings jsonb not null check (jsonb_typeof(settings)='object'),
 cipher_text text, iv text,
 test_state text not null default 'untested' check (test_state in ('untested','attempted','accepted','failed','uncertain')),
 test_attempted_at timestamptz, test_id uuid, verified_at timestamptz,
 updated_at timestamptz not null default now(),
 check ((cipher_text is null)=(iv is null)),
 check (test_state<>'accepted' or (cipher_text is not null and verified_at is not null))
);
create table public.booking_email_deliveries (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null,
 booking_id uuid not null,
 config_revision uuid not null,
 kind text not null check (kind in ('customer','business','review')),
 state text not null default 'pending' check (state in ('pending','attempted','accepted','failed','uncertain','skipped')),
 provider_id text, failure_code text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(business_id,booking_id,kind),
 foreign key(business_id,booking_id) references public.booking_requests(business_id,id) on delete cascade,
 check(state<>'accepted' or provider_id is not null)
);
create index booking_email_pending_idx on public.booking_email_deliveries(business_id,created_at) where state='pending';
alter table public.business_email_settings enable row level security;
alter table public.booking_email_deliveries enable row level security;
revoke all on public.business_email_settings,public.booking_email_deliveries from public,anon,authenticated;
grant select,insert,update on public.business_email_settings,public.booking_email_deliveries to service_role;
create function public.enqueue_booking_emails() returns trigger language plpgsql security invoker set search_path='' as $$
declare cfg public.business_email_settings%rowtype;
begin
 if old.state<>'processing' or new.engine_mode is distinct from 'production' or new.state not in ('confirmed','failed') then return new; end if;
 select * into cfg from public.business_email_settings where business_id=new.business_id and test_state='accepted' and cipher_text is not null;
 if not found then return new; end if;
 if new.state='confirmed' then
  if cfg.settings->'customerEnabled'='true'::jsonb and nullif(new.payload->>'email','') is not null then
   insert into public.booking_email_deliveries(business_id,booking_id,config_revision,kind) values(new.business_id,new.id,cfg.revision,'customer') on conflict do nothing;
  end if;
  if cfg.settings->'businessEnabled'='true'::jsonb then
   insert into public.booking_email_deliveries(business_id,booking_id,config_revision,kind) values(new.business_id,new.id,cfg.revision,'business') on conflict do nothing;
  end if;
 elsif cfg.settings->'reviewEnabled'='true'::jsonb then
  insert into public.booking_email_deliveries(business_id,booking_id,config_revision,kind) values(new.business_id,new.id,cfg.revision,'review') on conflict do nothing;
 end if;
 return new;
end; $$;
revoke all on function public.enqueue_booking_emails() from public,anon,authenticated;
grant execute on function public.enqueue_booking_emails() to service_role;
create trigger booking_email_enqueue after update of state on public.booking_requests for each row when (old.state is distinct from new.state) execute function public.enqueue_booking_emails();
