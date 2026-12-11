-- Phase 6: Instagram (free-slots visuals, story / post publishing, recurring rules),
-- court booking by level per center (club provided, club notified, Playtomic assistance), communication agent.

alter table public.coaches
  -- Colour of the coach's visuals (Instagram).
  add column brand_color text not null default '#22c55e' check (brand_color ~ '^#[0-9a-fA-F]{6}$'),
  add column instagram_caption text not null default '';

alter table public.centers
  add column court_mode text not null default 'playtomic_assist'
    check (court_mode in ('club_provided', 'notify_club', 'playtomic_assist', 'api')),
  -- Club page on Playtomic (opened by the "book the court" button).
  add column playtomic_url text,
  -- Alert the coach if the court is still not confirmed this many hours before the lesson.
  add column court_alert_hours int not null default 24 check (court_alert_hours between 1 and 168);
update public.centers set court_mode = case booking_platform when 'playtomic' then 'playtomic_assist' when 'other' then 'notify_club' else 'club_provided' end;

alter table public.lessons
  add column court_requested_at timestamptz,
  add column court_alerted_at timestamptz,
  add column court_reference text;

-- Generated images, served at /public/media/:id (Instagram downloads them from a public URL).
create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  kind text not null check (kind in ('story', 'post')),
  content_type text not null default 'image/png',
  bytes bytea not null,
  created_at timestamptz not null default now()
);
create index media_assets_coach on public.media_assets (coach_id, created_at desc);
alter table public.media_assets enable row level security;
-- API only (service connection): served publicly by id, never listed.
grant select, insert, update, delete on public.media_assets to service_role;

-- Communication agent (WhatsApp and Instagram announcements).
alter table public.ai_messages drop constraint ai_messages_agent_check;
alter table public.ai_messages add constraint ai_messages_agent_check
  check (agent in ('orchestrator', 'planning', 'coach', 'admin', 'communication', 'custom'));
alter table public.ai_actions drop constraint ai_actions_agent_check;
alter table public.ai_actions add constraint ai_actions_agent_check
  check (agent in ('planning', 'coach', 'admin', 'communication', 'custom'));
