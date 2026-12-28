// Verschickt Push-Nachrichten, sobald ein Rätsel, eine Auflösung, eine Enthüllung oder eine neue Abstimmung fällig ist.
// Wird alle 10 Minuten von pg_cron aufgerufen. Jede Meldung geht genau einmal raus (push_log).
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { sendPush } from './webpush.js';

const VAPID_PUBLIC = 'BLgE4as6w3jvbtrlQeXSyUfUPU9MJF4SbY30Q-J2K0-zH0SHm1B9IgIwx3vFUKL6yoBoY5rtuk6TVptxXPLhZt4';
const SUBJECT = 'https://kralle08.github.io/Wander-App/';

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: sec, error: secErr } = await db.rpc('push_secrets').single();
  if (secErr || !sec) return new Response('no secrets', { status: 500 });
  if (req.headers.get('x-cron-secret') !== sec.cron_secret) return new Response('forbidden', { status: 403 });
  const vapid = { publicKey: VAPID_PUBLIC, privateKey: sec.vapid_private, subject: SUBJECT };
  const body = await req.json().catch(() => ({}));

  const { data: subs, error: subErr } = await db.from('push_subscriptions').select('*');
  if (subErr) console.log('subs error', subErr.message);
  const sendAll = async (payload, onlyMember?: string) => {
    let ok = 0;
    for (const s of (subs || []).filter((x) => !onlyMember || x.member_id === onlyMember)) {
      try {
        const st = await sendPush(s, payload, vapid);
        if (st === 404 || st === 410) await db.from('push_subscriptions').delete().eq('id', s.id);
        else if (st >= 200 && st < 300) ok++;
        else console.log('push status', st, s.endpoint.slice(0, 40));
      } catch (e) { console.log('push error', String(e)); }
    }
    return ok;
  };

  // Testnachricht (nur an ein Mitglied)
  if (body.test) {
    const n = await sendAll({ title: body.title || 'HIKE! · Test', body: body.body || 'Test von Ralle. Wenn du das liest, klappt es.', url: './', tag: 'test' }, body.member_id);
    return Response.json({ test: true, sent: n, subscriptions: subs?.length || 0 });
  }

  const now = new Date();
  const since = new Date(now.getTime() - 2 * 864e5).toISOString();
  const sent = [];

  const claim = async (kind: string, id: number) => {
    const { data, error } = await db.from('push_log').upsert({ kind, ref_id: id }, { onConflict: 'kind,ref_id', ignoreDuplicates: true }).select();
    if (error) console.log('claim error', error.message);
    return (data || []).length > 0;
  };

  const { data: riddles } = await db.from('riddles').select('id,nr,question,publish_at').lte('publish_at', now.toISOString()).gte('publish_at', since);
  const { count: total } = await db.from('riddles').select('id', { count: 'exact', head: true });
  for (const r of riddles || []) {
    if (!(await claim('riddle', r.id))) continue;
    const q = (r.question || '').length > 110 ? r.question.slice(0, 107) + '…' : r.question;
    const text = 'Neue Frage von mir: ' + q;
    const n = await sendAll({ title: `Wer weiß denn sowas? · Etappe ${r.nr} von ${total || 20}`, body: text, url: './', tag: 'riddle-' + r.id });
    await db.from('push_log').update({ recipients: n }).eq('kind', 'riddle').eq('ref_id', r.id);
    sent.push({ riddle: r.nr, n });
  }

  // Wer fährt mit (Ja/Vielleicht) und hat beim Rätsel noch nicht getippt?
  const notTipped = async (rid: number) => {
    const { data: tour } = await db.from('tours').select('id').order('year', { ascending: false }).limit(1).single();
    const { data: rs } = await db.from('rsvps').select('member_id,status').eq('tour_id', tour?.id).in('status', ['ja', 'vielleicht']);
    const { data: mem } = await db.from('members').select('id,nickname,is_guest,is_quizmaster');
    const { data: ans } = await db.from('riddle_answers').select('member_id').eq('riddle_id', rid);
    const crew = new Set((rs || []).map((x) => x.member_id));
    const done = new Set((ans || []).map((x) => x.member_id));
    return (mem || []).filter((m) => crew.has(m.id) && !m.is_guest && !m.is_quizmaster && !done.has(m.id));
  };
  const remind = async (kind: string, r, payload) => {
    if (!(await claim(kind, r.id))) return;
    let n = 0;
    const targets = await notTipped(r.id);
    for (const m of targets) n += await sendAll(payload, m.id);
    await db.from('push_log').update({ recipients: n }).eq('kind', kind).eq('ref_id', r.id);
    // Kopie an den Admin, damit er sieht, dass und an wen die Erinnerung rausging
    const { data: admins } = await db.from('members').select('id').eq('is_admin', true);
    const names = targets.map((m) => m.nickname).join(', ');
    const copy = targets.length
      ? { title: `Kopie: ${payload.title}`, body: `Ging an ${names}: ${payload.body}` }
      : { title: `Erinnerung Etappe ${r.nr}`, body: 'Alle haben schon getippt – keine Erinnerung nötig. 💪' };
    for (const a of admins || []) await sendAll({ ...copy, url: './', tag: 'copy-' + kind + '-' + r.id }, a.id);
    sent.push({ [kind]: r.nr, n });
  };

  // Erinnerung am Montag um 19 Uhr (23 Stunden nach dem Start) – nur an die, die noch nicht getippt haben
  const h23 = new Date(now.getTime() - 23 * 3600e3).toISOString();
  const h25 = new Date(now.getTime() - 25 * 3600e3).toISOString();
  const { data: day1 } = await db.from('riddles').select('id,nr,resolve_at').lte('publish_at', h23).gt('publish_at', h25).gt('resolve_at', now.toISOString());
  for (const r of day1 || []) {
    const { data: tAns } = await db.from('riddle_answers').select('member_id').eq('riddle_id', r.id);
    const { data: tMem } = await db.from('members').select('id,nickname,is_quizmaster,is_guest');
    const tIds = new Set((tAns || []).map((a) => a.member_id));
    const tNames = (tMem || []).filter((m) => tIds.has(m.id) && !m.is_quizmaster && !m.is_guest).map((m) => m.nickname).sort();
    const who = tNames.length === 1 ? `${tNames[0]} hat's` : tNames.length ? `${tNames.slice(0, -1).join(', ')} und ${tNames[tNames.length - 1]} haben's` : '';
    const msg = tNames.length
      ? { title: 'Rätsel zu schwer? 😏', body: `${who} schon geknackt. Auf geht's – jetzt bist du dran!` }
      : { title: 'Rätselkönig werden? 👑', body: `Ohne Tipp keine Krone. Etappe ${r.nr} läuft noch bis morgen 20 Uhr.` };
    await remind('remind1', r, { ...msg, url: './', tag: 'remind1-' + r.id });
  }

  // Erinnerung 1 Stunde vor Ablauf – nur an die, die noch nicht getippt haben
  const inOneHour = new Date(now.getTime() + 3600e3).toISOString();
  const { data: closing } = await db.from('riddles').select('id,nr,resolve_at').gt('resolve_at', now.toISOString()).lte('resolve_at', inOneHour).lte('publish_at', now.toISOString());
  for (const r of closing || []) {
    await remind('remind', r, { title: `Noch 1 Stunde · Etappe ${r.nr}`, body: 'Um 20 Uhr löse ich auf – und du hast noch nicht getippt. Schnell rein!', url: './', tag: 'remind-' + r.id });
  }

  // Meldung an den Admin, sobald alle Mitfahrer beim laufenden Rätsel getippt haben (einmal pro Rätsel)
  const { data: open } = await db.from('riddles').select('id,nr').lte('publish_at', now.toISOString()).gt('resolve_at', now.toISOString());
  for (const r of open || []) {
    if ((await notTipped(r.id)).length) continue;
    const { count: tips } = await db.from('riddle_answers').select('member_id', { count: 'exact', head: true }).eq('riddle_id', r.id);
    if (!tips || !(await claim('alltipped', r.id))) continue;
    const { data: admins } = await db.from('members').select('id').eq('is_admin', true);
    let n = 0;
    for (const a of admins || []) n += await sendAll({ title: `🎉 Alle haben getippt · Etappe ${r.nr}`, body: 'Die Crew ist komplett. Jetzt heißt es warten auf die Auflösung.', url: './', tag: 'alltipped-' + r.id }, a.id);
    sent.push({ alltipped: r.nr, n });
  }

  // Auflösung (dienstags oder vorzeitig per „Jetzt auflösen“)
  const { data: solved } = await db.from('riddles').select('id,nr,resolve_at').lte('resolve_at', now.toISOString()).gte('resolve_at', since);
  for (const r of solved || []) {
    if (!(await claim('solve', r.id))) continue;
    const n = await sendAll({ title: `Wer weiß denn sowas? · Auflösung Etappe ${r.nr}`, body: 'Ich habe aufgelöst. Schau, ob du richtig lagst und wie die Rangliste steht!', url: './', tag: 'solve-' + r.id });
    await db.from('push_log').update({ recipients: n }).eq('kind', 'solve').eq('ref_id', r.id);
    sent.push({ solve: r.nr, n });
  }

  const { data: reveals } = await db.from('reveals').select('id,teaser,reveal_at').lte('reveal_at', now.toISOString()).gte('reveal_at', since);
  for (const r of reveals || []) {
    if (!(await claim('reveal', r.id))) continue;
    const n = await sendAll({ title: 'HIKE! · Enthüllung', body: `Ich habe enthüllt: ${r.teaser}. Schau rein!`, url: './', tag: 'reveal-' + r.id });
    await db.from('push_log').update({ recipients: n }).eq('kind', 'reveal').eq('ref_id', r.id);
    sent.push({ reveal: r.id, n });
  }

  // Neue Abstimmung
  const { data: polls } = await db.from('polls').select('id,question,created_at,closed').gte('created_at', since).eq('closed', false);
  for (const p of polls || []) {
    if (!(await claim('poll', p.id))) continue;
    const n = await sendAll({ title: 'HIKE! · Abstimmung', body: `${p.question} Stimm ab!`, url: './', tag: 'poll-' + p.id });
    await db.from('push_log').update({ recipients: n }).eq('kind', 'poll').eq('ref_id', p.id);
    sent.push({ poll: p.id, n });
  }

  return Response.json({ ok: true, sent });
});
