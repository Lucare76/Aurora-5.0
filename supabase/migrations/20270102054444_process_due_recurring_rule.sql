-- Process a due recurring rule in one transaction. A retry or overlapping
-- cron invocation must not create another movement or update the balance again.
create or replace function public.process_due_recurring_rule(
  p_rule_id uuid,
  p_expected_due date,
  p_next_due date,
  p_today date
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.recurring_rules%rowtype;
  v_existing boolean;
  v_aurora_inps boolean;
begin
  select * into r from public.recurring_rules
    where id = p_rule_id for update;
  if not found or not r.is_active or not r.auto_create
      or r.next_due_date <> p_expected_due or r.next_due_date > p_today then
    return false;
  end if;
  if p_next_due is null or p_next_due <= r.next_due_date then
    raise exception 'Invalid next recurring date';
  end if;
  if r.end_date is not null and r.next_due_date > r.end_date then
    update public.recurring_rules set is_active = false where id = r.id;
    return false;
  end if;
  if not exists (
    select 1 from public.accounts a where a.id = r.account_id and a.user_id = r.user_id
  ) then
    raise exception 'Recurring account does not belong to user';
  end if;

  v_aurora_inps := r.type = 'income' and r.frequency = 'monthly'
    and extract(day from r.next_due_date) = 1 and lower(trim(r.description)) = 'inps'
    and exists (
      select 1 from public.account_purpose_links l
      where l.user_id = r.user_id and l.account_id = r.account_id
        and l.purpose in ('DEPENDENT_AURORA', 'DEPENDENT')
    );
  select exists (
    select 1 from public.transactions t
    where t.user_id = r.user_id and (
      (t.recurring_id = r.id and t.date = r.next_due_date)
      or (v_aurora_inps and t.account_id = r.account_id
        and t.type = 'income' and lower(trim(t.description)) = 'inps'
        and t.date >= r.next_due_date
        and t.date < (r.next_due_date + interval '1 month')::date)
    )
  ) into v_existing;

  if not v_existing then
    perform public.create_recurring_transaction(r.user_id, r.account_id, r.category_id,
      r.type, r.amount, r.description, r.next_due_date, r.id);
  end if;

  update public.recurring_rules
    set next_due_date = p_next_due, last_run_date = p_today,
      is_active = r.end_date is null or p_next_due <= r.end_date
    where id = r.id;
  return not v_existing;
end;
$$;

revoke all on function public.process_due_recurring_rule(uuid, date, date, date)
  from public, anon, authenticated;
grant execute on function public.process_due_recurring_rule(uuid, date, date, date)
  to service_role;
