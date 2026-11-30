-- Wer hat beim laufenden Rätsel schon getippt? Nur die Mitglieder-IDs, keine Antworten.
create or replace function public.riddle_tipped(rid integer)
returns setof uuid language sql stable security definer set search_path = public as $$
  select a.member_id from riddle_answers a where a.riddle_id = rid and public.is_member();
$$;
grant execute on function public.riddle_tipped(integer) to authenticated;
