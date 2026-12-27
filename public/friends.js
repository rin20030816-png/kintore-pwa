"use strict";
/* 友達機能。app.js・store.js のあとに読み込み、「友達」タブと、ポイントの計算・送信、招待リンクの処理を足します。
   友達に見えるのは「表示名」「行った日」「ポイント」だけ。見えてよいかの判断は、すべてデータベースの関数がします。
   ログインできない環境（CLOUD_OK が偽）では、何もしません。 */
(function () {
  if (typeof CLOUD_OK === "undefined" || !CLOUD_OK || !SB) return;

  /* ---------- 準備 ---------- */
  const K_INV = "tsumitore.invite", K_SYNC = "tsumitore.fr.synced", K_HIDE = "tsumitore.fr.hide";
  const DAY = 864e5, pad2 = n => String(n).padStart(2, "0");
  const ymd = d => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  const parseD = s => new Date(s + "T00:00:00");
  const addD = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return ymd(d) };
  const FR = { open: {}, loaded: false, loading: false, profile: null, friends: [], blocks: [], act: [], invites: [], range: "week", sel: null, msg: "", busy: false, newInvite: null };
  let PENDING = null;
  try { PENDING = localStorage.getItem(K_INV) } catch (e) {}
  const hideRank = () => { try { return localStorage.getItem(K_HIDE) === "1" } catch (e) { return false } };

  /* ---------- 交換コード（QR・数字8けた）。招待リンクの代わり ----------
     全員に出している（CODE_ALL）。招待リンクは、画面からも、データベース(friend_invites_off.sql)でも止める。
     コードのQR（/u/8けた）を読み取った人の「申請」は、だれでもできる。 */
  const CODE_ALL = true, K_CODE = "kt.fcode", K_UCODE = "tsumitore.fcode.pending";
  const CODE_UI = (() => {
    try {
      const m = /[?&]fcode=(1|off)(?:&|$)/.exec(location.search);
      if (m) { localStorage.setItem(K_CODE, m[1] === "1" ? "1" : "0"); const u = new URL(location.href); u.searchParams.delete("fcode"); history.replaceState(null, "", u.pathname + u.search + u.hash) }
      return CODE_ALL || localStorage.getItem(K_CODE) === "1";
    } catch (e) { return CODE_ALL }
  })();
  let ownerChecked = false;
  async function checkOwner() {   // 自分のアカウントなら、自動で出す（points.js と同じ。メールアドレスは書かず、ハッシュだけ）
    if (CODE_UI || ownerChecked || !A.user || !A.user.email || !(window.crypto && crypto.subtle)) return;
    ownerChecked = true;
    try {
      if (localStorage.getItem(K_CODE) !== null) return;
      const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(A.user.email).trim().toLowerCase())))).map(b => b.toString(16).padStart(2, "0")).join("");
      if (h === "bde4922b46499f3541ca7a4172478e30cecbf6ee51b403d49eb4a4f0082ad24c") { localStorage.setItem(K_CODE, "1"); location.reload() }
    } catch (e) {}
  }
  let UCODE = null;
  try { UCODE = localStorage.getItem(K_UCODE) } catch (e) {}
  (function () {
    const m = location.pathname.match(/^\/u\/([0-9]{8})\/?$/);
    if (m) { UCODE = m[1]; try { localStorage.setItem(K_UCODE, UCODE) } catch (e) {} try { history.replaceState(null, "", "/") } catch (e) {} }
  })();
  const clearCode = () => { UCODE = null; try { localStorage.removeItem(K_UCODE) } catch (e) {} };
  const fmtCode = c => c ? c.slice(0, 4) + "-" + c.slice(4) : "";
  const codeUrl = c => location.origin + "/u/" + c;
  const CODE_ST = { not_found: "このコードの人は見つかりません。数字を確かめてください。", too_many: "まちがいが続いたので、1時間ほど待ってから、もう一度お試しください。", self: "これは、あなた自身のコードです。", already: "もう友達です。", unavailable: "このコードでは、友達になれません。", my_full: "友達が30人います。これ以上は増やせません。", their_full: "相手の友達がいっぱいで、友達になれません。", too_many_requests: "返事待ちの申請が多すぎます。返事を待ってから、もう一度お試しください。", need_profile: "先に、表示名を決めてください。" };

  // QRを描く部品は、コードを出すときにだけ読み込む
  let qrLoading = false;
  function loadQr() {
    if (window.qrcode || qrLoading) return; qrLoading = true;
    const s = document.createElement("script"); s.src = "/vendor/qrcode.js";
    s.onload = () => render(); s.onerror = () => { qrLoading = false };
    document.head.appendChild(s);
  }
  function qrSvg(text) {
    if (!window.qrcode) { loadQr(); return `<div class="fr-qr"></div>` }
    const q = window.qrcode(0, "M"); q.addData(text); q.make();
    const n = q.getModuleCount(); let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return `<div class="fr-qr"><svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="交換コードのQR"><path d="${d}" fill="#000"/></svg></div>`;
  }

  async function sendByCode(raw) {   // コードを調べて、確かめてから、申請を送る
    const lk = await SB.rpc("lookup_friend_code", { p_code: raw }); if (lk.error) throw lk.error;
    const row = (lk.data || [])[0] || { status: "not_found" };
    if (row.status !== "ok") { toast(CODE_ST[row.status] || "このコードは使えません。"); return false }
    const yes = await askChoice("友達の申請", `${row.owner_name || "この人"}さんに、友達の申請を送りますか？ 相手が承認すると、友達になります。`, [{ label: "友達の申請を送る", value: true, pri: true }, { label: "やめる", value: false }]);
    if (!yes) return true;
    const sn = await SB.rpc("send_friend_request", { p_code: raw }); if (sn.error) throw sn.error;
    const res = (sn.data || [])[0] || { status: "not_found" };
    if (res.status === "sent") toast("申請を送りました。相手が承認すると、友達になります");
    else if (res.status === "friends") toast((res.owner_name || "友達") + "さんと、友達になりました");
    else toast(CODE_ST[res.status] || "申請できませんでした。");
    FR.loaded = false;
    return true;
  }

  // 招待リンク（/f/12文字）で開いたら、トークンを覚えて、URLをトップに戻す
  (function () {
    const m = location.pathname.match(/^\/f\/([0-9a-fA-F]{12})\/?$/);
    if (m) { PENDING = m[1].toLowerCase(); try { localStorage.setItem(K_INV, PENDING) } catch (e) {} try { history.replaceState(null, "", "/") } catch (e) {} }
  })();

  // 「友達」タブを足す
  const FRIEND_ICON = '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.4"/><path d="M3 19c0-3.2 2.7-5 6-5s6 1.8 6 5M15 14.2c.7-.2 1.3-.3 2-.3 2.6 0 4 1.5 4 4.1"/>';
  ICON.friends = FRIEND_ICON;
  TABS.splice(Math.max(0, TABS.findIndex(t => t[0] === "menu")), 0, ["friends", "友達", "--p-abs"]);
  window.vFriends = vFriends;

  /* ---------- ポイントの計算は points.js（キャラ育成と共通） ---------- */
  const computePoints = opt => window.computePoints(opt);

  /* ---------- ポイントを送る（「見せる」がONのときだけ） ---------- */
  let syncTimer = null;
  function readSynced() { try { const v = JSON.parse(localStorage.getItem(K_SYNC) || "null"); return v && v.u === (A.user && A.user.id) ? v.m : {} } catch (e) { return {} } }
  function writeSynced(m) { try { localStorage.setItem(K_SYNC, JSON.stringify({ u: A.user.id, m })) } catch (e) {} }
  async function syncPoints(force) {
    if (!A.user || !FR.profile || !FR.profile.share) return;
    const all = computePoints({ sync: true }), from = addD(today(), -61), cur = {};
    Object.keys(all).forEach(d => { if (d >= from) cur[d] = all[d] });
    const last = force ? {} : readSynced();
    const up = Object.keys(cur).filter(d => last[d] !== cur[d]).map(d => ({ user_id: A.user.id, day: d, points: cur[d], trained: true }));
    const del = Object.keys(last).filter(d => !(d in cur));
    try {
      if (up.length) { const r = await SB.from("daily_points").upsert(up, { onConflict: "user_id,day" }); if (r.error) throw r.error }
      if (del.length) { const r = await SB.from("daily_points").delete().eq("user_id", A.user.id).in("day", del); if (r.error) throw r.error }
      writeSynced(cur);
    } catch (e) { /* つながらないときは、次の機会に送る */ }
  }
  function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(() => syncPoints(false), 4000) }
  const _saveDay = window.saveDay;
  window.saveDay = function (date) { _saveDay.apply(this, arguments); try { scheduleSync(); schedulePing(date) } catch (e) {} };

  /* ---------- 友達の「ジムに行ったよ」通知 ----------
     送る側：今日の記録に中身が入ったら、1日1回だけサーバーに知らせる（「見せる」がONのときだけ）。
     受け取る側：この端末で通知をONにする。2026-12-09 全員に公開。自分だけに戻すときは PUSH_ALL を false にする。 */
  const PUSH_ALL = true, K_PUSH = "kt.push", K_PINGED = "kt.pinged";
  const pushUI = () => PUSH_ALL || (typeof PREVIEW !== "undefined" && PREVIEW);
  const PUSH_KEY = (window.APP_CONFIG && window.APP_CONFIG.PUSH_PUBLIC_KEY) || "";
  const PUSH_OK = !!(PUSH_KEY && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window);
  const lsGet = k => { try { return localStorage.getItem(k) } catch (e) { return null } };
  const lsSet = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch (e) {} };

  async function callNotify(body) {
    const token = await accessToken(); if (!token) return null;
    const r = await fetch("/api/notify-gym", { method: "POST", headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return r.ok ? r.json() : null;
  }
  let pingTimer = null;
  function schedulePing(date) {
    if (date !== today() || !A.user) return;
    clearTimeout(pingTimer); pingTimer = setTimeout(ping, 6000);
  }
  async function ping() {
    const day = today(), key = A.user && A.user.id + " " + day;
    if (!key || !FR.profile || !FR.profile.share || lsGet(K_PINGED) === key) return;
    if (!(S.days[day] || []).some(e => e.sets.some(filledSet))) return;
    try { if (await callNotify({ day })) lsSet(K_PINGED, key) } catch (e) { /* つながらないときは、次の入力のときに送る */ }
  }

  const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const pushOn = () => PUSH_OK && Notification.permission === "granted" && !!A.user && lsGet(K_PUSH) === A.user.id;
  async function saveSub(sub) {
    const j = sub.toJSON();
    const r = await SB.rpc("save_push_sub", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_lang: window.I18N && I18N.lang === "en" ? "en" : "ja" });
    if (r.error) throw r.error;
  }
  async function pushEnable() {
    if (FR.pushBusy) return; FR.pushBusy = true;
    try {
      const perm = await Notification.requestPermission();   // 端末の「許可しますか？」。押した直後でないと出ない
      if (perm === "granted") {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUSH_KEY) });
        await saveSub(sub); lsSet(K_PUSH, A.user.id); toast("通知をONにしました");
      } else toast("通知が許可されませんでした");
    } catch (e) { toast("通知をONにできませんでした。時間をおいて、もう一度お試しください。") }
    FR.pushBusy = false; render();
  }
  async function pushDisable(quiet) {
    if (!PUSH_OK || lsGet(K_PUSH) === null) return;
    lsSet(K_PUSH, null);
    try {
      const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription();
      if (sub) { await SB.rpc("remove_push_sub", { p_endpoint: sub.endpoint }); await sub.unsubscribe() }
    } catch (e) {}
    if (!quiet) { toast("通知をOFFにしました"); render() }
  }
  window.pushOff = () => pushDisable(true);   // ログアウトのときに呼ぶ（次に使う人の端末に、通知が届かないように）

  function pushHTML() {
    if (!pushUI() || !PUSH_KEY) return "";
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    let body;
    if (!PUSH_OK) body = `<p class="fr-note">${ios ? "iPhoneは、ホーム画面に追加したアプリから開くと、通知をONにできます。" : "このブラウザは、通知に対応していません。"}</p>`;
    else if (Notification.permission === "denied") body = `<p class="fr-note">通知がブロックされています。端末かブラウザの設定で、このアプリの通知を許可してください。</p>`;
    else {
      const on = pushOn();
      body = `<div class="fr-row"><span class="fr-tog"><button data-fr="push" data-v="${on ? "off" : "on"}" aria-pressed="${on}" aria-label="友達の通知"></button><span>通知：${on ? "ON" : "OFF"}</span></span>${on ? `<button class="btn sm" data-fr="push-test" style="margin-left:auto">試しに鳴らす</button>` : ""}</div>
        <p class="fr-note">友達が、その日はじめて記録を付けると、この端末に通知が届きます（おたがいに「友達に見せる」がONのとき）。音は、端末の通知の設定のとおりです。</p>`;
    }
    return `<div class="card"><h2>友達がジムに行ったら通知</h2>${body}</div>`;
  }
  navigator.serviceWorker && navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.type === "open-friends") { S.tab = "friends"; FR.loaded = false; render() } });

  /* ---------- データの読み込み ---------- */
  const rangeFrom = () => { const t = today(); const ms = t.slice(0, 7) + "-01", w = addD(t, -13); return ms < w ? ms : w };
  async function load() {
    if (!A.user || FR.loading) return; FR.loading = true; FR.msg = ""; render();
    try {
      const [p, fl, bl, iv, ac] = await Promise.all([
        SB.from("profiles").select("display_name,share").eq("user_id", A.user.id).maybeSingle(),
        SB.rpc("list_friends"), SB.rpc("list_blocks"),
        SB.from("friend_invites").select("token,expires_at,created_at,note,max_uses,use_count").is("used_by", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }),
        SB.rpc("friends_activity", { p_from: rangeFrom(), p_to: today() })]);
      if (p.error || fl.error || bl.error || iv.error || ac.error) throw new Error("load");
      FR.profile = p.data || null; FR.friends = fl.data || []; FR.blocks = bl.data || []; FR.invites = (iv.data || []).filter(i => i.use_count < i.max_uses); FR.act = ac.data || [];
      FR.loaded = true;
      const nw = await SB.rpc("take_invite_news");
      (nw.data || []).forEach(n => toast((n.friend_name || "だれか") + "さんが、招待を使って友達になりました"));
      if (CODE_UI && FR.profile) {   // 読めなくても、友達タブのほかの部分は出す
        const [mc, rq] = await Promise.all([SB.rpc("my_friend_code"), SB.rpc("list_friend_requests")]);
        FR.code = mc.error ? null : mc.data; FR.requests = rq.error ? [] : (rq.data || []); FR.codeErr = !!(mc.error || rq.error); FR.codeMissing = !!(mc.error && mc.error.code === "PGRST202");   // データベースの準備(friend_codes.sql)がまだなら、今まで通り招待リンクを出す
      }
      if (FR.profile && FR.profile.share) syncPoints(false);
    } catch (e) { FR.msg = "読み込めませんでした。電波を確認して、「更新」を押してください。" }
    FR.loading = false; render();
  }

  /* ---------- 画面 ---------- */
  const style = document.createElement("style");
  style.textContent = `
  .fr-note{font-size:12px;color:var(--muted);line-height:1.6;margin:8px 0 0}
  .fr-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .fr-seg{display:flex;gap:6px;margin-bottom:10px}
  .fr-seg button{flex:1;padding:9px;border:1px solid var(--line);background:var(--surface);border-radius:var(--r);font-weight:900;color:var(--muted)}
  .fr-seg button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:#fff}
  .fr-rk{display:grid;grid-template-columns:28px 80px 1fr 64px;align-items:center;gap:8px;margin:9px 0}
  .fr-rk .no{font-family:var(--f-display);font-weight:800;font-size:18px;color:var(--muted);text-align:center}
  .fr-rk .nm{font-weight:900;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .fr-rk .bar{height:14px;background:var(--s2);border-radius:99px;overflow:hidden}
  .fr-rk .bar i{display:block;height:100%;border-radius:99px}
  .fr-rk .pt{text-align:right;font-family:var(--f-display);font-weight:800;font-size:20px;line-height:1}
  .fr-rk .pt small{display:block;font-size:11px;color:var(--muted);font-family:var(--f-body);font-weight:500}
  .fr-rk.me .nm,.fr-rk.me .no{color:var(--gold)}
  .fr-strip{display:grid;grid-template-columns:64px repeat(14,1fr);gap:3px;align-items:center;margin:5px 0}
  .fr-strip .nm{font-size:12px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .fr-strip i{display:block;aspect-ratio:1;border-radius:4px;background:var(--s2)}
  .fr-strip.hd span{font-size:9px;color:var(--muted);text-align:center;font-family:var(--f-display)}
  .fr-cal{display:grid;grid-template-columns:repeat(7,1fr);gap:5px}
  .fr-cal .w{font-size:11px;color:var(--muted);text-align:center;font-weight:900}
  .fr-cal button{aspect-ratio:1;border:1px solid var(--line);background:var(--s2);border-radius:6px;padding:2px;display:flex;flex-direction:column;align-items:center;justify-content:space-between;font-size:12px;font-weight:900;color:var(--ink)}
  .fr-cal button.sel{border-color:var(--gold);box-shadow:0 0 0 2px rgba(255,194,26,.35)}
  .fr-cal button.today{border-color:var(--accent)}
  .fr-cal .dots{display:flex;gap:2px;flex-wrap:wrap;justify-content:center;min-height:9px}
  .fr-cal .dots i{width:7px;height:7px;border-radius:50%}
  .fr-cal .e{visibility:hidden}
  .fr-leg{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:8px;font-size:12px;font-weight:900}
  .fr-leg i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:4px}
  .fr-fr{display:flex;align-items:center;gap:8px;padding:9px 0;border-top:1px solid var(--line)}
  .fr-fr:first-of-type{border-top:0}
  .fr-fr .nm{flex:1;min-width:0;font-weight:900}
  .fr-fr .nm small{display:block;font-weight:500;color:var(--muted);font-size:11px}
  .fr-name{display:flex;gap:6px}
  .fr-name input{flex:1;min-width:0;padding:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:var(--r);font-weight:700}
  .fr-link{display:flex;gap:6px;margin-top:8px}
  .fr-link code{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:9px;font-size:12px}
  .fr-tog{display:inline-flex;align-items:center;gap:8px;font-weight:900;font-size:14px}
  .fr-tog button{width:46px;height:26px;border-radius:99px;border:0;background:#3a3f4a;position:relative;transition:.2s}
  .fr-tog button::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:.2s}
  .fr-tog button[aria-pressed=true]{background:var(--ok)}
  .fr-tog button[aria-pressed=true]::after{left:23px}
  .fr-who{margin-top:10px;font-size:14px;font-weight:700;line-height:1.7}
  .fr-new{border:2px solid var(--accent);background:rgba(255,75,31,.08);border-radius:var(--r);padding:12px;margin-top:12px;animation:frflash 1.4s ease}
  @keyframes frflash{0%{box-shadow:0 0 0 0 rgba(255,75,31,.6)}100%{box-shadow:0 0 0 14px rgba(255,75,31,0)}}
  .fr-tag{display:inline-block;background:var(--accent);color:#fff;font-size:11px;font-weight:900;border-radius:99px;padding:2px 10px;margin-right:6px}
  .fr-tag.sm{background:var(--gold);color:#1a1200}
  .fr-tag.grp{background:#2f7bff}
  .fr-tag.one{background:#3a3f4a}
  .fr-kind{display:flex;gap:14px;flex-wrap:wrap;margin:0 0 8px;font-size:14px;font-weight:900}
  .fr-kind label{display:flex;align-items:center;gap:6px}
  .fr-memo{font-size:15px}
  .fr-old{border-top:1px solid var(--line);padding:10px 0}
  .fr-oldh{display:flex;align-items:center;gap:8px;justify-content:space-between}
  .fr-oldh small{display:block;color:var(--muted);font-size:11px;font-weight:500}
  .fr-qr{width:200px;height:200px;margin:4px auto 8px;background:#fff;border-radius:10px;padding:16px;box-sizing:border-box}
  .fr-qr svg{width:100%;height:100%;display:block}
  .fr-code{text-align:center;font-family:var(--f-display);font-weight:800;font-size:38px;letter-spacing:3px;user-select:all}
  .fr-codebtn{justify-content:center;margin-top:6px}
  #fr-codein{font-size:20px;letter-spacing:2px;font-family:var(--f-display)}
  .fr-reqs{border:2px solid var(--accent)}
  .fr-req{padding:8px 0;border-top:1px solid var(--line)}.fr-req:first-of-type{border-top:0}
  .fr-req>b{display:block;font-size:19px;margin-bottom:8px}
  .fr-ok{display:block;width:100%;padding:17px;font-size:19px}
  .fr-sub{margin-top:8px}.fr-sub>button{flex:1}
  @media (prefers-reduced-motion: reduce){.fr-new{animation:none}}
  `;
  document.head.appendChild(style);

  const COLORS = ["#ff4b1f", "#2f7bff", "#16c784", "#a35cff", "#ffa412", "#14b8e6", "#ff6ec7", "#7c8494"];
  function rangeDates() { const t = today(); return FR.range === "week" ? [addD(t, -6), t] : [t.slice(0, 7) + "-01", t] }

  // 順位表の元になる、人ごとの {名前, ポイント, 行った日数}
  function board() {
    const [a, b] = rangeDates(), me = computePoints();
    const mine = Object.keys(me).filter(d => d >= a && d <= b);
    const rows = [{ id: A.user.id, name: (FR.profile && FR.profile.display_name) || "あなた", me: true, pts: mine.reduce((t, d) => t + me[d], 0), days: mine.length }];
    const by = {};
    FR.act.forEach(r => { if (r.user_id === A.user.id || r.day < a || r.day > b) return; const o = by[r.user_id] || (by[r.user_id] = { id: r.user_id, name: r.display_name, pts: 0, days: 0 }); o.pts += r.points; if (r.trained) o.days++ });
    return rows.concat(Object.values(by)).sort((x, y) => y.pts - x.pts);
  }

  function rankHTML() {
    const rows = board(), max = Math.max(1, ...rows.map(r => r.pts));
    const hide = hideRank(), shown = hide ? rows.filter(r => r.me) : rows;
    const list = shown.map((r, k) => `<div class="fr-rk${r.me ? " me" : ""}"><span class="no">${hide ? "" : (rows.indexOf(r) + 1)}</span><span class="nm">${esc(r.name)}</span><span class="bar"><i style="width:${r.pts / max * 100}%;background:${r.me ? "#fff" : COLORS[(rows.indexOf(r)) % COLORS.length]}"></i></span><span class="pt">${r.pts}<small>pt ・ ${r.days}日</small></span></div>`).join("");
    const mutual = rows.length - 1;
    return `<div class="card"><h2>${FR.range === "week" ? "週間ランキング（直近7日）" : "月間ランキング（今月）"}</h2>
      <div class="fr-seg"><button data-fr="range" data-v="week" aria-pressed="${FR.range === "week"}">週間</button><button data-fr="range" data-v="month" aria-pressed="${FR.range === "month"}">月間</button></div>
      ${list}
      ${hide ? `<p class="fr-note">順位を隠しています（自分の点だけ表示）。</p>` : (mutual === 0 ? `<p class="fr-note">まだ、見られる友達がいません。${CODE_UI ? "友達を追加して" : "友達を招待して"}、おたがいに「見せる」をONにすると、ここに並びます。</p>` : "")}
      <div class="fr-row" style="margin-top:10px"><span class="fr-tog"><button data-fr="hide" aria-pressed="${hide}" aria-label="順位を隠す"></button><span>順位を隠す</span></span></div>
      <p class="fr-note">ポイントは、重さを自分のベストと比べて点にしたものです。回数を入れたセットが3つ以上の日は、＋100点が入ります。種目・重さ・回数は、友達には見えません。</p></div>`;
  }

  function calHTML() {
    const t = today(), people = [{ id: A.user.id, name: "あなた", c: "#ffffff" }];
    const friendsShown = [...new Set(FR.act.filter(r => r.user_id !== A.user.id).map(r => r.user_id))];
    friendsShown.forEach((id, k) => people.push({ id, name: (FR.act.find(r => r.user_id === id) || {}).display_name || "", c: COLORS[k % COLORS.length] }));
    const mine = computePoints(), has = {};
    Object.keys(mine).forEach(d => (has[d] = has[d] || new Set()).add(A.user.id));
    FR.act.forEach(r => { if (r.user_id !== A.user.id && r.trained) (has[r.day] = has[r.day] || new Set()).add(r.user_id) });
    const strip = people.map(p => `<div class="fr-strip"><span class="nm">${esc(p.name)}</span>${Array.from({ length: 14 }, (_, i) => { const d = addD(t, i - 13); return `<i style="${has[d] && has[d].has(p.id) ? "background:" + p.c : ""}"></i>` }).join("")}</div>`).join("");
    const hd = `<div class="fr-strip hd"><span></span>${Array.from({ length: 14 }, (_, i) => `<span>${parseD(addD(t, i - 13)).getDate()}</span>`).join("")}</div>`;
    const y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7)), first = new Date(y, m - 1, 1), n = new Date(y, m, 0).getDate(), lead = (first.getDay() + 6) % 7;
    let cells = ((window.I18N && I18N.wd) || "月火水木金土日".split("")).map(w => `<div class="w">${w}</div>`).join("") + `<div class="e"></div>`.repeat(lead);
    for (let d = 1; d <= n; d++) {
      const key = t.slice(0, 7) + "-" + pad2(d), fut = key > t, ids = fut ? [] : people.filter(p => has[key] && has[key].has(p.id));
      cells += `<button data-fr="day" data-v="${key}" class="${key === FR.sel ? "sel " : ""}${key === t ? "today" : ""}" ${fut ? "disabled style=\"opacity:.35\"" : ""}><span>${d}</span><span class="dots">${ids.map(p => `<i style="background:${p.c}"></i>`).join("")}</span></button>`;
    }
    const sel = FR.sel || t, who = people.filter(p => has[sel] && has[sel].has(p.id)).map(p => p.name);
    return `<div class="card"><h2>行った日</h2>${hd}${strip}</div>
      <div class="card"><h2>${m}月のカレンダー</h2><div class="fr-leg">${people.map(p => `<span><i style="background:${p.c}"></i>${esc(p.name)}</span>`).join("")}</div><div class="fr-cal">${cells}</div>
      <div class="fr-who"><b>${Number(sel.slice(5, 7))}/${Number(sel.slice(8))}</b>　${who.length ? "行った人： " + who.map(esc).join(SEP) : "この日は、だれも行ってないよ"}</div></div>`;
  }

  // 開いた・閉じたを覚える1枚（交換コード用）
  function addHTML() {
    if (!CODE_UI || FR.codeMissing) return "";
    const U = typeof UI2 !== "undefined" && UI2, open = "code" in FR.open ? FR.open.code : !FR.friends.length;
    return U ? `<details class="card fr-acc" data-sec="code"${open ? " open" : ""}><summary><h2>友達を追加する</h2><small>QR・8けたのコード</small></summary><div class="fr-accb">${codeHTML()}</div></details>`
      : `<div class="card"><h2>友達を追加する</h2>${codeHTML()}</div>`;
  }

  function manageHTML() {
    const p = FR.profile, since = s => { const d = new Date(s); return (d.getMonth() + 1) + "/" + d.getDate() + " から" };
    const friends = FR.friends.length ? FR.friends.map(f => `<div class="fr-fr"><span class="nm">${esc(f.display_name || "（名前なし）")}<small>${since(f.since)}${f.they_share ? "" : "　・　相手は「見せる」がOFF"}</small></span><button class="btn sm" data-fr="unfriend" data-v="${f.friend_id}" data-n="${esc(f.display_name)}">友達をやめる</button><button class="btn sm" data-fr="block" data-v="${f.friend_id}" data-n="${esc(f.display_name)}">ブロック</button></div>`).join("") : `<p class="fr-note" style="margin:0">まだ友達がいません。</p>`;
    const blocks = FR.blocks.length ? `<h2 style="margin-top:14px">ブロック中</h2>${FR.blocks.map(b => `<div class="fr-fr"><span class="nm">${esc(b.display_name || "（名前なし）")}</span><button class="btn sm" data-fr="unblock" data-v="${b.user_id}">解除</button></div>`).join("")}` : "";
    const fmtT = s => { const d = new Date(s); return (d.getMonth() + 1) + "/" + d.getDate() + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) };
    const linkRow = i => { const url = location.origin + "/f/" + i.token; return `<div class="fr-link"><code>${esc(url)}</code><button class="btn sm" data-fr="copy" data-v="${esc(url)}">コピー</button>${navigator.share ? `<button class="btn sm" data-fr="share" data-v="${esc(url)}">送る</button>` : ""}</div>` };
    const leftDays = i => Math.max(0, Math.ceil((new Date(i.expires_at) - Date.now()) / DAY));
    const sorted = FR.invites.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const fresh = FR.newInvite ? sorted.find(i => i.token === FR.newInvite) : null;
    const rest = sorted.filter(i => i !== fresh);
    const full = sorted.length >= 5;
    const grp = i => i.max_uses > 1 ? `<span class="fr-tag grp">グループ用　${i.use_count}/${i.max_uses}人が使用</span>` : `<span class="fr-tag one">1人用</span>`;
    const freshBox = fresh ? `<div id="fr-new" class="fr-new"><span class="fr-tag">いま作ったリンク</span>${grp(fresh)}${fresh.note ? `<b class="fr-memo">${esc(fresh.note)}用</b>` : ""}${linkRow(fresh)}<p class="fr-note" style="margin:6px 0 0">${fresh.max_uses > 1 ? `このリンクは、<b>${fresh.max_uses}人まで</b>使えます。あと${leftDays(fresh)}日で切れます。信頼できるグループにだけ、送ってください。` : `このリンクは<b>1人だけ</b>使えます。次の友達には、もう一度「新しいリンクを作る」を押して、別のリンクを作ってください。`}</p></div>` : "";
    const restBox = rest.length ? `<h2 style="margin:16px 0 6px">使っていないリンク（${sorted.length}/5本）</h2>${rest.map((i, k) => `<div class="fr-old"><div class="fr-oldh"><span>${k === 0 && !fresh ? `<span class="fr-tag sm">いちばん新しい</span>` : ""}${grp(i)}<b>${i.note ? esc(i.note) + "用" : "メモなし"}</b><small>${fmtT(i.created_at)} に作成 ・ あと${leftDays(i)}日</small></span><button class="btn sm" data-fr="revoke" data-v="${esc(i.token)}">削除</button></div>${linkRow(i)}</div>`).join("")}` : "";
    const kind = FR.kind === "5" ? "5" : "1";
    // 新しい画面では、「招待」「友達」「あなたの設定」は、押すと開く（ふだんは1行で、すっきり）
    const U = typeof UI2 !== "undefined" && UI2;
    const sec = (k, title, sub, inner, forceOpen) => U
      ? `<details class="card fr-acc" data-sec="${k}"${(k in FR.open ? FR.open[k] : forceOpen) ? " open" : ""}><summary><h2>${title}</h2><small>${sub}</small></summary><div class="fr-accb">${inner}</div></details>`
      : `<div class="card"><h2>${title}</h2>${inner}</div>`;
    const tail = sec("fr", "友達", FR.friends.length ? FR.friends.length + "人" : "まだいません", `${friends}${blocks}
        <p class="fr-note">「友達をやめる」でおたがいに見えなくなります。「ブロック」すると、友達から消えて、${CODE_UI ? "申請も" : "招待も"}使えなくなります。</p>`)
      + sec("set", "あなたの設定", "表示名・友達に見せる：" + (p && p.share ? "ON" : "OFF"), `
        <div class="fr-name"><input id="fr-name" maxlength="12" value="${esc(p ? p.display_name : "")}" placeholder="表示名（12文字まで）" aria-label="表示名"><button class="btn" data-fr="savename">保存</button></div>
        <p class="fr-note">友達に表示される名前です。メールアドレスは、友達には見えません。</p>
        <div class="fr-row" style="margin-top:12px"><span class="fr-tog"><button data-fr="share" data-v="${p && p.share ? "off" : "on"}" aria-pressed="${!!(p && p.share)}" aria-label="友達に見せる"></button><span>友達に見せる：${p && p.share ? "ON" : "OFF"}</span></span></div>
        <p class="fr-note">ONにすると、あなたの「行った日」と「ポイント」が、友達に見えます（種目・重さ・回数・体重は見えません）。<b>おたがいにONのときだけ</b>、友達の分も見られます。OFFにすると、送ったデータは消えます。</p>
        <p class="fr-note">ONのあなたが、その日はじめて記録を付けると、通知をONにしている友達に「（表示名）さんがジムに行ったよ」と届きます。知らせたくないときは、OFFにしてください。</p>`);
    if (CODE_UI && !FR.codeMissing) return tail;   // 「友達を追加する」は、見つけやすいように画面の上に出す（addHTML）
    return sec("inv", "友達を招待する", "リンクを作って送る", `
        <p class="fr-note" style="margin:0 0 8px">リンクは、2種類から選べます。<br><b>1人用</b>：1人だけ使えて、7日で切れます。1人の友達につき、1本ずつ作ります。<br><b>グループ用</b>：5人まで使えて、3日で切れます。LINEのグループなどに、1本送れます（同時に2本まで）。<br>使い終わったリンクは、自動で一覧から消えます。</p>
        <div class="fr-kind"><label><input type="radio" name="fr-kind" value="1" ${kind === "1" ? "checked" : ""}> 1人用（7日）</label><label><input type="radio" name="fr-kind" value="5" ${kind === "5" ? "checked" : ""}> グループ用（5人まで・3日）</label></div>
        ${kind === "5" ? `<p class="fr-note" style="margin:0 0 8px"><b>グループ用リンクは、転送されると、知らない人も入れてしまいます。</b>信頼できるグループにだけ送ってください。</p>` : ""}
        <div class="fr-name"><input id="fr-invnote" maxlength="12" value="${esc(FR.draft || "")}" placeholder="${kind === "5" ? "どのグループ？（メモ・任意）" : "だれに送る？（メモ・任意）"}" aria-label="招待のメモ"><button class="btn grad" data-fr="invite" ${FR.busy || full ? "disabled" : ""}>新しいリンクを作る</button></div>
        <p class="fr-note" style="margin:4px 0 0">メモは、あなただけに見えます（友達には見えません）。${full ? "<b>使っていないリンクが5本あるので、いまは新しく作れません。使われるか、削除すると、作れます。</b>" : ""}</p>
        ${freshBox}${restBox}
        <p class="fr-note">友達は最大30人です（いま ${FR.friends.length}人）。名前やメールアドレスで、友達を探すことはできません。</p>`, !!fresh)
      + tail;
  }

  function requestsHTML() {
    const rq = FR.requests || [];
    if (!CODE_UI || !rq.length) return "";
    return `<div class="card fr-reqs"><h2>友達の申請（${rq.length}件）</h2>${rq.map(r => `<div class="fr-req"><b>${esc(r.from_name || "（名前なし）")}</b><button class="btn grad fr-ok" data-fr="req-ok" data-v="${esc(r.from_id)}">承認する</button><div class="fr-row fr-sub"><button class="btn" data-fr="req-no" data-v="${esc(r.from_id)}">断る</button><button class="btn" data-fr="req-block" data-v="${esc(r.from_id)}" data-n="${esc(r.from_name)}">ブロック</button></div></div>`).join("")}
      <p class="fr-note">承認するまで、友達にはなりません。断ったことは、相手には知らせません。</p></div>`;
  }

  function codeHTML() {
    const c = FR.code;
    const mine = c ? `${qrSvg(codeUrl(c))}<div class="fr-code">${fmtCode(c)}</div>
        <div class="fr-row fr-codebtn"><button class="btn" data-fr="copy" data-v="${esc(fmtCode(c))}">コピー</button>${navigator.share ? `<button class="btn" data-fr="share" data-v="${esc(codeUrl(c))}">送る</button>` : ""}<button class="btn sm" data-fr="code-reset">作り直す</button></div>
        <p class="fr-note">相手にQRをカメラで読み取ってもらうか、8けたの数字を伝えてください。<b>あなたが承認するまで、友達にはなりません。</b>知らない人に広まったら、「作り直す」と古いコードは使えなくなります。</p>`
      : `<p class="msg" style="margin-top:0">${FR.codeErr ? "コードを読み込めませんでした。少し待って、「更新」を押してください。" : "読み込み中…"}</p>`;
    return `${mine}
        <h2 style="margin:16px 0 6px">相手のコードを入れる</h2>
        <div class="fr-name"><input id="fr-codein" inputmode="numeric" autocomplete="off" maxlength="9" value="${esc(FR.codeDraft || "")}" placeholder="数字8けた" aria-label="相手の交換コード"><button class="btn grad" data-fr="code-find" ${FR.busy ? "disabled" : ""}>さがす</button></div>
        <p class="fr-note">友達は最大30人です（いま ${FR.friends.length}人）。名前やメールアドレスで、友達を探すことはできません。</p>`;
  }

  async function findCode() {
    if (FR.busy) return;
    const raw = String((document.getElementById("fr-codein") || {}).value || "").trim();
    if (raw.replace(/[^0-9０-９]/g, "").length !== 8) return toast("数字8けたを入れてください");
    FR.busy = true;
    try { if (await sendByCode(raw)) FR.codeDraft = "" } catch (e) { toast("うまくいきませんでした。もう一度お試しください。") }
    FR.busy = false;
    if (!FR.loaded) load(); else render();
  }

  function vFriends() {
    if (!A.user && A.pending) return `<p class="empty">読み込み中…</p>`;
    if (!A.user) return `<div class="card"><h2>友達</h2><p class="muted">友達機能は、ログインすると使えます。ログインすると、友達と「行った日」や「ポイント」を見せ合えます。</p><button class="btn grad" data-a="gomenu" data-v="data" style="width:100%;padding:12px">ログインする</button></div>`;
    if (FR.uid !== A.user.id) { FR.uid = A.user.id; FR.loaded = false; FR.profile = null; FR.friends = []; FR.blocks = []; FR.act = []; FR.invites = []; FR.code = null; FR.requests = []; FR.codeDraft = ""; FR.msg = "" }   // 別のアカウントのデータは、持ち越さない
    if (!FR.loaded) {
      if (FR.msg && !FR.loading) return `<div class="card"><p class="msg" style="margin-top:0">${esc(FR.msg)}</p><button class="btn" data-fr="reload">更新</button></div>`;
      if (!FR.loading) setTimeout(load, 0);
      return `<p class="empty">読み込み中…</p>`;
    }
    if (!FR.profile) return `<div class="card"><h2>友達</h2><p class="muted" style="margin-top:0">はじめに、友達に表示される名前を決めてください（12文字まで）。メールアドレスは、友達には見えません。</p>
      <div class="fr-name"><input id="fr-name" maxlength="12" placeholder="表示名" aria-label="表示名"><button class="btn grad" data-fr="makename">決める</button></div>${FR.msg ? `<p class="msg">${esc(FR.msg)}</p>` : ""}</div>`;
    const top = `<div class="fr-row" style="margin-bottom:10px"><b style="flex:1;font-size:16px">友達</b><button class="btn sm" data-fr="reload">更新</button></div>${FR.msg ? `<p class="msg">${esc(FR.msg)}</p>` : ""}${FR.profile.share ? "" : `<div class="banner" style="margin-bottom:12px"><b>「友達に見せる」がOFFです。ONにすると、友達の記録も見られます（おたがいさま）。<small style="display:block;font-weight:400;margin-top:4px">ONにすると、記録を付けたことが、友達に通知されることがあります。</small></b><button class="btn sm" data-fr="share" data-v="on">ONにする</button></div>`}`;
    return top + requestsHTML() + addHTML() + pushHTML() + rankHTML() + calHTML() + manageHTML();
  }

  /* ---------- 操作 ---------- */
  function say(t) { FR.msg = t; render() }
  async function savePoints(share) { /* ONのとき: 送る / OFFのとき: 送ったデータを消す */
    if (share) { try { localStorage.removeItem(K_SYNC) } catch (e) {} await syncPoints(true) }
    else { try { await SB.from("daily_points").delete().eq("user_id", A.user.id) } catch (e) {} try { localStorage.removeItem(K_SYNC) } catch (e) {} }
  }
  async function makeProfile(name) {
    name = String(name || "").trim();
    if (!name) return say("名前を入れてください。");
    if ([...name].length > 12) return say("名前は12文字までです。");
    const r = await SB.from("profiles").upsert({ user_id: A.user.id, display_name: name }, { onConflict: "user_id" });
    if (r.error) return say("保存できませんでした。もう一度お試しください。");
    FR.msg = ""; FR.loaded = false; load();
  }
  async function doInvite() {
    if (FR.busy) return;
    const memo = String((document.getElementById("fr-invnote") || {}).value || "").trim();   // 画面を描き直す前に、メモを読む
    if ([...memo].length > 12) return say("メモは12文字までです。");
    FR.busy = true; render();
    const r = await SB.rpc("create_invite", { p_note: memo || null, p_max: FR.kind === "5" ? 5 : 1 }); FR.busy = false;
    if (r.error) {
      const m = String(r.error.message || "");
      say(/friends_full/.test(m) ? "友達が30人います。これ以上は招待できません。" : /too_many_group_invites/.test(m) ? "グループ用リンクは、同時に2本までです。使い切るか、削除すると、新しく作れます。" : /too_many_invites/.test(m) ? "使っていないリンクが5本あります。使われるか、削除すると、新しく作れます。" : /need_profile/.test(m) ? "先に、表示名を決めてください。" : "リンクを作れませんでした。もう一度お試しください。");
      return;
    }
    FR.draft = "";
    FR.newInvite = (r.data && r.data[0] && r.data[0].token) || null;
    await load();
    setTimeout(() => { const el = document.getElementById("fr-new"); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }) }, 80);
  }
  async function copyText(t) { try { await navigator.clipboard.writeText(t); toast(/^http/.test(t) ? "リンクをコピーしました" : "コピーしました") } catch (e) { window.prompt("このリンクをコピーしてください", t) } }
  async function shareLink(url) {
    const msg = { title: "筋トレは力なり", text: "筋トレの記録アプリで、友達になろう！", url };
    if (navigator.share) { try { await navigator.share(msg); return } catch (e) { if (e && e.name === "AbortError") return } }
    copyText(url);
  }
  async function rpcDo(name, args, okMsg) { const r = await SB.rpc(name, args); if (r.error) return say("うまくいきませんでした。もう一度お試しください。"); toast(okMsg); FR.loaded = false; load() }

  // 1人用／グループ用の切り替え（メモの下書きは、描き直しで消えないように覚えておく）
  document.addEventListener("input", ev => { if (ev.target && ev.target.id === "fr-invnote") FR.draft = ev.target.value; if (ev.target && ev.target.id === "fr-codein") FR.codeDraft = ev.target.value });
  document.addEventListener("keydown", ev => { if (ev.key === "Enter" && ev.target && ev.target.id === "fr-codein") findCode() });
  document.addEventListener("toggle", ev => { const d = ev.target; if (d && d.matches && d.matches("details.fr-acc")) FR.open[d.dataset.sec] = d.open }, true);   // 開いた・閉じたを覚える（画面を描きなおしても、そのまま）
  document.addEventListener("change", ev => { const r = ev.target; if (r && r.name === "fr-kind") { FR.kind = r.value; render() } });
  document.addEventListener("click", async ev => {
    const b = ev.target.closest && ev.target.closest("[data-fr]"); if (!b) return;
    const a = b.dataset.fr, v = b.dataset.v;
    if (a === "range") { FR.range = v; render() }
    else if (a === "day") { FR.sel = v; render() }
    else if (a === "hide") { try { localStorage.setItem(K_HIDE, hideRank() ? "0" : "1") } catch (e) {} render() }
    else if (a === "reload") { FR.loaded = false; load() }
    else if (a === "makename") makeProfile((document.getElementById("fr-name") || {}).value);
    else if (a === "savename") {
      const name = String((document.getElementById("fr-name") || {}).value || "").trim();
      if (!name || [...name].length > 12) return say("名前は、1〜12文字で入れてください。");
      const r = await SB.from("profiles").update({ display_name: name }).eq("user_id", A.user.id);
      if (r.error) return say("保存できませんでした。"); toast("名前を保存しました"); FR.loaded = false; load();
    }
    else if (a === "share") {
      if (b.tagName === "BUTTON" && (v === "on" || v === "off")) {
        const on = v === "on"; const r = await SB.from("profiles").update({ share: on }).eq("user_id", A.user.id);
        if (r.error) return say("設定を変えられませんでした。"); FR.profile.share = on; await savePoints(on); toast(on ? "友達に見せるようにしました" : "友達に見せないようにしました（送ったデータは消しました）"); FR.loaded = false; load();
      } else shareLink(v);
    }
    else if (a === "invite") doInvite();
    else if (a === "push") { if (v === "on") pushEnable(); else pushDisable() }
    else if (a === "push-test") {
      let r = null; try { r = await callNotify({ test: true, day: today() }) } catch (e) {}
      toast(!(r && r.sent) ? "送れませんでした。通知をいったんOFFにして、もう一度ONにしてください。" : r.friends ? "今日か昨日行った友達の通知を、見本で送りました" : "今日も昨日も記録した友達がいないので、テストの通知を送りました");
    }
    else if (a === "code-find") findCode();
    else if (a === "code-reset") { if (await askChoice("コードを作り直す", "今のコードとQRは使えなくなり、まだ承認していない申請も消えます。作り直しますか？", [{ label: "作り直す", value: true, pri: true }, { label: "やめる", value: false }])) rpcDo("reset_friend_code", {}, "新しいコードにしました") }
    else if (a === "req-ok" || a === "req-no") {
      const r = await SB.rpc("respond_friend_request", { p_from: v, p_accept: a === "req-ok" });
      if (r.error) return say("うまくいきませんでした。もう一度お試しください。");
      toast(r.data === "ok" ? "友達になりました" : r.data === "declined" ? "申請を断りました" : CODE_ST[r.data] || "この申請は、もうありません。");
      FR.loaded = false; load();
    }
    else if (a === "req-block") { if (await askChoice("ブロックする", `${b.dataset.n || "この人"}さんをブロックしますか？ この人からの申請は届かなくなります。相手には知らせません。`, [{ label: "ブロックする", value: true, pri: true }, { label: "やめる", value: false }])) rpcDo("block_user", { p_user: v }, "ブロックしました") }
    else if (a === "copy") copyText(v);
    else if (a === "unfriend") { if (await askChoice("友達をやめる", `${b.dataset.n || "この人"}さんと、友達をやめますか？ おたがいに見えなくなります。`, [{ label: "友達をやめる", value: true, pri: true }, { label: "やめない", value: false }])) rpcDo("remove_friend", { p_friend: v }, "友達をやめました") }
    else if (a === "block") { if (await askChoice("ブロックする", `${b.dataset.n || "この人"}さんをブロックしますか？ 友達から消えて、${CODE_UI ? "申請も" : "招待も"}使えなくなります。相手には知らせません。`, [{ label: "ブロックする", value: true, pri: true }, { label: "やめる", value: false }])) rpcDo("block_user", { p_user: v }, "ブロックしました") }
    else if (a === "unblock") rpcDo("unblock_user", { p_user: v }, "ブロックを解除しました");
    else if (a === "revoke") { if (await askChoice("リンクを削除", "このリンクを削除しますか？ まだ使われていなければ、このリンクでは、友達になれなくなります。", [{ label: "削除する", value: true, pri: true }, { label: "やめる", value: false }])) { if (FR.newInvite === v) FR.newInvite = null; rpcDo("revoke_invite", { p_token: v }, "リンクを削除しました") } }
  });

  /* ---------- 招待リンクから来たとき ---------- */
  function askName() {
    return new Promise(res => {
      const el = document.createElement("div"); el.id = "dlg"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "表示名");
      el.innerHTML = `<div class="sh"><h2 style="margin:0">表示名を決めてください</h2><p style="margin:0">友達に表示される名前です（12文字まで）。メールアドレスは、友達には見えません。</p>
        <input id="dlg-name" maxlength="12" placeholder="表示名" style="padding:12px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:var(--r);font-weight:700">
        <div class="acts" style="flex-direction:column"><button class="btn grad" data-ok="1">決める</button><button class="btn" data-ok="0">やめる</button></div></div>`;
      el.addEventListener("click", ev => { const b = ev.target.closest("button[data-ok]"); if (!b) return; if (b.dataset.ok === "1") { const n = el.querySelector("#dlg-name").value.trim(); if (!n || [...n].length > 12) return; el.remove(); res(n) } else { el.remove(); res(null) } });
      document.body.appendChild(el); setTimeout(() => { const i = el.querySelector("#dlg-name"); i && i.focus() }, 50);
    });
  }
  const ST = { not_found: "このリンクは使えません。", used: "このリンクは、もう使われています（またはグループ用の人数がいっぱいです）。招待した人に、新しいリンクをもらってください。", expired: "このリンクは、期限が切れています。招待した人に、新しいリンクをもらってください。", self: "これは、あなた自身の招待リンクです。友達に送ってください。", unavailable: "このリンクでは、友達になれません。", already: "もう友達です。", my_full: "友達が30人います。これ以上は増やせません。", their_full: "相手の友達がいっぱいで、友達になれません。" };
  let handling = false;
  async function handlePending() {
    if (handling || !PENDING || !A.user || !A.ready) return; handling = true;
    const tok = PENDING;
    const clear = () => { PENDING = null; try { localStorage.removeItem(K_INV) } catch (e) {} };
    if (CODE_ALL) { clear(); toast("招待リンクは、使えなくなりました。相手のQRか8けたのコードで、申請してください"); handling = false; return }   // 前に配った招待リンクを開いた人へ
    try {
      let prof = (await SB.from("profiles").select("display_name").eq("user_id", A.user.id).maybeSingle()).data;
      if (!prof) {
        const name = await askName(); if (!name) { handling = false; return }   // やめても、リンクは覚えておく
        const r = await SB.from("profiles").upsert({ user_id: A.user.id, display_name: name }, { onConflict: "user_id" }); if (r.error) throw r.error;
      }
      const pk = await SB.rpc("peek_invite", { p_token: tok }); if (pk.error) throw pk.error;
      const row = (pk.data || [])[0] || { status: "not_found" };
      if (row.status !== "ok") { clear(); toast(ST[row.status] || "このリンクは使えません。"); handling = false; return }
      const yes = await askChoice("友達の招待", `${row.inviter_name || "だれか"}さんから、友達の招待が届いています。友達になりますか？ 友達になると、おたがいに「友達に見せる」をONにしたときだけ、「行った日」と「ポイント」が見えます。`, [{ label: "友達になる", value: true, pri: true }, { label: "やめる", value: false }]);
      if (!yes) { clear(); handling = false; return }
      const ac = await SB.rpc("accept_invite", { p_token: tok }); if (ac.error) throw ac.error;
      const res = (ac.data || [])[0] || { status: "not_found" }; clear();
      if (res.status === "ok") { toast((res.friend_name || "友達") + "さんと、友達になりました"); FR.loaded = false; S.tab = "friends"; render() }
      else toast(ST[res.status] || "友達になれませんでした。");
    } catch (e) { toast("うまくいきませんでした。リンクをもう一度開いてください。") }
    handling = false;
  }
  /* ---------- 交換コードのQR（/u/8けた）から来たとき ---------- */
  async function handleCode() {
    if (handling || !UCODE || !A.user || !A.ready) return; handling = true;
    const code = UCODE;
    try {
      const prof = (await SB.from("profiles").select("display_name").eq("user_id", A.user.id).maybeSingle()).data;
      if (!prof) {
        const name = await askName(); if (!name) { handling = false; return }   // やめても、コードは覚えておく
        const r = await SB.from("profiles").upsert({ user_id: A.user.id, display_name: name }, { onConflict: "user_id" }); if (r.error) throw r.error;
      }
      clearCode();
      await sendByCode(code);
      if (!FR.loaded) { S.tab = "friends"; render() }
    } catch (e) { clearCode(); toast("うまくいきませんでした。QRをもう一度読み取ってください。") }
    handling = false;
  }
  // ログインしていない人がQRから来たら、ログインをうながす
  if (UCODE) setTimeout(() => { if (UCODE && !A.user && !A.pending) { toast("友達のコードから来ました。ログインすると、申請できます"); S.tab = "menu"; S.menu = "data"; render() } }, 3000);
  setTimeout(() => { try { if (UCODE && A.user && A.ready) handleCode() } catch (e) {} }, 3500);

  // ログインが落ち着いたら、プロフィールを確かめて（「見せる」がONなら）ポイントを送る
  let profChecked = null;
  async function checkProfile() {
    if (!A.user || !A.ready || profChecked === A.user.id) return; profChecked = A.user.id;
    try {
      const r = await SB.from("profiles").select("display_name,share").eq("user_id", A.user.id).maybeSingle();
      if (!r.error) { FR.profile = r.data || null; if (FR.profile && FR.profile.share) syncPoints(false) }
      setTimeout(pnewsStart, 1200);
      if (pushOn()) {   // 端末の宛先は、ときどき変わるので、開くたびに送りなおす
        const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
        if (sub) await saveSub(sub); else lsSet(K_PUSH, null);
      }
    } catch (e) { profChecked = null }
  }

  /* ---------- 通知のすすめ（開いたときに、端末ごとに1回だけ） ----------
     通知は、本人がボタンを押して「許可」しないと届かない。そこで、友達が1人以上いるログイン中の人に、1回だけ案内を出す。
     ・「通知をONにする」を押したときに、端末の許可の画面が出る（開いた直後には出さない）。
     ・iPhoneでホーム画面に追加していない人には、追加のしかた。自分の「友達に見せる」がOFFの人には、設定へ行くボタン（勝手にONにはしない）。
     ・見たかどうかは、この端末だけに覚える（localStorage "kt.pushnews"）。?pushnews=1 で、もう一度出せる。
     ・2026-12-12 全員に公開。自分だけに戻すときは PNEWS_ALL を false にする。 */
  const PNEWS_ALL = true, K_PNEWS = "kt.pushnews";
  const pnewsForce = /[?&]pushnews=1(?:&|$)/.test(location.search);
  if (pnewsForce) { try { const u = new URL(location.href); u.searchParams.delete("pushnews"); history.replaceState(null, "", u.pathname + u.search + u.hash) } catch (e) {} }
  let pnewsStarted = false;
  const pnewsCSS = `
  #pnews{position:fixed;inset:0;z-index:90;overflow:auto;background:#ff4b1f;color:#0e0e10;display:flex;text-align:center;
    padding:calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 16px)}
  #pnews .in{margin:auto;width:100%;max-width:420px;display:flex;flex-direction:column;align-items:center}
  #pnews h2{font-size:min(7.1vw,28px);font-weight:900;font-style:italic;margin:0 0 16px;color:#0e0e10;line-height:1.35;width:100%;text-wrap:wrap;letter-spacing:0;word-break:keep-all}
  #pnews .ntf{width:100%;background:#0e0e10;color:#fff;border-radius:18px;padding:12px 14px;display:flex;gap:11px;align-items:center;text-align:left;position:relative;box-shadow:5px 5px 0 rgba(0,0,0,.25)}
  #pnews .ntf img{width:40px;height:40px;border-radius:9px;flex:none}
  #pnews .ntf b{display:block;font-size:12px;font-weight:700;color:#bbb}
  #pnews .ntf span{display:block;font-size:min(4.4vw,17px);font-weight:900;line-height:1.4}
  #pnews .ntf i{position:absolute;right:12px;top:9px;font:700 11px/1 var(--f-body,sans-serif);font-style:normal;color:#ff4b1f}
  #pnews .pnr{display:flex;flex-wrap:nowrap;align-items:center;gap:10px;width:100%;margin-top:18px;font-size:min(3.9vw,15px);font-weight:900;line-height:1.7;text-align:left}
  #pnews .pnr>div{min-width:0;flex:1;word-break:keep-all;overflow-wrap:anywhere}
  #pnews .pnr img{width:78px;height:92px;object-fit:contain;flex:none}
  #pnews .pnr span{display:block;margin-bottom:6px}
  #pnews .pnr span:last-child{margin-bottom:0}
  #pnews .pnr .safe{background:#0e0e10;color:#fff;padding:6px 10px;transform:skewX(-6deg)}
  #pnews button{margin-top:18px;width:100%;border:0;border-radius:14px;background:#0e0e10;color:#fff;font:900 19px/1 var(--f-body,sans-serif);padding:18px}
  #pnews button.sub{margin-top:8px;background:transparent;color:#0e0e10;font-size:15px;padding:12px;text-decoration:underline}
  #pnews p{font-size:13px;font-weight:700;margin:12px 0 0;color:#0e0e10;line-height:1.6}`;
  function pnewsBusy() {
    if (!A.user || !A.ready) return true;
    if (/[?&](code|invite)=/.test(location.search) || UCODE || PENDING) return true;
    const c = document.getElementById("cele"); if (c && c.classList.contains("show")) return true;
    const sh = document.getElementById("sheet"); if (sh && getComputedStyle(sh).display !== "none") return true;
    return !!(document.getElementById("news") || document.getElementById("dlg") || document.getElementById("pet-ov") || document.getElementById("pet-ob") || S.sel);
  }
  function pnewsStart() {
    if (pnewsStarted || !A.user) return;
    if (!pnewsForce && !(PNEWS_ALL || (typeof PREVIEW !== "undefined" && PREVIEW))) return;
    if (!PUSH_KEY || !pushUI()) return;
    if (!pnewsForce && lsGet(K_PNEWS) === A.user.id) return;
    pnewsStarted = true;
    (async () => {
      let fr = [];
      try { const r = await SB.rpc("list_friends"); if (r.error) throw r.error; fr = r.data || [] } catch (e) { return }
      if (!fr.length) return;   // 友達がいない人には出さない（友達ができたあとの、次に開いたときに出る）
      const name = ((fr.find(f => f.display_name) || {}).display_name) || "";
      for (let i = 0; i < 60 && pnewsBusy(); i++) await new Promise(r => setTimeout(r, 800));
      if (pnewsBusy() || !A.user) return;
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), standalone = navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
      let mode = "on";
      if (!PUSH_OK) { if (!ios || standalone) return; mode = "ios" }
      else if (Notification.permission === "denied" || pushOn()) return;
      else if (!FR.profile || !FR.profile.share) mode = "share";
      pnewsShow(mode, name);
    })();
  }
  function pnewsShow(mode, name) {
    const st = document.createElement("style"); st.textContent = pnewsCSS; document.head.appendChild(st);
    const el = document.createElement("div");
    el.id = "pnews"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "通知のお知らせ");
    const en = !!(window.I18N && I18N.lang === "en"), who = esc(name || (en ? "A friend" : "友達"));
    const lines = mode === "ios"
      ? `<span>iPhoneは、ホーム画面に追加したアプリから開くと、通知をONにできます。</span><span class="safe">Safariの共有ボタンから「ホーム画面に追加」。そのアプリを開いて、もう一度ログインしてください。</span>`
      : `<span>友達が、その日はじめて記録を付けると、スマホに届きます。</span><span class="safe">届くのは「行った」ことだけ。種目・重さ・回数は、送られません。</span>`;
    const note = mode === "share" ? "いまは「友達に見せる」がOFFなので、通知は届きません。ONにすると届くようになります（あなたが記録したときも、友達に通知されます）。" : "おたがいに「友達に見せる」がONのときだけ。いつでもOFFにできます。";
    const main = mode === "on" ? "通知をONにする" : mode === "share" ? "友達の画面で設定する" : "わかった";
    el.innerHTML = `<div class="in">
      <h2>友達がジムに行ったら、通知。</h2>
      <div class="ntf"><img src="/icons/icon-192.png" alt=""><div><b>${en ? "Kintore" : "筋トレは力なり"}</b><span>${who}さんがジムに行ったよ 💪</span></div><i>通知の例</i></div>
      <div class="pnr"><img src="/chars/goro_2.webp?v=3d1" alt=""><div>${lines}</div></div>
      <button type="button" data-k="main">${main}</button>
      ${mode === "ios" ? "" : '<button type="button" class="sub" data-k="later">あとで</button>'}
      <p>${note}</p></div>`;
    document.body.appendChild(el);
    const close = () => { el.remove(); st.remove() };
    el.querySelector('[data-k="main"]').addEventListener("click", () => {
      close();
      if (mode === "on") pushEnable();                                  // 押した直後なので、端末の許可の画面が出る
      else if (mode === "share") { S.tab = "friends"; FR.loaded = false; render() }
    });
    const later = el.querySelector('[data-k="later"]'); if (later) later.addEventListener("click", close);
    el.querySelector('[data-k="main"]').focus({ preventScroll: true });
    if (!pnewsForce) lsSet(K_PNEWS, A.user.id);
  }
  const _render = window.render;
  window.render = function () {
    _render.apply(this, arguments);
    try { if (A.user && A.ready) { setTimeout(checkProfile, 0); setTimeout(checkOwner, 0); if (PENDING && !handling) setTimeout(handlePending, 0); if (UCODE && !handling) setTimeout(handleCode, 0) } else if (!A.user) profChecked = null } catch (e) {}
  };
  setTimeout(() => { try { if (PENDING && A.user && A.ready) handlePending() } catch (e) {} }, 3500);
  // ログインしていない人が招待リンクで来たら、ログインをうながす
  if (PENDING && CODE_ALL) setTimeout(() => { if (PENDING && !A.user) { PENDING = null; try { localStorage.removeItem(K_INV) } catch (e) {} toast("招待リンクは、使えなくなりました。相手のQRか8けたのコードで、申請してください") } }, 3000);
  else if (PENDING) setTimeout(() => { if (PENDING && !A.user && !A.pending) { toast("招待リンクから来ました。ログインすると、友達になれます"); S.tab = "menu"; S.menu = "data"; _render() } }, 3000);
  if (location.hash === "#friends") { S.tab = "friends"; try { history.replaceState(null, "", "/") } catch (e) {} }   // 通知から開いたとき
  // 「友達」タブは、最初の画面を描いたあとに足している。ここで描きなおして、ログインしていなくても最初から出す
  render();
})();
