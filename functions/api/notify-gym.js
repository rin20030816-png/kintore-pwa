// POST /api/notify-gym   {day:"YYYY-MM-DD"} または {test:true}
// 「今日、記録を付けた」を、友達の端末に通知する。だれに送ってよいかは、データベースの関数 gym_ping が決める
// （友達である・おたがいに「見せる」がON・ブロックがない・1日1回）。test は自分の端末にだけ送る。
import { json, settings, authUser } from "../_lib/shared.js";
import { dbSecret, sendPush } from "../_lib/push.js";

const rpc = (c, user, name, args) => fetch(c.url + "/rest/v1/rpc/" + name, {
  method: "POST",
  headers: { apikey: c.anon, authorization: "Bearer " + user.token, "content-type": "application/json" },
  body: JSON.stringify(args)
});

function message(sub, name, test) {
  const en = sub.lang === "en";
  if (test) return { title: en ? "Kintore" : "筋トレは力なり", body: en ? "Notifications are working." : "通知のテストです。届いてます！", tag: "gym-test" };
  const who = name || (en ? "A friend" : "友達");
  return { title: en ? "Kintore" : "筋トレは力なり", body: en ? `${who} just worked out 💪` : `${who}さんがジムに行ったよ 💪`, tag: "gym-" + who };
}

export async function onRequestPost({ request, env }) {
  const c = settings(env), key = String(env.VAPID_PRIVATE_KEY || "").trim();
  if (!c.url || !c.anon || !key) return json({ error: "not_configured" }, 503);

  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "forbidden" }, 403);

  const user = await authUser(request, c).catch(() => null);
  if (!user) return json({ error: "unauthorized" }, 401);

  if (Number(request.headers.get("content-length") || 0) > 200) return json({ error: "too_large" }, 413);
  const body = await request.json().catch(() => null);
  const test = !!(body && body.test === true);
  const day = body && typeof body.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : null;
  if (!test && !day) return json({ error: "bad_request" }, 400);

  const secret = await dbSecret(key);
  const r = await rpc(c, user, "gym_ping", { p_secret: secret, p_day: day, p_test: test }).catch(() => null);
  if (!r || !r.ok) return json({ error: "server" }, 502);
  const targets = await r.json().catch(() => null);
  if (!Array.isArray(targets)) return json({ error: "server" }, 502);

  const results = await Promise.all(targets.map(async t => ({ endpoint: t.endpoint, status: await sendPush(t, message(t, t.sender_name, test), key) })));
  const gone = results.filter(x => x.status === 404 || x.status === 410).map(x => x.endpoint);   // もう無い端末は消す
  if (gone.length) await rpc(c, user, "drop_push_subs", { p_secret: secret, p_endpoints: gone }).catch(() => {});

  const sent = results.filter(x => x.status >= 200 && x.status < 300).length;
  // 友達の人数などは返さない。自分の端末へのテストだけ、結果を返す
  return json(test ? { ok: true, devices: targets.length, sent } : { ok: true });
}
