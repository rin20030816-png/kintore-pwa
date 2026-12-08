// Web Push（端末の通知）を送る部品。暗号化は RFC 8291（aes128gcm）、送り主の証明は VAPID（RFC 8292）。
// VAPID_PUBLIC は画面に出てよい公開用の鍵（public/config.js の PUSH_PUBLIC_KEY と同じ値）。
// 秘密の鍵は Cloudflare の環境変数 VAPID_PRIVATE_KEY にだけ置く。
export const VAPID_PUBLIC = "BB-ePXnSb5NEEMkjEb78XgdEbINlvDUYwiu5uc5v3Cz2TF8sui8R8XrAK0_qlx3_LGN0X9_tUKSw6UALzozazsg";
const SUBJECT = "https://kintore-pwa.pages.dev";

// 通知の送り先として認める相手（ブラウザ各社の通知サーバーだけ。ほかのアドレスには何も送らない）
const PUSH_HOST = /^https:\/\/([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
export const okEndpoint = u => typeof u === "string" && u.length <= 1000 && PUSH_HOST.test(u);

const enc = new TextEncoder();
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0; for (const p of parts) { out.set(p, i); i += p.length }
  return out;
};
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}

// データベースの関数に渡す合言葉。秘密の鍵から作るので、環境変数を増やさなくてよい
export async function dbSecret(privateKey) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode("push-db:" + privateKey));
  return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, "0")).join("");
}

// 本文を、受け取る端末だけが読める形にする
export async function encrypt(text, p256dh, auth) {
  const uaPub = unb64u(p256dh), authSecret = unb64u(auth);
  const mine = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", mine.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, mine.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, body);
}

export async function vapidHeader(endpoint, privateKey) {
  const pub = unb64u(VAPID_PUBLIC);
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: privateKey, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)) },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = o => b64u(enc.encode(JSON.stringify(o)));
  const data = part({ typ: "JWT", alg: "ES256" }) + "." + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT });
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(data));
  return `vapid t=${data}.${b64u(sig)}, k=${VAPID_PUBLIC}`;
}

// 1台に送る。返り値は通知サーバーの状態番号（送れなかったときは 0）
export async function sendPush(sub, message, privateKey) {
  if (!okEndpoint(sub.endpoint)) return 0;
  try {
    const r = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        authorization: await vapidHeader(sub.endpoint, privateKey),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: "43200",
        urgency: "normal"
      },
      body: await encrypt(JSON.stringify(message), sub.p256dh, sub.auth)
    });
    return r.status;
  } catch (e) { return 0 }
}
