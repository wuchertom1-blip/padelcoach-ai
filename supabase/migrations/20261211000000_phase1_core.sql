-- PadelCoach AI · Phase 1 : cœur coach
-- Multi-tenant strict: every coach-owned row carries coach_id and is protected by RLS.

create extension if not exists btree_gist;

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  phone text,
  locale text not null default 'fr' check (locale in ('fr', 'es', 'en')),
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), new.phone)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create table public.coaches (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles (id) on delete cascade,
  display_name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  timezone text not null default 'Europe/Paris',
  default_travel_minutes int not null default 30 check (default_travel_minutes between 0 and 240),
  min_notice_minutes int not null default 120 check (min_notice_minutes between 0 and 10080),
  vat_status text not null default 'franchise' check (vat_status in ('franchise', 'vat')),
  vat_rate_bp int check (vat_rate_bp between 0 and 10000),
  siret text,
  created_at timestamptz not null default now()
);

create table public.coach_members (
  coach_id uuid not null references public.coaches (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'assistant' check (role in ('assistant')),
  permissions jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (coach_id, profile_id)
);

-- Coaches the current user may act for (owner or assistant). SECURITY DEFINER avoids RLS recursion.
create or replace function public.my_coach_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.coaches where owner_id = auth.uid()
  union
  select coach_id from public.coach_members where profile_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------
-- Centers, courts, travel
-- ---------------------------------------------------------------------------
create table public.centers (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  name text not null,
  address text not null default '',
  court_count int not null default 1 check (court_count between 1 and 50),
  color text not null default '#22c55e' check (color ~ '^#[0-9a-fA-F]{6}$'),
  timezone text not null default 'Europe/Paris',
  booking_platform text not null default 'none' check (booking_platform in ('playtomic', 'other', 'none')),
  contact_email text,
  contact_phone text,
  contact_whatsapp text,
  payment_rule text not null default 'on_site' check (payment_rule in ('in_app', 'on_site', 'student_choice')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, coach_id)
);

create table public.courts (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null,
  center_id uuid not null,
  name text not null,
  foreign key (center_id, coach_id) references public.centers (id, coach_id) on delete cascade,
  unique (id, coach_id)
);

create table public.center_travel_times (
  coach_id uuid not null,
  center_a_id uuid not null,
  center_b_id uuid not null,
  minutes int not null check (minutes between 0 and 240),
  primary key (center_a_id, center_b_id),
  check (center_a_id < center_b_id),
  foreign key (center_a_id, coach_id) references public.centers (id, coach_id) on delete cascade,
  foreign key (center_b_id, coach_id) references public.centers (id, coach_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Session types and prices
-- ---------------------------------------------------------------------------
create table public.session_types (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  name text not null,
  duration_minutes int not null check (duration_minutes between 15 and 600),
  min_students int not null default 1 check (min_students between 1 and 20),
  max_students int not null default 1 check (max_students between 1 and 20),
  level text,
  description text not null default '',
  color text check (color ~ '^#[0-9a-fA-F]{6}$'),
  confirm_hours_before int not null default 24 check (confirm_hours_before between 0 and 168),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  check (max_students >= min_students),
  unique (id, coach_id)
);

create table public.session_prices (
  coach_id uuid not null,
  session_type_id uuid not null,
  center_id uuid not null,
  price_cents int not null check (price_cents >= 0),
  primary key (session_type_id, center_id),
  foreign key (session_type_id, coach_id) references public.session_types (id, coach_id) on delete cascade,
  foreign key (center_id, coach_id) references public.centers (id, coach_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Availability
-- ---------------------------------------------------------------------------
create table public.availability_rules (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null,
  center_id uuid not null,
  weekdays smallint[] not null check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[1,2,3,4,5,6,7]::smallint[]),
  start_time time not null,
  end_time time not null,
  valid_from date not null,
  valid_until date,
  interval_weeks int not null default 1 check (interval_weeks between 1 and 8),
  session_type_ids uuid[],
  created_at timestamptz not null default now(),
  check (end_time > start_time),
  check (valid_until is null or valid_until >= valid_from),
  foreign key (center_id, coach_id) references public.centers (id, coach_id) on delete cascade
);

create table public.availability_exceptions (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  kind text not null check (kind in ('closed', 'extra')),
  center_id uuid,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null default '',
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (kind = 'closed' or center_id is not null),
  foreign key (center_id, coach_id) references public.centers (id, coach_id) on delete cascade
);

-- Personal calendar events pulled from Google (later Outlook, iCloud). They only block time.
create table public.external_events (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  provider text not null check (provider in ('google', 'outlook', 'icloud', 'fake')),
  calendar_id text not null,
  external_id text not null,
  title text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (coach_id, provider, calendar_id, external_id),
  check (ends_at > starts_at)
);
create index external_events_range on public.external_events using gist (coach_id, tstzrange(starts_at, ends_at));

-- ---------------------------------------------------------------------------
-- Students, lessons, bookings (bookings are fully used from Phase 2)
-- ---------------------------------------------------------------------------
create table public.students (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles (id) on delete set null,
  parent_profile_id uuid references public.profiles (id) on delete set null,
  first_name text not null,
  last_name text not null default '',
  email text,
  phone text,
  level numeric(2, 1) check (level between 0 and 7),
  dominant_hand text check (dominant_hand in ('right', 'left')),
  side text check (side in ('drive', 'backhand', 'both')),
  created_at timestamptz not null default now()
);

create table public.coach_students (
  coach_id uuid not null references public.coaches (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  private_notes text not null default '',
  goals text not null default '',
  whatsapp_consent_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (coach_id, student_id)
);

create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null,
  center_id uuid not null,
  court_id uuid,
  session_type_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'confirmed', 'completed', 'cancelled')),
  court_status text not null default 'to_book' check (court_status in ('not_needed', 'to_book', 'requested', 'booked')),
  notes text not null default '',
  calendar_event_id text,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (id, coach_id),
  foreign key (coach_id) references public.coaches (id) on delete cascade,
  foreign key (center_id, coach_id) references public.centers (id, coach_id) on delete cascade,
  foreign key (session_type_id, coach_id) references public.session_types (id, coach_id) on delete cascade,
  foreign key (court_id, coach_id) references public.courts (id, coach_id) on delete set null (court_id),
  -- A coach can never be in two lessons at once, whatever the client does.
  exclude using gist (coach_id with =, tstzrange(starts_at, ends_at) with &&) where (status <> 'cancelled')
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null,
  lesson_id uuid not null,
  student_id uuid not null references public.students (id),
  status text not null default 'booked' check (status in ('booked', 'cancelled', 'attended', 'no_show')),
  payment_mode text not null default 'on_site' check (payment_mode in ('in_app', 'on_site')),
  payment_status text not null default 'pending' check (payment_status in ('pending', 'paid', 'refunded', 'waived')),
  price_cents int not null default 0 check (price_cents >= 0),
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  unique (lesson_id, student_id),
  foreign key (coach_id) references public.coaches (id) on delete cascade,
  foreign key (lesson_id, coach_id) references public.lessons (id, coach_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Integrations and audit
-- ---------------------------------------------------------------------------
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  provider text not null check (provider in ('google_calendar')),
  status text not null default 'connected' check (status in ('connected', 'error', 'revoked')),
  -- AES-256-GCM ciphertext, written only by the API with the service connection.
  encrypted_tokens text,
  sync_state jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (coach_id, provider)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  coach_id uuid not null references public.coaches (id) on delete cascade,
  actor_profile_id uuid references public.profiles (id) on delete set null,
  actor_kind text not null default 'human' check (actor_kind in ('human', 'agent', 'system')),
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_coach_time on public.audit_logs (coach_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.coaches enable row level security;
alter table public.coach_members enable row level security;
alter table public.centers enable row level security;
alter table public.courts enable row level security;
alter table public.center_travel_times enable row level security;
alter table public.session_types enable row level security;
alter table public.session_prices enable row level security;
alter table public.availability_rules enable row level security;
alter table public.availability_exceptions enable row level security;
alter table public.external_events enable row level security;
alter table public.students enable row level security;
alter table public.coach_students enable row level security;
alter table public.lessons enable row level security;
alter table public.bookings enable row level security;
alter table public.integrations enable row level security;
alter table public.audit_logs enable row level security;

create policy profiles_self on public.profiles for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- owner_id check first: INSERT … RETURNING must see the new row before my_coach_ids() can.
create policy coaches_select on public.coaches for select to authenticated
  using (owner_id = auth.uid() or id in (select public.my_coach_ids()));
create policy coaches_insert on public.coaches for insert to authenticated
  with check (owner_id = auth.uid());
create policy coaches_update on public.coaches for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy coach_members_owner on public.coach_members for all to authenticated
  using (coach_id in (select id from public.coaches where owner_id = auth.uid()))
  with check (coach_id in (select id from public.coaches where owner_id = auth.uid()));
create policy coach_members_self on public.coach_members for select to authenticated
  using (profile_id = auth.uid());

-- Same tenant policy for every coach-owned table.
do $$
declare t text;
begin
  foreach t in array array[
    'centers', 'courts', 'center_travel_times', 'session_types', 'session_prices',
    'availability_rules', 'availability_exceptions', 'external_events', 'coach_students',
    'lessons', 'bookings', 'audit_logs'
  ] loop
    execute format(
      'create policy %1$s_tenant on public.%1$s for all to authenticated
         using (coach_id in (select public.my_coach_ids()))
         with check (coach_id in (select public.my_coach_ids()))', t);
  end loop;
end $$;

-- Integrations: coaches see status only; tokens are never readable through the user role.
create policy integrations_tenant_read on public.integrations for select to authenticated
  using (coach_id in (select public.my_coach_ids()));

create policy students_read on public.students for select to authenticated
  using (
    profile_id = auth.uid()
    or parent_profile_id = auth.uid()
    or id in (select student_id from public.coach_students where coach_id in (select public.my_coach_ids()))
  );
create policy students_insert on public.students for insert to authenticated with check (true);
create policy students_update on public.students for update to authenticated
  using (id in (select student_id from public.coach_students where coach_id in (select public.my_coach_ids())))
  with check (true);

-- ---------------------------------------------------------------------------
-- Grants (Supabase grants these by default; explicit for plain PostgreSQL)
-- ---------------------------------------------------------------------------
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
revoke select, insert, update, delete on public.integrations from authenticated;
grant select (id, coach_id, provider, status, metadata, updated_at) on public.integrations to authenticated;
revoke all on public.integrations from anon;
grant execute on function public.my_coach_ids() to authenticated;
