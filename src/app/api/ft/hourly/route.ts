import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { mailBody, notifyAdmins, sendMail } from '@/lib/notify'
import { SITE_URL } from '@/lib/site'
import {
  addDays,
  cancellable,
  dateLabel,
  hourLabel,
  notStarted,
  PRICE_GENERAL,
  PRICE_GRADUATE,
  PURPOSES,
  todayJst,
} from '@/lib/hourly'
import { findUser, HOURLY_URL, notifyJoined, pointsBalance, type DayRow, type SlotRow } from '@/lib/hourly-server'

// 時間貸し利用（利用者向け）。
// GET: 営業日・枠ごとの人数・自分の予約・ポイント。ログインしている会員には、同じ枠の人の公開項目も返す
// POST: 予約 / キャンセル / 気になる日の登録 / 報告

const DAYS_AHEAD = 90

interface BookingRow {
  id: string
  user_id: string
  show_profile: boolean
  nickname: string | null
  aircraft: string | null
  purpose: string | null
  comment: string | null
}

export async function GET(req: NextRequest) {
  const user = await findUser(req.nextUrl.searchParams.get('userId'))
  const today = todayJst()

  const { data: dayRows } = await supabaseAdmin
    .from('ft_hourly_days')
    .select('date, start_hour, end_hour, capacity, theme, closed_hours')
    .gte('date', today)
    .lte('date', addDays(today, DAYS_AHEAD))
    .order('date')
  const days = (dayRows ?? []) as DayRow[]
  const dates = days.map((d) => d.date)

  const { data: slotRows } = dates.length
    ? await supabaseAdmin
        .from('ft_hourly_slots')
        .select('id, booking_id, user_id, date, hour, booked_at')
        .in('date', dates)
        .eq('status', 'active')
        .order('booked_at')
    : { data: [] }
  const slots = (slotRows ?? []) as Pick<SlotRow, 'id' | 'booking_id' | 'user_id' | 'date' | 'hour' | 'booked_at'>[]

  // 同じ枠の人の公開項目は、ログインしている会員にだけ返す
  const bookingIds = [...new Set(slots.map((s) => s.booking_id))]
  const { data: bookingRows } =
    user && bookingIds.length
      ? await supabaseAdmin
          .from('ft_hourly_bookings')
          .select('id, user_id, show_profile, nickname, aircraft, purpose, comment')
          .in('id', bookingIds)
      : { data: [] }
  const bookingOf = new Map(((bookingRows ?? []) as BookingRow[]).map((b) => [b.id, b]))

  const { data: watchRows } = user
    ? await supabaseAdmin.from('ft_hourly_watches').select('date').eq('user_id', user.id).gte('date', today)
    : { data: [] }
  const watching = new Set((watchRows ?? []).map((w) => w.date as string))

  const now = Date.now()
  const outDays = days.map((d) => {
    const hours = []
    for (let h = d.start_hour; h < d.end_hour; h++) {
      const inSlot = slots.filter((s) => s.date === d.date && s.hour === h)
      hours.push({
        hour: h,
        count: inSlot.length,
        closed: d.closed_hours.includes(h),
        started: !notStarted(d.date, h, now),
        full: inSlot.length >= d.capacity,
        mine: !!user && inSlot.some((s) => s.user_id === user.id),
        // 予約の早い順。先頭が一番乗り
        people: user
          ? inSlot.map((s, i) => {
              const b = bookingOf.get(s.booking_id)
              const shown = !!b?.show_profile
              return {
                first: i === 0,
                me: s.user_id === user.id,
                name: shown ? (b?.nickname ?? '（名前未設定）') : '非公開の方',
                aircraft: shown ? (b?.aircraft ?? null) : null,
                purpose: shown ? (b?.purpose ?? null) : null,
                comment: shown ? (b?.comment ?? null) : null,
              }
            })
          : [],
      })
    }
    return { date: d.date, theme: d.theme, capacity: d.capacity, watching: watching.has(d.date), hours }
  })

  // 自分の予約（今日以降と、直近30日）とポイント
  let mine: unknown[] = []
  let ledger: unknown[] = []
  let points = 0
  if (user) {
    const { data: mySlots } = await supabaseAdmin
      .from('ft_hourly_slots')
      .select('id, date, hour, status, price, points_used, fee, refund_cash, refund_points, settled_at, headcount, rebate_points, first_bonus')
      .eq('user_id', user.id)
      .gte('date', addDays(today, -30))
      .order('date')
      .order('hour')
    mine = (mySlots ?? []).map((s) => ({
      id: s.id,
      date: s.date,
      hour: s.hour,
      status: s.status,
      price: s.price,
      pointsUsed: s.points_used,
      fee: s.fee,
      refundCash: s.refund_cash,
      refundPoints: s.refund_points,
      settled: !!s.settled_at,
      headcount: s.headcount,
      granted: (s.rebate_points ?? 0) + (s.first_bonus ?? 0),
      cancellable: s.status === 'active' && cancellable(s.date, now),
    }))
    points = await pointsBalance(user.id)
    const { data: rows } = await supabaseAdmin
      .from('ft_point_ledger')
      .select('amount, kind, note, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(30)
    ledger = (rows ?? []).map((r) => ({ amount: r.amount, kind: r.kind, note: r.note, at: r.created_at }))
  }

  return NextResponse.json({
    me: user
      ? {
          name: user.name,
          isGraduate: user.is_graduate,
          tester: user.hourly_tester,
          blocked: user.hourly_blocked,
          showProfile: user.show_profile,
          nickname: user.nickname,
          aircraft: user.aircraft,
          purpose: user.purpose,
          points,
        }
      : null,
    unitPrice: user?.is_graduate ? PRICE_GRADUATE : PRICE_GENERAL,
    days: outDays,
    mine,
    ledger,
  })
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const bodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('book'),
    userId: z.uuid(),
    date: dateSchema,
    hours: z.array(z.number().int().min(0).max(23)).min(1).max(24),
    points: z.number().int().min(0).max(1_000_000),
    agreed: z.literal(true), // 利用規則への同意
    showProfile: z.boolean(),
    nickname: z.string().trim().max(20).optional().default(''),
    aircraft: z.string().trim().max(40).optional().default(''),
    purpose: z.union([z.enum(PURPOSES), z.literal('')]).optional().default(''),
    comment: z.string().trim().max(80).optional().default(''),
  }),
  z.object({ action: z.literal('cancel'), userId: z.uuid(), slotIds: z.array(z.uuid()).min(1).max(24) }),
  z.object({ action: z.literal('watch'), userId: z.uuid(), date: dateSchema, on: z.boolean() }),
  z.object({ action: z.literal('report'), userId: z.uuid(), body: z.string().trim().min(5).max(1000) }),
])

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`

export async function POST(req: NextRequest) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: '入力内容を確認してください' }, { status: 400 })
  }
  const v = parsed.data
  const user = await findUser(v.userId)
  if (!user) return NextResponse.json({ error: 'ログインし直してください' }, { status: 401 })

  if (v.action === 'book') {
    const { data, error } = await supabaseAdmin.rpc('ft_hourly_book', {
      p_user: user.id,
      p_date: v.date,
      p_hours: v.hours,
      p_points: v.points,
      p_show: v.showProfile,
      p_nickname: v.nickname,
      p_aircraft: v.aircraft,
      p_purpose: v.purpose,
      p_comment: v.comment,
    })
    if (error || !data) {
      return NextResponse.json({ error: error?.message ?? '予約できませんでした' }, { status: 400 })
    }
    const r = data as { hours: number[]; total: number; pointsUsed: number; paid: number }
    const hourLines = r.hours.map((h) => `・${hourLabel(h)}`)
    await sendMail(
      user.email,
      `【時間貸し利用】${dateLabel(v.date)} のご予約を承りました`,
      mailBody([
        `${user.name} 様`,
        '',
        `${dateLabel(v.date)} の時間貸し利用のご予約を承りました。`,
        '',
        ...hourLines,
        '',
        `料金: ${yen(r.total)}（ポイント利用 ${r.pointsUsed.toLocaleString('ja-JP')}pt／お支払い ${yen(r.paid)}）`,
        '※現在は試作のため、実際のご請求はありません。',
        '',
        '人数に応じた還元と一番乗りボーナスは、ご利用日の翌朝にポイントで付与されます。',
        `キャンセルは、ご利用日の3日前の23:59まで承ります（1時間あたり220円の手数料がかかります）。`,
        HOURLY_URL,
      ])
    )
    await notifyAdmins(
      `【時間貸し利用の予約】${dateLabel(v.date)} ${user.name} 様（${r.hours.length}時間）`,
      mailBody([
        `予約者: ${user.name}（${user.email}）`,
        `日付: ${dateLabel(v.date)}`,
        ...hourLines,
        `料金: ${yen(r.total)}（ポイント ${r.pointsUsed}pt／支払い ${yen(r.paid)}・試作のため請求なし）`,
        `管理画面: ${SITE_URL}/booking/dashboard/hourly`,
      ])
    )
    await notifyJoined(user.id, v.date, r.hours)
    return NextResponse.json({ ok: true, ...r }, { status: 201 })
  }

  if (v.action === 'cancel') {
    const { data, error } = await supabaseAdmin.rpc('ft_hourly_cancel', { p_user: user.id, p_slot_ids: v.slotIds })
    if (error || !data) {
      return NextResponse.json({ error: error?.message ?? 'キャンセルできませんでした' }, { status: 400 })
    }
    const r = data as { date: string; hours: number[]; refundCash: number; refundPoints: number; fee: number }
    const hourLines = r.hours.map((h) => `・${hourLabel(h)}`)
    await sendMail(
      user.email,
      `【時間貸し利用】${dateLabel(r.date)} のキャンセルを承りました`,
      mailBody([
        `${user.name} 様`,
        '',
        `${dateLabel(r.date)} の次の時間帯のキャンセルを承りました。`,
        '',
        ...hourLines,
        '',
        `キャンセル手数料: ${yen(r.fee)}`,
        `返金: ${yen(r.refundCash)}／ポイントの返還: ${r.refundPoints.toLocaleString('ja-JP')}pt`,
        '※現在は試作のため、実際のご請求・ご返金はありません。',
        HOURLY_URL,
      ])
    )
    await notifyAdmins(
      `【時間貸し利用のキャンセル】${dateLabel(r.date)} ${user.name} 様（${r.hours.length}時間）`,
      mailBody([
        `予約者: ${user.name}（${user.email}）`,
        `日付: ${dateLabel(r.date)}`,
        ...hourLines,
        `手数料: ${yen(r.fee)}／返金: ${yen(r.refundCash)}／ポイント返還: ${r.refundPoints}pt`,
      ])
    )
    return NextResponse.json({ ok: true, ...r })
  }

  if (v.action === 'watch') {
    if (v.on) {
      await supabaseAdmin.from('ft_hourly_watches').upsert({ user_id: user.id, date: v.date })
    } else {
      await supabaseAdmin.from('ft_hourly_watches').delete().eq('user_id', user.id).eq('date', v.date)
    }
    return NextResponse.json({ ok: true })
  }

  // 報告（管理者にだけ届く）
  const { error } = await supabaseAdmin.from('ft_hourly_reports').insert({ user_id: user.id, body: v.body })
  if (error) return NextResponse.json({ error: '送信できませんでした' }, { status: 500 })
  await notifyAdmins(
    '【時間貸し利用】会員から報告が届きました',
    mailBody([`報告者: ${user.name}（${user.email}）`, '', v.body, '', `管理画面: ${SITE_URL}/booking/dashboard/hourly`])
  )
  return NextResponse.json({ ok: true })
}
