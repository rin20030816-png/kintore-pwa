-- 友達の「ジムに行ったよ」通知。Supabase の SQL Editor で、1回だけ実行します（何度実行しても壊れません）。friends.sql と friend_codes.sql のあとに実行します。
-- 方針: 表は直接読み書きさせず、関数だけを通す。友達の端末の宛先は、合言葉を知っているサーバー（/api/notify-gym）にしか渡さない。

-- 通知を受け取る端末（1人3台まで）
create table if not exists public.push_subs (
  endpoint   text primary key check (char_length(endpoint) <= 1000 and endpoint ~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'),
  user_id    uuid not null references auth.users(id) on delete cascade,
  p256dh     text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth       text not null check (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
  lang       text not null default 'ja' check (lang in ('ja', 'en')),
  created_at timestamptz not null default now()
);
create index if not exists push_subs_user_idx on public.push_subs (user_id);

-- 通知を出した記録（1人1行。同じ日に何度も鳴らさないため）
create table if not exists public.push_pings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  day     date not null,
  sent_at timestamptz not null default now()
);

-- サーバーの合言葉の「ハッシュ」（合言葉そのものは置かない）
create table if not exists public.push_config (
  id          integer primary key check (id = 1),
  secret_hash text not null
);
insert into public.push_config (id, secret_hash) values (1, 'f80d23aa7777e0d1f64166ad00a6d307799fee80d15b3c448dc3a386ea157d50')
  on conflict (id) do update set secret_hash = excluded.secret_hash;

alter table public.push_subs   enable row level security;
alter table public.push_pings  enable row level security;
alter table public.push_config enable row level security;
revoke all on public.push_subs, public.push_pings, public.push_config from anon, authenticated;

create or replace function public._push_secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.push_config where secret_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex'))
$$;
revoke all on function public._push_secret_ok(text) from public, anon, authenticated;

-- この端末で通知を受け取る
create or replace function public.save_push_sub(p_endpoint text, p_p256dh text, p_auth text, p_lang text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  insert into public.push_subs (endpoint, user_id, p256dh, auth, lang)
    values (p_endpoint, uid, p_p256dh, p_auth, case when p_lang = 'en' then 'en' else 'ja' end)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang, created_at = now();
  delete from public.push_subs s where s.user_id = uid and s.endpoint not in (
    select x.endpoint from public.push_subs x where x.user_id = uid order by x.created_at desc, (x.endpoint = p_endpoint) desc limit 3);
end $$;

-- この端末の通知をやめる
create or replace function public.remove_push_sub(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from public.push_subs where endpoint = p_endpoint and user_id = auth.uid();
end $$;

-- 通知の宛先を返す（サーバー専用）。友達である・おたがいに「見せる」がON・ブロックがない人だけ。1日1回
create or replace function public.gym_ping(p_secret text, p_day date, p_test boolean default false)
returns table (sender_name text, endpoint text, p256dh text, auth text, lang text)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); nm text; sh boolean; n integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not public._push_secret_ok(p_secret) then raise exception 'forbidden'; end if;
  if p_test then
    return query select ''::text, s.endpoint, s.p256dh, s.auth, s.lang from public.push_subs s where s.user_id = uid;
    return;
  end if;
  if p_day is null or p_day < current_date - 1 or p_day > current_date + 1 then return; end if;
  select pr.display_name, pr.share into nm, sh from public.profiles pr where pr.user_id = uid;
  if not coalesce(sh, false) then return; end if;
  insert into public.push_pings as g (user_id, day) values (uid, p_day)
    on conflict (user_id) do update set day = excluded.day, sent_at = now()
    where g.day <> excluded.day and g.sent_at < now() - interval '6 hours';
  get diagnostics n = row_count;
  if n = 0 then return; end if;
  return query
    select nm, s.endpoint, s.p256dh, s.auth, s.lang
    from public.friendships f
    cross join lateral (select case when f.user_a = uid then f.user_b else f.user_a end as id) o
    join public.profiles p on p.user_id = o.id and p.share
    join public.push_subs s on s.user_id = o.id
    where uid in (f.user_a, f.user_b) and not public._blocked(uid, o.id)
    order by s.created_at desc
    limit 40;
end $$;

-- 使えなくなった端末を消す（サーバー専用）
create or replace function public.drop_push_subs(p_secret text, p_endpoints text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public._push_secret_ok(p_secret) then raise exception 'forbidden'; end if;
  delete from public.push_subs where endpoint = any (p_endpoints);
end $$;

do $$
declare f text;
begin
  foreach f in array array['save_push_sub(text, text, text, text)', 'remove_push_sub(text)', 'gym_ping(text, date, boolean)', 'drop_push_subs(text, text[])'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
