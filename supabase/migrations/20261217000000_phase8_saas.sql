-- Phase 8: the coach's subscription (Stripe Billing, free trial) and guided onboarding.

alter table public.coaches
  add column trial_ends_at timestamptz not null default now() + interval '14 days',
  add column subscription_status text not null default 'trialing'
    check (subscription_status in ('trialing', 'active', 'past_due', 'canceled', 'incomplete', 'unpaid', 'paused')),
  add column billing_customer_id text unique,
  add column billing_subscription_id text unique,
  add column current_period_end timestamptz,
  add column cancel_at_period_end boolean not null default false,
  add column onboarding_dismissed_at timestamptz;

-- Coaches that existed before billing: a fresh 14-day trial from today.
update public.coaches set trial_ends_at = now() + interval '14 days';

-- Billing columns are written by the API (Stripe webhooks) only: the user role may update every other column.
-- (A column-level revoke does not override a table-level grant, so the table grant is replaced.)
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ') into cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'coaches'
    and column_name not in ('id', 'owner_id', 'trial_ends_at', 'subscription_status', 'billing_customer_id',
                            'billing_subscription_id', 'current_period_end', 'cancel_at_period_end');
  execute 'revoke update on public.coaches from authenticated';
  execute format('grant update (%s) on public.coaches to authenticated', cols);
end $$;
