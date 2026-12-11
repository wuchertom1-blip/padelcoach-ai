-- Phase 5: WhatsApp (Cloud API). Student booking agent in private chats, groups and weekly
-- announcements, template reminders, the coach's style profile learnt from his history, voice notes.

-- The coach's WhatsApp number and Instagram account live in integrations (tokens encrypted at rest).
alter table public.integrations drop constraint integrations_provider_check;
alter table public.integrations add constraint integrations_provider_check
  check (provider in ('google_calendar', 'whatsapp', 'instagram'));
-- Provider-side id used to route webhooks (WhatsApp phone_number_id, Instagram user id).
alter table public.integrations add column external_id text;
create unique index integrations_external on public.integrations (provider, external_id) where external_id is not null;
grant select (external_id) on public.integrations to authenticated;

alter table public.coaches
  -- draft: the agent writes a draft the coach validates (learning mode). auto: it answers by itself.
  add column wa_reply_mode text not null default 'draft' check (wa_reply_mode in ('draft', 'auto')),
  add column wa_voice_reply text not null default 'when_voice' check (wa_voice_reply in ('never', 'always', 'when_voice')),
  -- Validation rate above which the app suggests switching to automatic answers.
  add column wa_auto_threshold numeric(3, 2) not null default 0.90,
  -- The coach's own phone (E.164 digits): his messages to the assistant number drive the coach chat.
  add column wa_owner_phone text,
  -- ElevenLabs voice for spoken answers. A cloned voice needs explicit consent (wa_voice_clone_consent_at).
  add column wa_voice_id text,
  add column wa_voice_clone_consent_at timestamptz,
  -- Style profile learnt from the history (see packages/core/src/whatsapp.ts), editable by the coach.
  add column style_profile jsonb,
  -- Raw imported messages are deleted after this many days (only pairs and the profile are kept).
  add column history_retention_days int not null default 7 check (history_retention_days between 0 and 90);

-- One conversation per student phone and coach.
create table public.wa_conversations (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  wa_id text not null,
  student_id uuid references public.students (id) on delete set null,
  name text not null default '',
  -- Customer service window: free-form messages allowed for 24 h after the last inbound message.
  last_inbound_at timestamptz,
  last_message_at timestamptz not null default now(),
  -- Escalated to the coach: the agent stays silent until the coach answers or clears it.
  escalated_at timestamptz,
  escalation_reason text,
  unread int not null default 0,
  -- A slot the student picked before we knew his name (booked once he gives it).
  pending jsonb,
  created_at timestamptz not null default now(),
  unique (coach_id, wa_id)
);
create index wa_conversations_recent on public.wa_conversations (coach_id, last_message_at desc);

create table public.wa_messages (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  conversation_id uuid not null references public.wa_conversations (id) on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  kind text not null default 'text' check (kind in ('text', 'audio', 'reply', 'list', 'buttons', 'template')),
  text text not null default '',
  -- Rows of an interactive list / buttons sent, or the id of the row the student picked.
  payload jsonb,
  via_voice boolean not null default false,
  -- out: draft (waiting for the coach) → sent | rejected. edited = sent after a correction.
  status text not null default 'sent' check (status in ('received', 'draft', 'sent', 'edited', 'rejected', 'failed')),
  author text not null default 'agent' check (author in ('student', 'agent', 'coach', 'system')),
  provider_id text,
  original_text text,
  created_at timestamptz not null default now()
);
create index wa_messages_conversation on public.wa_messages (conversation_id, created_at);
create index wa_messages_drafts on public.wa_messages (coach_id, created_at) where status = 'draft';
create unique index wa_messages_provider on public.wa_messages (coach_id, provider_id) where provider_id is not null and direction = 'in';

create table public.wa_groups (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  center_id uuid references public.centers (id) on delete set null,
  group_id text not null,
  subject text not null,
  invite_link text,
  pinned_message_id text,
  created_at timestamptz not null default now(),
  unique (coach_id, group_id)
);

-- "Every Sunday at 18:00, post next week's free slots in group X."
create table public.broadcast_rules (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  channel text not null default 'whatsapp_group' check (channel in ('whatsapp_group', 'instagram_story', 'instagram_post')),
  wa_group_id uuid references public.wa_groups (id) on delete cascade,
  center_id uuid references public.centers (id) on delete cascade,
  session_type_id uuid references public.session_types (id) on delete set null,
  weekday int not null check (weekday between 1 and 7),
  time time not null,
  horizon_days int not null default 7 check (horizon_days between 1 and 14),
  require_approval boolean not null default true,
  skip_if_empty boolean not null default true,
  -- Follow-up (e.g. Wednesday) if slots are still free.
  followup_weekday int check (followup_weekday between 1 and 7),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.broadcasts (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  rule_id uuid references public.broadcast_rules (id) on delete set null,
  channel text not null,
  target text not null default '',
  -- Rule occurrence (dedupe) or null for a one-off.
  occurrence text,
  text text not null default '',
  media_url text,
  status text not null default 'proposed' check (status in ('proposed', 'sent', 'cancelled', 'skipped', 'failed')),
  error text,
  provider_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (rule_id, occurrence)
);
create index broadcasts_coach on public.broadcasts (coach_id, created_at desc);

-- Few-shot library: real student questions and the coach's answers.
create table public.style_examples (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  question text not null,
  answer text not null,
  source text not null check (source in ('import', 'coexistence', 'live')),
  created_at timestamptz not null default now()
);
create index style_examples_coach on public.style_examples (coach_id, created_at desc);

-- Raw history waiting for analysis (coexistence sync arrives in chunks). Purged after history_retention_days.
create table public.history_messages (
  id bigint generated always as identity primary key,
  coach_id uuid not null references public.coaches (id) on delete cascade,
  thread text not null,
  from_coach boolean not null,
  text text not null,
  at timestamptz not null,
  created_at timestamptz not null default now()
);
create index history_messages_coach on public.history_messages (coach_id, thread, at);

create table public.history_imports (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  source text not null check (source in ('import', 'coexistence')),
  messages int not null default 0,
  pairs int not null default 0,
  -- The coach confirmed he informed his students (GDPR).
  consent_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.outbound_messages drop constraint outbound_messages_channel_check;
alter table public.outbound_messages add constraint outbound_messages_channel_check
  check (channel in ('email', 'whatsapp', 'push', 'instagram'));

alter table public.wa_conversations enable row level security;
alter table public.wa_messages enable row level security;
alter table public.wa_groups enable row level security;
alter table public.broadcast_rules enable row level security;
alter table public.broadcasts enable row level security;
alter table public.style_examples enable row level security;
alter table public.history_messages enable row level security;
alter table public.history_imports enable row level security;

create policy wa_conversations_tenant on public.wa_conversations for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy wa_messages_tenant on public.wa_messages for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy wa_groups_tenant on public.wa_groups for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy broadcast_rules_tenant on public.broadcast_rules for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy broadcasts_tenant on public.broadcasts for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy style_examples_tenant on public.style_examples for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy history_imports_tenant on public.history_imports for select to authenticated
  using (coach_id in (select public.my_coach_ids()));
-- history_messages: API only (service connection), never readable by clients.

grant select, insert, update, delete on public.wa_conversations, public.wa_messages, public.wa_groups,
  public.broadcast_rules, public.broadcasts, public.style_examples to authenticated, service_role;
grant select on public.history_imports to authenticated;
grant select, insert, update, delete on public.history_imports, public.history_messages to service_role;
