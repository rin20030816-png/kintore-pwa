"use strict";
/* 言語（日本語 / English）の切り替え。いちばん最初に読みこみます。
   ・日本語のときは、何もしません（辞書も読みこまない）。
   ・英語のときだけ、辞書と置き換えのしくみ（/i18n-en.js）を、画面を描く前に読みこみます。
   ・選んだ言語は、この端末だけに覚えます（localStorage "kt.lang"）。URLに ?lang=en / ?lang=ja を付けても切り替えられます。
   ・スイッチ：I18N_PUBLIC = false のあいだは、自分だけ（?lang=en で入ると、メニューに切り替えボタンが出る）。
     全員に出すときは true にする（英語の端末で、はじめて開いた人には、最初から英語で出る）。
   ・全部はずすとき：index.html の <script src="/i18n.js"> を消し、i18n-en.js を消す。app.js などの「I18N」の部分は、なくても動きます。 */
(function () {
  const I18N_PUBLIC = false;
  const KEY = "kt.lang";
  let lang = "ja", known = false;
  try {
    const q = /[?&]lang=(en|ja)(?:&|$)/.exec(location.search);
    if (q) {
      localStorage.setItem(KEY, q[1]);
      try { const u = new URL(location.href); u.searchParams.delete("lang"); history.replaceState(null, "", u.pathname + u.search + u.hash) } catch (e) {}
    }
    const v = localStorage.getItem(KEY);
    known = v === "en" || v === "ja";
    if (known) lang = v;
    else if (I18N_PUBLIC && !localStorage.getItem("tsumitore.v1") && /^en/i.test(navigator.language || "")) lang = "en"; // 英語の端末で、はじめて開いた人
  } catch (e) {}
  // 重さの単位：英語のときだけ、kg / lb を選べる（保存される値は、いつも kg）。選んだ単位は、この端末だけに覚える
  let unit = "kg";
  try {
    if (lang === "en") {
      const u = localStorage.getItem("kt.unit");
      unit = u === "lb" || u === "kg" ? u : (I18N_PUBLIC && /^en-US/i.test(navigator.language || "") ? "lb" : "kg");
    }
  } catch (e) {}
  const I = window.I18N = {
    lang,
    unit,
    setUnit(u) { try { localStorage.setItem("kt.unit", u) } catch (e) {} location.reload() },
    enabled: I18N_PUBLIC || known,            // メニューの切り替えボタンを出すか
    locale: lang === "en" ? "en-US" : "ja-JP",
    wd: lang === "en" ? ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] : null,
    set(l) { try { localStorage.setItem(KEY, l) } catch (e) {} location.reload() }
  };
  window.tr = s => s;
  document.documentElement.lang = lang;
  if (unit === "lb") document.documentElement.classList.add("unit-lb");
  if (lang === "en") document.write('<script src="/i18n-en.js"><\/script>');
})();
