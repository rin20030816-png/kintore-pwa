-- 安全の点検（読み取りだけ。何も変えません。利用者のデータは表示しません）
-- Supabase の SQL Editor に全部貼って Run。結果が「0行」なら、下の項目に問題はありません。
select '表の行ごとの権限(RLS)がOFF' as problem, tablename::text as target
  from pg_tables where schemaname = 'public' and not rowsecurity
union all
select 'ログイン前の人に表の権限がある', table_name || ' : ' || privilege_type
  from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'PUBLIC')
union all
select 'ログイン前の人が実行できる関数', p.proname::text
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prorettype <> 'trigger'::regtype and has_function_privilege('anon', p.oid, 'execute')
union all
select '強い権限の関数で search_path が固定されていない', p.proname::text
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
union all
select '本人に限定していない方針がある', tablename || ' : ' || policyname
  from pg_policies where schemaname = 'public' and cmd <> 'INSERT' and coalesce(qual, 'true') not like '%auth.uid()%'
union all
select 'public にビューがある', viewname::text from pg_views where schemaname = 'public'
union all
select '誰でも見られる保存場所がある', id::text from storage.buckets where public;
