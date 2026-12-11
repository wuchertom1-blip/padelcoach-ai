-- Phase 4: the coach's AI chat (orchestrator + planning, coaching and admin agents),
-- confirmation cards, audit of every AI action with undo, monthly LLM budget.

alter table public.coaches
  -- true: actions run without a confirmation card, except sensitive ones (messages and money).
  add column ai_auto_mode boolean not null default false,
  -- Monthly LLM spending cap, in US cents (the provider bills in dollars).
  add column ai_monthly_budget_cents int not null default 1000 check (ai_monthly_budget_cents between 0 and 100000),
  -- false: private notes about a student are never sent to the model.
  add column ai_share_private_notes boolean not null default false;

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  created_by uuid references public.profiles (id) on delete set null,
  title text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_conversations_coach on public.ai_conversations (coach_id, updated_at desc);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  agent text check (agent in ('orchestrator', 'planning', 'coach', 'admin')),
  text text not null default '',
  -- Rich elements shown under the message: mini agenda, student card, chart, payments, action cards.
  cards jsonb not null default '[]'::jsonb,
  via_voice boolean not null default false,
  created_at timestamptz not null default now()
);
create index ai_messages_conversation on public.ai_messages (conversation_id, created_at);

-- Audit journal of everything an agent proposed or did. Undo data is kept with the action.
create table public.ai_actions (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  conversation_id uuid references public.ai_conversations (id) on delete set null,
  message_id uuid references public.ai_messages (id) on delete set null,
  agent text not null check (agent in ('planning', 'coach', 'admin')),
  tool text not null,
  input jsonb not null,
  summary text not null,
  details jsonb not null default '[]'::jsonb,
  sensitive boolean not null default false,
  status text not null default 'proposed'
    check (status in ('proposed', 'executed', 'cancelled', 'failed', 'undone')),
  auto_executed boolean not null default false,
  result jsonb,
  undo jsonb,
  error text,
  decided_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  executed_at timestamptz,
  undone_at timestamptz
);
create index ai_actions_coach_time on public.ai_actions (coach_id, created_at desc);

-- One row per coach and month; written by the API with the service connection.
create table public.ai_usage (
  coach_id uuid not null references public.coaches (id) on delete cascade,
  month date not null,
  requests int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_micros bigint not null default 0,
  primary key (coach_id, month)
);

alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_actions enable row level security;
alter table public.ai_usage enable row level security;

create policy ai_conversations_tenant on public.ai_conversations for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy ai_messages_tenant on public.ai_messages for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy ai_actions_tenant on public.ai_actions for all to authenticated
  using (coach_id in (select public.my_coach_ids())) with check (coach_id in (select public.my_coach_ids()));
create policy ai_usage_read on public.ai_usage for select to authenticated
  using (coach_id in (select public.my_coach_ids()));

grant select, insert, update, delete on public.ai_conversations, public.ai_messages, public.ai_actions to authenticated, service_role;
grant select on public.ai_usage to authenticated;
grant select, insert, update, delete on public.ai_usage to service_role;
