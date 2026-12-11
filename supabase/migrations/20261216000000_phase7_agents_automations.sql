-- Phase 7: custom agents (name, tone, instructions, allowed tools, channels) and the generic
-- trigger → condition → action automation engine, with its run journal.

create table public.custom_agents (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  template_key text,
  address text not null default 'tu' check (address in ('tu', 'vous')),
  emojis boolean not null default true,
  instructions text not null default '' check (length(instructions) <= 4000),
  tools text[] not null default '{}',
  channels text[] not null default '{app}' check (channels <@ array['app', 'whatsapp', 'instagram_dm']::text[]),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index custom_agents_coach on public.custom_agents (coach_id);

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  template_key text,
  -- {"type": "lesson_ended" | "student_inactive" | "nth_lesson" | "weekly", ...params}
  trigger jsonb not null,
  -- [{"field": "student.whatsappConsent", "op": "eq", "value": true}, ...]
  conditions jsonb not null default '[]'::jsonb,
  -- {"type": "message_student" | "notify_coach" | "weekly_recap", ...params}
  action jsonb not null,
  require_approval boolean not null default false,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index automations_coach on public.automations (coach_id);

create table public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null references public.automations (id) on delete cascade,
  coach_id uuid not null references public.coaches (id) on delete cascade,
  -- One run per automation and event (lesson + student, inactivity period, week…).
  dedupe_key text not null unique,
  student_id uuid references public.students (id) on delete set null,
  lesson_id uuid references public.lessons (id) on delete set null,
  status text not null check (status in ('done', 'proposed', 'skipped', 'failed', 'cancelled')),
  channel text,
  preview text not null default '',
  error text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index automation_runs_coach on public.automation_runs (coach_id, created_at desc);

-- Link to the coach's Google reviews page (review request after the 3rd lesson).
alter table public.coaches add column review_url text check (review_url is null or review_url ~ '^https://');

alter table public.ai_messages drop constraint ai_messages_agent_check;
alter table public.ai_messages add constraint ai_messages_agent_check
  check (agent in ('orchestrator', 'planning', 'coach', 'admin', 'communication', 'automation', 'custom'));
alter table public.ai_actions drop constraint ai_actions_agent_check;
alter table public.ai_actions add constraint ai_actions_agent_check
  check (agent in ('planning', 'coach', 'admin', 'communication', 'automation', 'custom'));
alter table public.ai_conversations add column custom_agent_id uuid references public.custom_agents (id) on delete set null;

alter table public.custom_agents enable row level security;
alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;
create policy custom_agents_coach on public.custom_agents for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy automations_coach on public.automations for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy automation_runs_coach on public.automation_runs for select to authenticated
  using (coach_id in (select public.my_coach_ids()));
grant select, insert, update, delete on public.custom_agents, public.automations to authenticated;
grant select on public.automation_runs to authenticated;
grant select, insert, update, delete on public.custom_agents, public.automations, public.automation_runs to service_role;
