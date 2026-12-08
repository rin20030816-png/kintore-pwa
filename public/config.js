// Supabase の「Project URL」と「Publishable key（旧 anon public）」です。
// どちらも画面に出てよい公開用の値です。Secret key / service_role キーは絶対にここへ入れないでください。
// 空のままだと、ログイン機能は無効になり、端末内保存だけで動きます。
window.APP_CONFIG = {
  SUPABASE_URL: "https://kbkfgjmkcmieieftxmqy.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_YAFewGLpdV3_wzfnMqS7bA_GI0o51Kd",
  // スクショのAI読み取り。Cloudflareに環境変数（ANTHROPIC_API_KEY など）を入れたら true にする
  AI_ENABLED: true,
  // 友達の通知の公開用の鍵（functions/_lib/push.js の VAPID_PUBLIC と同じ値）
  PUSH_PUBLIC_KEY: "BB-ePXnSb5NEEMkjEb78XgdEbINlvDUYwiu5uc5v3Cz2TF8sui8R8XrAK0_qlx3_LGN0X9_tUKSw6UALzozazsg"
};
