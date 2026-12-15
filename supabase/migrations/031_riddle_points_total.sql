-- Gesamtpunkte aller Etappen (für den Gipfel im „Aufstieg“)
create or replace function public.riddle_points_total()
returns int language sql stable security definer set search_path = public as $$
  select case when public.is_member() then coalesce(sum(points), 0)::int else 0 end from public.riddles;
$$;
grant execute on function public.riddle_points_total() to authenticated;
