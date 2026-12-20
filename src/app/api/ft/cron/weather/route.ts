import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { mailBody, notifyAdmins } from '@/lib/notify'
import { SITE_URL } from '@/lib/site'
import { addDays, badWeatherCode, dateLabel, FIELD_LOCATION, hourLabel, todayJst, WEATHER_LIMITS } from '@/lib/hourly'

// 毎日17時JSTの定時処理（Vercel Cron）: 時間貸し利用の、天候による営業中止の判定。
// 明日が営業日なら、枠ごとに予報を見て基準に当たるかを記録する。
// 試運転中は記録と管理者への知らせだけで、中止・返金は行わない（中止は管理画面のボタンで行う）
//
// 予報は Open-Meteo から取る。天気・降水量・風速は気象庁の予報データ、降水確率は標準の予報。
// 無料枠は非商用に限られるため、本番で使う前に有料プランへ切り替えること

const BASE = 'https://api.open-meteo.com/v1/forecast'

interface Hourly {
  time: string[]
  [key: string]: (number | null)[] | string[]
}

async function forecast(params: string): Promise<Hourly | null> {
  try {
    const res = await fetch(
      `${BASE}?latitude=${FIELD_LOCATION.latitude}&longitude=${FIELD_LOCATION.longitude}&timezone=Asia%2FTokyo&forecast_days=3&wind_speed_unit=ms&${params}`,
      { cache: 'no-store' }
    )
    if (!res.ok) return null
    return ((await res.json()) as { hourly?: Hourly }).hourly ?? null
  } catch {
    return null
  }
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  // ?date= で日付を指定できる（確認用）。既定は明日
  const date = req.nextUrl.searchParams.get('date') ?? addDays(todayJst(), 1)
  const { data: day } = await supabaseAdmin
    .from('ft_hourly_days')
    .select('start_hour, end_hour, closed_hours')
    .eq('date', date)
    .maybeSingle()
  if (!day) return NextResponse.json({ date, checked: 0, note: '営業日ではありません' })

  const [jma, std] = await Promise.all([
    forecast('hourly=precipitation,weather_code,wind_speed_10m&models=jma_seamless'),
    forecast('hourly=precipitation_probability'),
  ])
  if (!jma) return NextResponse.json({ date, checked: 0, error: '予報を取得できませんでした' }, { status: 502 })

  const at = (h: Hourly | null, key: string, time: string): number | null => {
    if (!h) return null
    const i = h.time.indexOf(time)
    const v = i >= 0 ? (h[key] as (number | null)[] | undefined)?.[i] : null
    return typeof v === 'number' ? v : null
  }

  const lines: string[] = []
  let closing = 0
  for (let hour = day.start_hour; hour < day.end_hour; hour++) {
    const time = `${date}T${String(hour).padStart(2, '0')}:00`
    const pop = at(std, 'precipitation_probability', time)
    const precip = at(jma, 'precipitation', time)
    const code = at(jma, 'weather_code', time)
    const wind = at(jma, 'wind_speed_10m', time)
    const reasons: string[] = []
    if (pop !== null && pop >= WEATHER_LIMITS.pop) reasons.push(`降水確率${pop}%`)
    if (precip !== null && precip >= WEATHER_LIMITS.precip) reasons.push(`降水量${precip}mm`)
    const bad = badWeatherCode(code)
    if (bad) reasons.push(`天気: ${bad}`)
    if (wind !== null && wind >= WEATHER_LIMITS.wind) reasons.push(`風速${wind}m/s`)
    const wouldClose = reasons.length > 0
    // 予報が1つも取れなかった枠は、営業とも中止とも言えない
    const missing = pop === null && precip === null && code === null && wind === null
    if (wouldClose) closing++
    await supabaseAdmin.from('ft_hourly_weather').upsert(
      {
        date,
        hour,
        checked_at: new Date().toISOString(),
        pop,
        precip,
        weather_code: code,
        wind,
        would_close: wouldClose,
        reasons: missing ? '予報を取得できず、判定していません' : reasons.join('・') || null,
      },
      { onConflict: 'date,hour' }
    )
    lines.push(
      `・${hourLabel(hour)}: 降水確率${pop ?? '-'}%／降水量${precip ?? '-'}mm／風速${wind ?? '-'}m/s → ${
        missing ? '予報を取得できず、判定していません' : wouldClose ? `中止の基準に当たります（${reasons.join('・')}）` : '営業'
      }`
    )
  }

  await notifyAdmins(
    `【時間貸し利用・天気の判定】${dateLabel(date)}：${closing > 0 ? `${closing}枠が中止の基準に当たります` : '全枠営業'}`,
    mailBody([
      `${dateLabel(date)} の、前日17時時点の判定です（試運転中のため、自動では中止しません）。`,
      '',
      ...lines,
      '',
      '中止にする場合は、管理画面の「営業を中止」から行ってください（予約者に全額を返し、メールで知らせます）。',
      `${SITE_URL}/booking/dashboard/hourly`,
    ])
  )
  return NextResponse.json({ date, checked: day.end_hour - day.start_hour, closing })
}
