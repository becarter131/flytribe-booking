// ログイン・会員登録のあとに戻るページ。
// 受け取りページなどが sessionStorage の ftReturnTo に入れておき、ログイン後に1回だけ使う。
// 予約システム内（/booking/...）のパスだけを受け付ける
export function takeReturnTo(): string {
  try {
    const path = sessionStorage.getItem('ftReturnTo')
    sessionStorage.removeItem('ftReturnTo')
    if (path && /^\/booking\/[A-Za-z0-9\/_-]*$/.test(path)) return path
  } catch {
    // 読めない環境ではトップへ
  }
  return '/booking'
}
