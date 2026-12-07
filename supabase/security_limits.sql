-- 保存量の上限。悪意のある登録（ログインして、記録の行や大きなデータを大量に作る）で、データベースの容量をいっぱいにされないようにする。
-- Supabase の SQL Editor で、1回だけ実行します（何度実行しても壊れません）。普通に使っている人には、何も変わりません。
--   ・1日ぶんの記録の大きさ: 200KB → 100KB（ふつうは数KB）
--   ・1人あたりの記録の日数: 5000日（約13年ぶん）まで
-- すでに入っているデータは検査しません（新しく書き込むときだけ）。

alter table public.workout_days drop constraint if exists workout_days_entries_size;
alter table public.workout_days add constraint workout_days_entries_size check (pg_column_size(entries) < 100000) not valid;

create or replace function public._workout_days_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- すでにある日の上書き（upsert）は止めない。新しい日を作るときだけ数える
  if tg_op = 'INSERT'
     and not exists (select 1 from public.workout_days w where w.user_id = new.user_id and w.date = new.date)
     and (select count(*) from public.workout_days w where w.user_id = new.user_id) >= 5000 then
    raise exception 'too_many_days';
  end if;
  return new;
end $$;
revoke all on function public._workout_days_guard() from public, anon, authenticated;

drop trigger if exists workout_days_guard on public.workout_days;
create trigger workout_days_guard before insert on public.workout_days
  for each row execute function public._workout_days_guard();
