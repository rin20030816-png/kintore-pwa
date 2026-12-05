-- 友達の交換コード（数字8けた・QR）と、申請→承認。
-- friends.sql と friends_group_links.sql のあとに、Supabase の SQL Editor で実行します（何度実行しても壊れません）。
-- 方針: コードは何度でも使えるが、相手が承認するまで友達にはならない。表は直接読み書きさせず、すべて関数を通す。
--       コードを知っている人に分かるのは「表示名」だけ。まちがったコードを何度も入れると、1時間止める。

create table if not exists public.friend_codes (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  code       text not null unique check (code ~ '^[0-9]{8}$'),
  created_at timestamptz not null default now()
);
create table if not exists public.friend_requests (
  requester  uuid not null references auth.users(id) on delete cascade,
  target     uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  declined   boolean not null default false,   -- 断った申請は残す（同じ人が何度も送り直せないように）
  primary key (requester, target),
  check (requester <> target)
);
create index if not exists friend_requests_target_idx on public.friend_requests (target);
create table if not exists public.friend_code_misses (
  user_id  uuid not null references auth.users(id) on delete cascade,
  tried_at timestamptz not null default now()
);
create index if not exists friend_code_misses_idx on public.friend_code_misses (user_id, tried_at);

alter table public.friend_codes       enable row level security;
alter table public.friend_requests    enable row level security;
alter table public.friend_code_misses enable row level security;
revoke all on public.friend_codes, public.friend_requests, public.friend_code_misses from public, anon, authenticated;
grant select, insert, update, delete on public.friend_codes, public.friend_requests, public.friend_code_misses to service_role;

-- 8けたの数字を作る（予測できない乱数を使う）
create or replace function public._new_friend_code() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare c text;
begin
  for i in 1..20 loop
    c := lpad((('x0' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(36)::bigint % 100000000)::text, 8, '0');
    if not exists (select 1 from public.friend_codes where code = c) then return c; end if;
  end loop;
  raise exception 'code_unavailable';
end $$;
revoke all on function public._new_friend_code() from public, anon, authenticated;

-- 自分のコード（なければ作る）。表示名を決めた人だけ
create or replace function public.my_friend_code() returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c text;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.profiles where user_id = uid) then raise exception 'need_profile'; end if;
  select code into c from public.friend_codes where user_id = uid;
  if c is null then
    insert into public.friend_codes (user_id, code) values (uid, public._new_friend_code()) on conflict (user_id) do nothing;
    select code into c from public.friend_codes where user_id = uid;
  end if;
  return c;
end $$;

-- コードを作り直す。古いコードは使えなくなり、まだ承認していない申請も消える
create or replace function public.reset_friend_code() returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  delete from public.friend_codes where user_id = uid;
  delete from public.friend_requests where target = uid and not declined;
  return public.my_friend_code();
end $$;

-- コードを調べる（共通部分）。status: ok / not_found / too_many / self / already / unavailable
create or replace function public._find_by_code(uid uuid, p_code text, out status text, out owner uuid)
language plpgsql security definer set search_path = '' as $$
-- 全角の数字や、区切りのハイフン・空白は、取りのぞいて数字だけにする
declare c text := regexp_replace(translate(coalesce(p_code, ''), '０１２３４５６７８９', '0123456789'), '[^0-9]', '', 'g');
begin
  delete from public.friend_code_misses m where m.user_id = uid and m.tried_at < now() - interval '1 day';
  if (select count(*) from public.friend_code_misses m where m.user_id = uid and m.tried_at > now() - interval '1 hour') >= 10 then
    status := 'too_many'; return;
  end if;
  select f.user_id into owner from public.friend_codes f where f.code = c;
  if owner is null then
    insert into public.friend_code_misses (user_id) values (uid);
    status := 'not_found'; return;
  end if;
  if owner = uid then status := 'self';
  elsif public._blocked(owner, uid) then status := 'unavailable';
  elsif exists (select 1 from public.friendships where user_a = least(uid, owner) and user_b = greatest(uid, owner)) then status := 'already';
  else status := 'ok';
  end if;
end $$;
revoke all on function public._find_by_code(uuid, text) from public, anon, authenticated;

-- 申請の前に「だれのコードか」を確かめる（表示名だけ返す）
create or replace function public.lookup_friend_code(p_code text)
returns table (status text, owner_name text)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); f record;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into f from public._find_by_code(uid, p_code);
  return query select f.status, case when f.status = 'ok' then (select p.display_name from public.profiles p where p.user_id = f.owner) end;
end $$;

-- 申請を送る。status: sent / friends（相手からも申請が来ていた）/ my_full / their_full / too_many_requests / need_profile / ほか上と同じ
create or replace function public.send_friend_request(p_code text)
returns table (status text, owner_name text)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); f record; nm text;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.profiles where user_id = uid) then return query select 'need_profile'::text, null::text; return; end if;
  select * into f from public._find_by_code(uid, p_code);
  if f.status <> 'ok' then return query select f.status, null::text; return; end if;
  select p.display_name into nm from public.profiles p where p.user_id = f.owner;
  delete from public.friend_requests r where r.created_at < now() - interval '14 days';
  if public._friend_count(uid) >= 30 then return query select 'my_full'::text, nm; return; end if;
  if exists (select 1 from public.friend_requests r where r.requester = f.owner and r.target = uid and not r.declined) then
    if public._friend_count(f.owner) >= 30 then return query select 'their_full'::text, nm; return; end if;
    insert into public.friendships (user_a, user_b) values (least(uid, f.owner), greatest(uid, f.owner)) on conflict do nothing;
    delete from public.friend_requests r where (r.requester = uid and r.target = f.owner) or (r.requester = f.owner and r.target = uid);
    return query select 'friends'::text, nm; return;
  end if;
  if not exists (select 1 from public.friend_requests r where r.requester = uid and r.target = f.owner)
     and (select count(*) from public.friend_requests r where r.requester = uid) >= 20 then
    return query select 'too_many_requests'::text, nm; return;
  end if;
  insert into public.friend_requests (requester, target) values (uid, f.owner) on conflict do nothing;
  return query select 'sent'::text, nm;
end $$;

-- 自分に届いている申請
create or replace function public.list_friend_requests()
returns table (from_id uuid, from_name text, sent_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.requester, coalesce(p.display_name, ''), r.created_at
  from public.friend_requests r left join public.profiles p on p.user_id = r.requester
  where r.target = auth.uid() and not r.declined and r.created_at > now() - interval '14 days'
    and not public._blocked(r.target, r.requester)
  order by r.created_at
$$;

-- 申請に答える。status: ok / declined / not_found / my_full / their_full
create or replace function public.respond_friend_request(p_from uuid, p_accept boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  perform 1 from public.friend_requests r
    where r.requester = p_from and r.target = uid and not r.declined and r.created_at > now() - interval '14 days' for update;
  if not found or public._blocked(uid, p_from) then return 'not_found'; end if;
  if not coalesce(p_accept, false) then
    update public.friend_requests r set declined = true where r.requester = p_from and r.target = uid;
    return 'declined';
  end if;
  if public._friend_count(uid) >= 30 then return 'my_full'; end if;
  if public._friend_count(p_from) >= 30 then return 'their_full'; end if;
  insert into public.friendships (user_a, user_b) values (least(uid, p_from), greatest(uid, p_from)) on conflict do nothing;
  delete from public.friend_requests r where (r.requester = p_from and r.target = uid) or (r.requester = uid and r.target = p_from);
  return 'ok';
end $$;

-- ブロックできるのは、友達か、自分に申請してきた相手だけ（知らない番号の表示名を調べられないように）
create or replace function public.block_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_user = auth.uid() then raise exception 'self'; end if;
  if not exists (select 1 from public.friendships where user_a = least(auth.uid(), p_user) and user_b = greatest(auth.uid(), p_user))
     and not exists (select 1 from public.friend_requests r where r.requester = p_user and r.target = auth.uid()) then
    raise exception 'not_friend';
  end if;
  delete from public.friendships where user_a = least(auth.uid(), p_user) and user_b = greatest(auth.uid(), p_user);
  delete from public.friend_requests r where (r.requester = p_user and r.target = auth.uid()) or (r.requester = auth.uid() and r.target = p_user);
  insert into public.blocks (blocker, blocked) values (auth.uid(), p_user) on conflict do nothing;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'my_friend_code()', 'reset_friend_code()', 'lookup_friend_code(text)', 'send_friend_request(text)',
    'list_friend_requests()', 'respond_friend_request(uuid, boolean)', 'block_user(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
