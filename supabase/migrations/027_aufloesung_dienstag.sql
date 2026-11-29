-- Auflösung künftig dienstags 20 Uhr (2 Tage nach Veröffentlichung); Versanddienst darf Teilnahmen und Tipps lesen (Erinnerung 1 Stunde vor Ablauf)
update riddles set resolve_at = ((publish_at at time zone 'Europe/Berlin') + interval '2 days') at time zone 'Europe/Berlin';
grant select on public.rsvps, public.tours, public.members, public.riddle_answers to service_role;
