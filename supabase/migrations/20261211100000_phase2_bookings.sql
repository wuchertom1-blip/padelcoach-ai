-- PadelCoach AI · Phase 2 : réservation élèves, paiements, liste d'attente, rappels

-- ---------------------------------------------------------------------------
-- Coach settings for booking and payments
-- ---------------------------------------------------------------------------
alter table public.coaches
  add column cancel_free_hours int not null default 24 check (cancel_free_hours between 0 and 168),
  add column booking_hold_minutes int not null default 30 check (booking_hold_minutes between 30 and 1440),
  add column booking_horizon_days int not null default 30 check (booking_horizon_days between 1 and 180),
  add column reminders_enabled boolean not null default true,
  add column stripe_account_id text unique,
  add column stripe_charges_enabled boolean not null default false;

-- A student is found again by email when booking through the public link.
create unique index students_email_unique on public.students (lower(email)) where email is not null;

-- ---------------------------------------------------------------------------
-- Bookings: payment hold, cancellation details
-- ---------------------------------------------------------------------------
alter table public.bookings drop constraint bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status in ('pending_payment', 'booked', 'cancelled', 'attended', 'no_show'));
alter table public.bookings drop constraint bookings_payment_status_check;
alter table public.bookings add constraint bookings_payment_status_check
  check (payment_status in ('pending', 'paid', 'refunded', 'waived'));
alter table public.bookings
  add column hold_expires_at timestamptz,
  add column cancelled_at timestamptz,
  add column cancelled_by text check (cancelled_by in ('student', 'coach', 'system')),
  add column late_cancel boolean not null default false,
  add column source text not null default 'coach' check (source in ('coach', 'public_link', 'student_app', 'whatsapp', 'agent')),
  add column updated_at timestamptz not null default now();
create index bookings_hold on public.bookings (hold_expires_at) where status = 'pending_payment';
create index bookings_student on public.bookings (student_id);

alter table public.lessons
  add column created_by text not null default 'coach' check (created_by in ('coach', 'booking', 'agent')),
  add column cancel_reason text;

-- ---------------------------------------------------------------------------
-- Payments (online via Stripe Connect, or recorded on site by the coach)
-- ---------------------------------------------------------------------------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete set null,
  provider text not null check (provider in ('stripe', 'fake', 'cash', 'card_on_site', 'transfer')),
  amount_cents int not null check (amount_cents >= 0),
  platform_fee_cents int not null default 0 check (platform_fee_cents >= 0),
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed', 'expired', 'refunded')),
  checkout_id text unique,
  payment_intent_id text,
  checkout_url text,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index payments_booking on public.payments (booking_id);

-- ---------------------------------------------------------------------------
-- Waitlist: "tell me if something frees up on that day"
-- ---------------------------------------------------------------------------
create table public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  session_type_id uuid not null,
  center_id uuid,
  day date not null,
  status text not null default 'waiting' check (status in ('waiting', 'notified', 'booked', 'expired')),
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (session_type_id, coach_id) references public.session_types (id, coach_id) on delete cascade,
  foreign key (center_id, coach_id) references public.centers (id, coach_id) on delete cascade
);
create unique index waitlist_unique on public.waitlist_entries (student_id, session_type_id, coalesce(center_id, '00000000-0000-0000-0000-000000000000'::uuid), day);
create index waitlist_lookup on public.waitlist_entries (coach_id, day) where status = 'waiting';

-- ---------------------------------------------------------------------------
-- Outbound messages (emails now, WhatsApp later). Unique key = idempotent reminders.
-- ---------------------------------------------------------------------------
create table public.outbound_messages (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  channel text not null default 'email' check (channel in ('email', 'whatsapp', 'push')),
  kind text not null,
  dedupe_key text unique,
  recipient text not null,
  subject text not null default '',
  body text not null,
  status text not null default 'sent' check (status in ('sent', 'failed')),
  provider_id text,
  error text,
  created_at timestamptz not null default now()
);
create index outbound_coach_time on public.outbound_messages (coach_id, created_at desc);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.payments enable row level security;
alter table public.waitlist_entries enable row level security;
alter table public.outbound_messages enable row level security;

do $$
declare t text;
begin
  foreach t in array array['payments', 'waitlist_entries', 'outbound_messages'] loop
    execute format(
      'create policy %1$s_tenant on public.%1$s for all to authenticated
         using (coach_id in (select public.my_coach_ids()))
         with check (coach_id in (select public.my_coach_ids()))', t);
  end loop;
end $$;

-- Students (and parents) see their own bookings, the lessons they booked and their payments.
create or replace function public.my_student_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.students where profile_id = auth.uid() or parent_profile_id = auth.uid()
$$;
grant execute on function public.my_student_ids() to authenticated;

create policy bookings_student_read on public.bookings for select to authenticated
  using (student_id in (select public.my_student_ids()));
create policy lessons_student_read on public.lessons for select to authenticated
  using (id in (select lesson_id from public.bookings where student_id in (select public.my_student_ids())));
create policy payments_student_read on public.payments for select to authenticated
  using (booking_id in (select id from public.bookings where student_id in (select public.my_student_ids())));
create policy waitlist_student_read on public.waitlist_entries for select to authenticated
  using (student_id in (select public.my_student_ids()));

grant select, insert, update, delete on public.payments, public.waitlist_entries, public.outbound_messages to authenticated, service_role;
