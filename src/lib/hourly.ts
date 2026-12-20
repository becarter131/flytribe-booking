// 時間貸し利用の料金とポイントの決まり（画面とサーバーの両方で使う）。金額はすべて税込。
// 同じ値をデータベースの処理（docs/db/ft_hourly.sql）にも書いてある。変えるときは両方直す

export const PRICE_GENERAL = 2750 // 一般・1時間
export const PRICE_GRADUATE = 2200 // スクール卒業生・1時間
export const POINT_STEP = 220 // 同じ枠の人数が1人増えるごとの還元
export const MAX_STEPS = 5 // 還元の上限（6人以上は同じ）
export const FIRST_BONUS = 330 // 各枠で最初に予約した人への追加還元
export const CANCEL_FEE = 220 // キャンセル手数料（1時間あたり）
export const CANCEL_DAYS = 3 // 利用日の何日前の23:59までキャンセルできるか
export const DEFAULT_START = 9
export const DEFAULT_END = 16
export const DEFAULT_CAPACITY = 15

// 目的の選択肢（予約のときに選ぶ・任意）
export const PURPOSES = ['空撮練習', '国家資格の練習', 'FPV', '初心者', '交流歓迎'] as const

// 枠の人数が n 人のときの、1人あたりの還元ポイント
export const rebateFor = (n: number) => POINT_STEP * Math.min(Math.max(n - 1, 0), MAX_STEPS)

// 今 count 人いる枠に予約したときの見込み（自分を入れて count+1 人。誰もいなければ一番乗り）
export function estimate(count: number, unit: number) {
  const rebate = rebateFor(count + 1)
  const first = count === 0 ? FIRST_BONUS : 0
  return { rebate, first, net: unit - rebate - first }
}

// 「9:00〜10:00」
export const hourLabel = (h: number) => `${h}:00〜${h + 1}:00`

// 「12月26日（土）」
export function dateLabel(date: string): string {
  const d = new Date(`${date}T00:00:00+09:00`)
  const w = ['日', '月', '火', '水', '木', '金', '土'][new Date(d.getTime() + 9 * 3600 * 1000).getUTCDay()]
  const [, m, day] = date.split('-').map(Number)
  return `${m}月${day}日（${w}）`
}

// 日本時間の今日 "YYYY-MM-DD"
export const todayJst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)

// date の n 日後
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// 利用日の3日前の23:59まで（= 2日前の0:00より前）ならキャンセルできる
export const cancellable = (date: string, now = Date.now()) =>
  now < new Date(`${addDays(date, -(CANCEL_DAYS - 1))}T00:00:00+09:00`).getTime()

// 枠がまだ始まっていないか
export const notStarted = (date: string, hour: number, now = Date.now()) =>
  now < new Date(`${date}T${String(hour).padStart(2, '0')}:00:00+09:00`).getTime()

// 天候による中止の基準（前日17時に枠ごとに判定）
export const WEATHER_LIMITS = { pop: 50, precip: 1, wind: 5 }
// 飛行場の位置（瀬戸市余床町付近。予報の格子は数km単位なので、おおよその位置で足りる）
export const FIELD_LOCATION = { latitude: 35.27, longitude: 137.14 }

// WMO の天気コードが、雨・雪・雷雨に当たるか（霧雨は含めない。弱い雨は降水量の基準で見る）
export function badWeatherCode(code: number | null): string | null {
  if (code === null) return null
  if (code >= 95) return '雷雨'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '雪'
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return '雨'
  return null
}
