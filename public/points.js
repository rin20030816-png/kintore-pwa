"use strict";
/* ポイントの計算（仕様: docs/friends-spec.md）。友達機能とキャラ育成の両方が使います。
   app.js のあとに読み込み、window.computePoints を足すだけです（記録の保存や表示にはさわりません）。 */
(function () {
  const DAY = 864e5;
  const parseD = s => new Date(s + "T00:00:00");
  const ATT_PT = 100, ATT_MIN_SETS = 3;                            // 行った日ボーナス（点・必要なセット数）
  /* 行った日ボーナスを出す相手のスイッチ
     ・いまは「自分だけ」（お試し）。自分のアカウントでログインすると自動で入る。?att=1 で入り、?att=off で切れる。
     ・お試し中は、友達に送るポイントには足さない（自分の画面だけ変わる）。
     ・全員に出すとき：下の ATT_ALL を true にする。 */
  const ATT_ALL = false, ATT_KEY = "kt.att";
  const trial = (() => {
    try {
      const m = /[?&]att=(1|off)(?:&|$)/.exec(location.search);
      if (m) { localStorage.setItem(ATT_KEY, m[1] === "1" ? "1" : "0"); const u = new URL(location.href); u.searchParams.delete("att"); history.replaceState(null, "", u.pathname + u.search + u.hash) }
      return localStorage.getItem(ATT_KEY) === "1";
    } catch (x) { return false }
  })();
  const unset = () => { try { return localStorage.getItem(ATT_KEY) === null } catch (x) { return false } };
  if (!ATT_ALL && unset() && window.crypto && crypto.subtle) {
    // メールアドレスそのものは書かず、ハッシュだけを持つ（pet.js と同じ）
    const OWNER_HASH = "bde4922b46499f3541ca7a4172478e30cecbf6ee51b403d49eb4a4f0082ad24c";
    let tries = 0;
    const iv = setInterval(async () => {
      if (++tries > 150) return clearInterval(iv);
      const em = typeof A !== "undefined" && A && A.user && A.user.email; if (!em) return;
      clearInterval(iv);
      try {
        const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(em).trim().toLowerCase())))).map(b => b.toString(16).padStart(2, "0")).join("");
        if (h === OWNER_HASH) { localStorage.setItem(ATT_KEY, "1"); location.reload() }
      } catch (x) {}
    }, 2000);
  }
  const ZP = i => i < 0.4 ? 0 : i < 0.6 ? 5 : i < 0.75 ? 12 : i < 0.85 ? 20 : i < 0.95 ? 30 : 40;
  window.computePoints = function computePoints(opt) {             // opt.sync: 友達に送る値
    const days = Object.keys(S.days).filter(d => S.days[d].some(e => e.sets.length)).sort();
    const hist = {}, seen = {}, out = {};
    for (const d of days) {
      const td = parseD(d).getTime();
      let sets = 0, bon = 0, nSets = 0;
      for (const e of S.days[d]) {
        // 行った日の判定用：中身が入ったセットだけ数える（自重も数える。有酸素は時間か距離があれば、1回で足りる）
        nSets += isCardio(e.name) ? (e.sets.some(s => s.t > 0 || s.d > 0) ? ATT_MIN_SETS : 0) : e.sets.filter(s => s.r > 0).length;
        if (!e.sets.length || isBW(e.name) || isCardio(e.name)) continue;
        const h = hist[e.name] || (hist[e.name] = []), prior = seen[e.name] || 0;
        const rec = h.filter(x => x.t >= td - 90 * DAY).map(x => x.rm);
        const base = rec.length ? Math.max(...rec) : 0;          // 直近90日の最高の推定1RM
        const items = [], rms = [];
        e.sets.forEach(s => {
          if (s.a) return;                                         // 補助ありは数えない
          const f = info(e.name, d, s); if (!(s.r > 0) || !(f.L > 0)) return;
          rms.push(rmOf(f.L, Math.min(s.r, 10)));
          if (prior < 3 || !(base > 0)) return;                    // ベスト作りの期間（最初の3日分）は点なし
          const i = Math.min(1.1, f.L / base); if (i < 0.4) return;
          items.push({ p: ZP(i) + ((s.r >= 8 && i < 0.95) ? 10 : 0), heavy: i >= 0.95 });
        });
        if (prior >= 3 && base > 0) {
          let hv = 0;                                              // 1種目5セットまで（点の高い順）、95%以上は1日3セットまで
          const top = items.sort((a, b) => b.p - a.p).filter(x => { if (x.heavy) { if (hv >= 3) return false; hv++ } return true }).slice(0, 5);
          sets += top.reduce((t, x) => t + x.p, 0);
          const pr = prFlags(e, d);
          if (pr.some(f => f.max)) bon += 40; else if (pr.some(f => f.rm)) bon += 10;
          if (pr.some(f => f.oodai)) bon += 80;
        }
        if (rms.length) { h.push({ t: td, rm: Math.max(...rms) }); seen[e.name] = prior + 1 }
      }
      const attOn = ATT_ALL || (trial && !(opt && opt.sync));
      const att = attOn && nSets >= ATT_MIN_SETS ? ATT_PT : 0;       // 行った日ボーナス：1回目から、3セット以上の日は必ず入る
      out[d] = Math.round(Math.min(sets, 600) + bon + att);         // 1日のセット合計は600ptまで（ボーナスは別）
    }
    return out;                                                    // { 日付: ポイント }（記録のある日だけ）
  };
})();
