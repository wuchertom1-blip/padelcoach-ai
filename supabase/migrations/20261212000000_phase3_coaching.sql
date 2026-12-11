-- PadelCoach AI · Phase 3 : suivi pédagogique (fiche élève, comptes rendus, plans, objectifs)

-- ---------------------------------------------------------------------------
-- Coach's view of a student: each coach assesses level / hand / side on their own.
-- ---------------------------------------------------------------------------
alter table public.coach_students
  add column level numeric(2, 1) check (level between 0 and 7),
  add column dominant_hand text check (dominant_hand in ('right', 'left')),
  add column side text check (side in ('drive', 'backhand', 'both')),
  add column archived_at timestamptz;

-- Existing values move to the coach link (students rows are shared between coaches).
update public.coach_students cs
set level = s.level, dominant_hand = s.dominant_hand, side = s.side
from public.students s where s.id = cs.student_id;

-- ---------------------------------------------------------------------------
-- Skill categories (bandeja, víbora…), customisable per coach
-- ---------------------------------------------------------------------------
create table public.skill_categories (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  name text not null check (length(name) between 1 and 40),
  position int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, coach_id)
);
create unique index skill_categories_name on public.skill_categories (coach_id, lower(name)) where archived_at is null;

-- ---------------------------------------------------------------------------
-- Lesson report: one per student per lesson, ratings 1–5 per category
-- ---------------------------------------------------------------------------
create table public.lesson_notes (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null,
  lesson_id uuid not null,
  student_id uuid not null references public.students (id) on delete cascade,
  comment text not null default '' check (length(comment) <= 5000),
  visibility text not null default 'private' check (visibility in ('private', 'shared')),
  tip_url text check (tip_url is null or tip_url ~ '^https?://'),
  shared_at timestamptz,
  created_by text not null default 'coach' check (created_by in ('coach', 'agent')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lesson_id, student_id),
  unique (id, coach_id),
  foreign key (lesson_id, coach_id) references public.lessons (id, coach_id) on delete cascade
);
create index lesson_notes_student on public.lesson_notes (coach_id, student_id);

create table public.lesson_note_ratings (
  coach_id uuid not null,
  note_id uuid not null,
  category_id uuid not null,
  rating smallint not null check (rating between 1 and 5),
  primary key (note_id, category_id),
  foreign key (note_id, coach_id) references public.lesson_notes (id, coach_id) on delete cascade,
  foreign key (category_id, coach_id) references public.skill_categories (id, coach_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Progression plan: ordered planned sessions; goals with a due date
-- ---------------------------------------------------------------------------
create table public.training_plans (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  title text not null check (length(title) between 1 and 120),
  shared boolean not null default true,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, coach_id)
);
create index training_plans_student on public.training_plans (coach_id, student_id);

create table public.planned_sessions (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null,
  plan_id uuid not null,
  position int not null default 0,
  title text not null check (length(title) between 1 and 120),
  category_ids uuid[] not null default '{}',
  lesson_id uuid,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (plan_id, coach_id) references public.training_plans (id, coach_id) on delete cascade,
  foreign key (lesson_id, coach_id) references public.lessons (id, coach_id) on delete set null (lesson_id)
);
create index planned_sessions_plan on public.planned_sessions (plan_id, position);

create table public.student_goals (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  due_date date,
  achieved_at timestamptz,
  shared boolean not null default true,
  created_at timestamptz not null default now()
);
create index student_goals_student on public.student_goals (coach_id, student_id);

-- ---------------------------------------------------------------------------
-- RLS: coach space (owner + assistants); students read what is shared with them
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['skill_categories', 'lesson_notes', 'lesson_note_ratings', 'training_plans', 'planned_sessions', 'student_goals'] loop
    execute format('alter table public.%1$s enable row level security', t);
    execute format(
      'create policy %1$s_tenant on public.%1$s for all to authenticated
         using (coach_id in (select public.my_coach_ids()))
         with check (coach_id in (select public.my_coach_ids()))', t);
  end loop;
end $$;

create policy lesson_notes_student_read on public.lesson_notes for select to authenticated
  using (visibility = 'shared' and student_id in (select public.my_student_ids()));
create policy lesson_note_ratings_student_read on public.lesson_note_ratings for select to authenticated
  using (note_id in (select id from public.lesson_notes where visibility = 'shared' and student_id in (select public.my_student_ids())));
create policy skill_categories_student_read on public.skill_categories for select to authenticated
  using (coach_id in (select coach_id from public.coach_students where student_id in (select public.my_student_ids())));
create policy training_plans_student_read on public.training_plans for select to authenticated
  using (shared and archived_at is null and student_id in (select public.my_student_ids()));
create policy planned_sessions_student_read on public.planned_sessions for select to authenticated
  using (plan_id in (select id from public.training_plans where shared and student_id in (select public.my_student_ids())));
create policy student_goals_student_read on public.student_goals for select to authenticated
  using (shared and student_id in (select public.my_student_ids()));

grant select, insert, update, delete on public.skill_categories, public.lesson_notes, public.lesson_note_ratings,
  public.training_plans, public.planned_sessions, public.student_goals to authenticated, service_role;

-- New coaches start with the usual padel categories.
create or replace function public.default_skill_categories() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.skill_categories (coach_id, name, position)
  select new.id, n, i from unnest(array['Bandeja', 'Víbora', 'Volée', 'Lob', 'Sortie de vitre', 'Smash', 'Service', 'Retour',
                                        'Placement', 'Stratégie', 'Physique', 'Mental']) with ordinality as t(n, i);
  return new;
end $$;
create trigger coaches_default_categories after insert on public.coaches
  for each row execute function public.default_skill_categories();

insert into public.skill_categories (coach_id, name, position)
select c.id, n, i from public.coaches c
cross join unnest(array['Bandeja', 'Víbora', 'Volée', 'Lob', 'Sortie de vitre', 'Smash', 'Service', 'Retour',
                        'Placement', 'Stratégie', 'Physique', 'Mental']) with ordinality as t(n, i)
where not exists (select 1 from public.skill_categories sc where sc.coach_id = c.id);
