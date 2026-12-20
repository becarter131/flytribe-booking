import 'server-only'
import { supabaseAdmin } from '@/lib/supabase'
import { mailBody, sendMail } from '@/lib/notify'
import { SITE_URL } from '@/lib/site'
import { dateLabel, hourLabel, rebateFor } from '@/lib/hourly'

// 時間貸し利用のサーバー側の共通処理

export const HOURLY_URL = `${SITE_URL}/booking/hourly`

export interface DayRow {
  date: string
  start_hour: number
  end_hour: number
  capacity: number
  theme: string | null
  closed_hours: number[]
}

export interface SlotRow {
  id: string
  booking_id: string
  user_id: string
  date: string
  hour: number
  status: 'active' | 'cancelled' | 'closed'
  price: number
  points_used: number
  fee: number
  refund_cash: number
  refund_points: number
  booked_at: string
  settled_at: string | null
  headcount: number | null
  rebate_points: number | null
  first_bonus: number | null
}

// 会員を引く（いなければ null）。利用者のIDは、ほかの会員向けの応答には決して入れない
export async function findUser(userId: string | null) {
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return null
  const { data } = await supabaseAdmin
    .from('ft_users')
    .select('id, name, email, is_graduate, hourly_tester, hourly_blocked, show_profile, nickname, aircraft, purpose')
    .eq('id', userId)
    .maybeSingle()
  return data
}

export async function pointsBalance(userId: string): Promise<number> {
  const { data } = await supabaseAdmin.rpc('ft_points_balance', { p_user: userId })
  return typeof data === 'number' ? data : 0
}

// その日の、有効な予約の人数（枠ごと）
export async function countsOn(date: string): Promise<Map<number, number>> {
  const { data } = await supabaseAdmin.from('ft_hourly_slots').select('hour').eq('date', date).eq('status', 'active')
  const counts = new Map<number, number>()
  for (const s of data ?? []) counts.set(s.hour, (counts.get(s.hour) ?? 0) + 1)
  return counts
}

// 予約が入ったあとの知らせ:
// 1. 同じ枠を予約しているほかの人へ「人が増えました」
// 2. その日を「気になる日」にしている人へ「予約が入りました」
export async function notifyJoined(bookerId: string, date: string, hours: number[]): Promise<void> {
  const counts = await countsOn(date)
  const { data: slots } = await supabaseAdmin
    .from('ft_hourly_slots')
    .select('user_id, hour, user:ft_users(name, email)')
    .eq('date', date)
    .eq('status', 'active')
    .in('hour', hours)
    .neq('user_id', bookerId)

  // 人ごとに、重なった枠をまとめる
  const byUser = new Map<string, { name: string; email: string; hours: number[] }>()
  for (const s of slots ?? []) {
    const user = Array.isArray(s.user) ? s.user[0] : s.user
    if (!user?.email) continue
    const entry = byUser.get(s.user_id) ?? { name: user.name as string, email: user.email as string, hours: [] as number[] }
    entry.hours.push(s.hour)
    byUser.set(s.user_id, entry)
  }
  for (const u of byUser.values()) {
    await sendMail(
      u.email,
      `【時間貸し利用】${dateLabel(date)} のご予約枠に人が増えました`,
      mailBody([
        `${u.name} 様`,
        '',
        `${dateLabel(date)} のご予約枠に、新しい予約が入りました。`,
        '',
        ...u.hours
          .sort((a, b) => a - b)
          .map((h) => `・${hourLabel(h)}: 現在 ${counts.get(h) ?? 0}人 → 還元の見込み ${rebateFor(counts.get(h) ?? 0)}ポイント`),
        '',
        'ポイントは、ご利用日の翌朝に確定した人数で付与されます。',
        HOURLY_URL,
      ])
    )
  }

  // 気になる日にしている人（予約した本人と、すでにその日を予約している人は除く）
  const { data: watches } = await supabaseAdmin
    .from('ft_hourly_watches')
    .select('user_id, user:ft_users(name, email)')
    .eq('date', date)
    .neq('user_id', bookerId)
  const { data: booked } = await supabaseAdmin.from('ft_hourly_slots').select('user_id').eq('date', date).eq('status', 'active')
  const bookedIds = new Set((booked ?? []).map((b) => b.user_id as string))
  const lines = [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([h, n]) => `・${hourLabel(h)}: ${n}人`)
  for (const w of watches ?? []) {
    if (bookedIds.has(w.user_id)) continue
    const user = Array.isArray(w.user) ? w.user[0] : w.user
    if (!user?.email) continue
    await sendMail(
      user.email,
      `【時間貸し利用】${dateLabel(date)} に予約が入りました`,
      mailBody([
        `${user.name} 様`,
        '',
        `お知らせを希望されていた ${dateLabel(date)} に、予約が入りました。現在の予約人数は次のとおりです。`,
        '',
        ...lines,
        '',
        '同じ時間帯の予約が増えるほど、全員のポイント還元が増えます。',
        `${HOURLY_URL}?date=${date}`,
      ])
    )
  }
}

// 毎朝の処理:
// 1. 前日までの枠の人数を確定し、ポイント（人数に応じた還元・一番乗りボーナス）を付けて知らせる
// 2. 明日の予約がある人へ、前日の案内を送る
export async function runHourlyMorning(today: string, tomorrow: string) {
  const { data, error } = await supabaseAdmin.rpc('ft_hourly_settle', { p_today: today })
  const rows = (error ? [] : (data ?? [])) as {
    userId: string
    date: string
    hour: number
    headcount: number
    rebate: number
    first: number
  }[]
  const byUser = new Map<string, typeof rows>()
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r])
  const { data: users } = byUser.size
    ? await supabaseAdmin.from('ft_users').select('id, name, email').in('id', [...byUser.keys()])
    : { data: [] }
  for (const u of users ?? []) {
    const list = byUser.get(u.id) ?? []
    const total = list.reduce((s, r) => s + r.rebate + r.first, 0)
    if (total === 0) continue // 付与がないときは知らせない（1人だけで一番乗りでもない枠はない）
    await sendMail(
      u.email,
      `【時間貸し利用】${total.toLocaleString('ja-JP')}ポイントを付与しました`,
      mailBody([
        `${u.name} 様`,
        '',
        'ご利用ありがとうございました。確定した予約人数に応じて、ポイントを付与しました。',
        '',
        ...list.map(
          (r) =>
            `・${dateLabel(r.date)} ${hourLabel(r.hour)}: ${r.headcount}人 → ${r.rebate}pt${r.first ? ` ＋ 一番乗り ${r.first}pt` : ''}`
        ),
        '',
        `合計: ${total.toLocaleString('ja-JP')}ポイント（1ポイント＝1円として、次回以降の時間貸し利用に使えます）`,
        HOURLY_URL,
      ])
    )
  }

  // 明日の予約の案内
  const { data: slots } = await supabaseAdmin
    .from('ft_hourly_slots')
    .select('user_id, hour, user:ft_users(name, email)')
    .eq('date', tomorrow)
    .eq('status', 'active')
  const counts = new Map<number, number>()
  for (const s of slots ?? []) counts.set(s.hour, (counts.get(s.hour) ?? 0) + 1)
  const people = new Map<string, { name: string; email: string; hours: number[] }>()
  for (const s of slots ?? []) {
    const user = Array.isArray(s.user) ? s.user[0] : s.user
    if (!user?.email) continue
    const entry = people.get(s.user_id) ?? { name: user.name as string, email: user.email as string, hours: [] as number[] }
    entry.hours.push(s.hour)
    people.set(s.user_id, entry)
  }
  for (const p of people.values()) {
    await sendMail(
      p.email,
      `【明日のご利用のご案内】${dateLabel(tomorrow)} 時間貸し利用`,
      mailBody([
        `${p.name} 様`,
        '',
        `明日 ${dateLabel(tomorrow)} の時間貸し利用のご予約についてご案内します。`,
        '',
        ...p.hours.sort((a, b) => a - b).map((h) => `・${hourLabel(h)}（現在 ${counts.get(h) ?? 0}人）`),
        '',
        '当日は気をつけてお越しください。',
        HOURLY_URL,
      ])
    )
  }
  return { settled: rows.length, pointMails: byUser.size, reminders: people.size, error: error?.message ?? null }
}
