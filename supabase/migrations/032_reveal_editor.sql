-- Enthüllungs-Editor: mehrere Fotos und Link je Enthüllung
alter table public.reveal_contents add column if not exists images text[] not null default '{}';
alter table public.reveal_contents add column if not exists link_url text;
alter table public.reveal_contents add column if not exists link_label text;

-- Enthüllungsfotos (Pfad reveals/<id>/...) erst nach der Enthüllung für Mitglieder lesbar, hochladen nur Admin
drop policy if exists tour_photos_read on storage.objects;
create policy tour_photos_read on storage.objects for select using (
  bucket_id = 'tour-photos' and public.is_member() and (
    name not like 'reveals/%' or public.is_admin()
    or exists (select 1 from public.reveals r where r.id::text = split_part(name, '/', 2) and r.reveal_at <= now())
  )
);
drop policy if exists tour_photos_insert on storage.objects;
create policy tour_photos_insert on storage.objects for insert with check (
  bucket_id = 'tour-photos' and public.is_member() and (name not like 'reveals/%' or public.is_admin())
);
