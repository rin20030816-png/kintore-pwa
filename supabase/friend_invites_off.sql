-- 招待リンクを止める（friend_codes.sql のあとに、Supabase の SQL Editor で1回実行。何度実行しても壊れません）
-- 今の友達関係は、そのまま残ります。
-- 1) 招待リンクを「作る・確かめる・使う」関数を、ログインした人も呼べないようにする
revoke execute on function public.create_invite(text, integer) from public, anon, authenticated;
revoke execute on function public.peek_invite(text) from public, anon, authenticated;
revoke execute on function public.accept_invite(text) from public, anon, authenticated;
-- 2) まだ誰も使っていないリンクは消す。途中まで使われたグループ用リンクは、期限切れにする
delete from public.friend_invites where used_by is null and use_count = 0;
update public.friend_invites set expires_at = now() where used_by is null and expires_at > now();
-- ※ friends.sql や friends_group_links.sql をもう一度実行すると、招待リンクがまた使えるようになるので、そのあとにこのファイルも実行してください。
