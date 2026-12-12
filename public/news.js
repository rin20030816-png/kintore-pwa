"use strict";
/* お知らせ（開いたときに、端末ごとに1回だけ出す）。いまの内容：友達の追加がQR・8けたのコードになった。
   ・SINCE より前の記録がある人（前から使っている人）にだけ出す。ログイン中は、記録の読みこみが終わってから。ほかの画面（お祝い・進化など）が出ているときは待つ。
   ・見たかどうかは、この端末だけに覚える（localStorage "kt.news"）。?news=1 で、もう一度出せる。
   ・次のお知らせに差しかえるときは、ID と中身と UNTIL を変える。やめるときは、index.html の <script src="/news.js"> を消す。 */
(function () {
  const ID = "fcode-1", UNTIL = "2026-12-31", KEY = "kt.news";
  const SINCE = "2026-12-05"; // この日より前の記録がある人にだけ出す（初めての人の1セット目に重ねない）
  const NEWS_ALL = true; // 2026-12-03 全員に公開。false にすると自分だけ（app.js の PREVIEW）
  const force = /[?&]news=1(?:&|$)/.test(location.search);
  if (force) { try { const u = new URL(location.href); u.searchParams.delete("news"); history.replaceState(null, "", u.pathname + u.search + u.hash) } catch (x) {} }
  if (!force && !NEWS_ALL && !(typeof PREVIEW !== "undefined" && PREVIEW)) return;
  try { if (!force && (localStorage.getItem(KEY) === ID || today() > UNTIL)) return } catch (x) { return }

  const CSS = `
  #news{position:fixed;inset:0;z-index:90;overflow:auto;background:#ff4b1f;color:#0e0e10;display:flex;text-align:center;
    padding:calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 16px)}
  #news .in{margin:auto;width:100%;max-width:420px;display:flex;flex-direction:column;align-items:center}
  #news h2{font-size:min(8vw,34px);font-weight:900;font-style:italic;margin:0;color:#0e0e10}
  #news .num{font-family:"Segoe UI Black",system-ui,sans-serif;font-weight:900;font-style:italic;color:#fff;font-size:min(35vw,150px);line-height:1.15;text-shadow:5px 5px 0 #0e0e10;margin:2px 0 8px;white-space:nowrap}
  #news .band{background:#0e0e10;color:#fff;font-weight:900;font-size:min(4.8vw,21px);padding:10px 14px;white-space:nowrap;transform:skewX(-8deg)}
  #news .row{display:flex;align-items:center;justify-content:center;gap:12px;margin-top:18px;font-size:min(4.2vw,17px);font-weight:900;line-height:1.7;text-align:left}
  #news .row img{width:96px;height:112px;object-fit:contain}
  #news .row span{display:block}
  #news button{margin-top:20px;width:100%;border:0;border-radius:14px;background:#0e0e10;color:#fff;font:900 19px/1 var(--f-body,sans-serif);padding:18px}
  #news p{font-size:13px;font-weight:700;margin:10px 0 0;color:#0e0e10}`;

  const hasRecord = () => Object.keys(S.days).some(d => d < SINCE && S.days[d].some(e => e.sets.length));
  const busy = () => {
    if (typeof A !== "undefined" && A && A.user && !A.ready) return true;        // 記録の読みこみ中
    if (/[?&](code|invite)=/.test(location.search)) return true;                 // ログインの戻り・招待の途中
    const c = document.getElementById("cele"); if (c && c.classList.contains("show")) return true;
    const sh = document.getElementById("sheet"); if (sh && getComputedStyle(sh).display !== "none") return true;
    return !!(document.getElementById("pnews") || document.getElementById("dlg") || document.getElementById("pet-ov") || document.getElementById("pet-ob") || S.sel);
  };

  function show() {
    const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    const el = document.createElement("div");
    el.id = "news"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "お知らせ");
    el.innerHTML = `<div class="in">
      <h2>友達の追加が、かんたんに。</h2>
      <div class="num">QR</div>
      <div class="band">8けたの数字でもOK</div>
      <div class="row"><img src="/chars/goro_2.webp?v=3d1" alt=""><div><span>「友達」タブでQRを見せるだけ</span><span>承認するまで、友達にはならない</span><span>招待リンクは終了しました</span></div></div>
      <button type="button">わかった</button>
      <p>友達機能は、ログインすると使えます</p></div>`;
    document.body.appendChild(el);
    const b = el.querySelector("button");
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
