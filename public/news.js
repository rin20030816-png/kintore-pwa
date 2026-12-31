"use strict";
/* お知らせ（開いたときに、端末ごとに1回だけ出す）。いまの内容：記録画面に、自己ベストと前回の記録が出るようになった。
   ・下から出るカード。SINCE より前の記録がある人（前から使っている人）にだけ出す。ログイン中は、記録の読みこみが終わってから。ほかの画面（お祝い・進化など）が出ているときは待つ。
   ・見たかどうかは、この端末だけに覚える（localStorage "kt.news"）。?news=1 で、もう一度出せる。
   ・次のお知らせに差しかえるときは、ID・SINCE・UNTIL と中身を変えて、英語の文を i18n-en.js に足す。やめるときは、index.html の <script src="/news.js"> を消す。 */
(function () {
  const ID = "record-1", UNTIL = "2027-01-31", KEY = "kt.news";
  const SINCE = "2026-12-31"; // この日より前の記録がある人にだけ出す（初めての人の1セット目に重ねない）
  const NEWS_ALL = true; // 2026-12-03 全員に公開。false にすると自分だけ（app.js の PREVIEW）
  const force = /[?&]news=1(?:&|$)/.test(location.search);
  if (force) { try { const u = new URL(location.href); u.searchParams.delete("news"); history.replaceState(null, "", u.pathname + u.search + u.hash) } catch (x) {} }
  if (!force && !NEWS_ALL && !(typeof PREVIEW !== "undefined" && PREVIEW)) return;
  try { if (!force && (localStorage.getItem(KEY) === ID || today() > UNTIL)) return } catch (x) { return }

  const CSS = `
  #news{position:fixed;inset:0;z-index:90;background:rgba(4,5,8,.72);display:flex;align-items:flex-end;justify-content:center}
  #news .card{width:100%;max-width:520px;max-height:92%;overflow:auto;overscroll-behavior:contain;background:var(--surface);color:var(--ink);
    border-top:4px solid var(--accent);border-radius:20px 20px 0 0;padding:20px 18px calc(env(safe-area-inset-bottom) + 20px)}
  #news .tag{color:var(--accent);font-weight:900;font-size:12px;letter-spacing:.08em}
  #news h2{margin:4px 0 14px;font-size:min(5.6vw,22px);font-weight:900;line-height:1.4;color:var(--ink)}
  #news .smp{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
  #news .smp .bfold{margin:0;cursor:default}
  #news .srow{display:flex;align-items:baseline;gap:6px;margin-top:10px;white-space:nowrap}
  #news .srow i{font-style:normal;color:var(--muted);font-size:13px;margin-right:8px}
  #news .srow b{font-family:var(--f-display);font-size:28px}
  #news .srow em{font-style:normal;color:var(--muted);font-size:12px;margin-right:8px}
  #news .srow .lastset{font-size:13px;margin-left:auto}
  #news ul{list-style:none;margin:14px 0 0;padding:0;font-size:14px;font-weight:700;line-height:1.6}
  #news li{display:flex;gap:8px;margin-top:6px}
  #news li::before{content:"●";color:var(--accent);font-size:10px;line-height:22px}
  #news button.ok{margin-top:18px;width:100%;border:0;border-radius:12px;background:var(--accent);color:var(--accent-ink);font:900 17px/1 var(--f-body);padding:16px;cursor:pointer}`;

  const hasRecord = () => Object.keys(S.days).some(d => d < SINCE && S.days[d].some(e => e.sets.length));
  const busy = () => {
    if (typeof A !== "undefined" && A && (A.pending || (A.user && !A.ready))) return true; // ログインの確認中・記録の読みこみ中
    if (/[?&](code|invite)=/.test(location.search)) return true;                 // ログインの戻り・招待の途中
    const c = document.getElementById("cele"); if (c && c.classList.contains("show")) return true;
    const sh = document.getElementById("sheet"); if (sh && getComputedStyle(sh).display !== "none") return true;
    return !!(document.getElementById("pnews") || document.getElementById("dlg") || document.getElementById("pet-ov") || document.getElementById("pet-ob") || S.sel);
  };

  function show() {
    const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    const el = document.createElement("div");
    el.id = "news"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "お知らせ");
    el.innerHTML = `<div class="card">
      <div class="tag">アップデート</div>
      <h2>記録画面が新しくなりました</h2>
      <div class="smp" aria-hidden="true">
        <div class="bfold"><span class="btitle">自己ベスト</span><span class="bmini"><i>MAX</i><b>100</b><em>kg</em></span><span class="bmini"><i>RM</i><b>102</b><em>kg</em></span><span class="bar-v">▾</span></div>
        <div class="srow"><i>1</i><b>80</b><em>kg</em><b>10</b><em>回</em><span class="lastset beat">前回 80×9</span></div>
      </div>
      <ul><li>自己ベスト（MAX・RM）が見られる。押すと開く</li><li>前回の同じセットが横に出る</li><li>超えたら、緑の ▲ が付く</li></ul>
      <button type="button" class="ok">わかった</button></div>`;
    document.body.appendChild(el);
    const b = el.querySelector("button.ok");
    b.addEventListener("click", () => { el.remove(); st.remove() });
    b.focus({ preventScroll: true });
    try { localStorage.setItem(KEY, ID) } catch (x) {}
  }

  let tries = 0;
  const iv = setInterval(() => {
    if (++tries > 40) return clearInterval(iv);
    try {
      if (busy() || (!force && !hasRecord())) return;
      clearInterval(iv); show();
    } catch (x) { clearInterval(iv) }
  }, 600);
})();
