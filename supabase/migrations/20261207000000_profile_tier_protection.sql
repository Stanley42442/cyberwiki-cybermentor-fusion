-- Prevent non-admins from changing their own tier or status.
-- Reconciles drift: this trigger existed on the original hosted database
-- but was missing from the migration history, so a fresh deployment lacked it.

create or replace function public.protect_profile_tier()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;
  new.tier := old.tier;
  new.status := old.status;
  return new;
end;
$$;

drop trigger if exists ensure_profile_tier_protection on public.profiles;
create trigger ensure_profile_tier_protection
  before update on public.profiles
  for each row execute function public.protect_profile_tier();

-- Remove a leftover development policy if present.
drop policy if exists temporary_allow_all on public.profiles;
