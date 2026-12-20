import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/admin-auth'
import { mailBody, sendMail } from '@/lib/notify'
import { addDays, dateLabel, hourLabel, todayJst } from '@/lib/hourly'
import { HOURLY_URL, type DayRow } from '@/lib/hourly-server'

// 時間貸し利用の管理（管理者用）:
// 営業日の登録・削除、営業の中止（全額返金）、会員の印（卒業生・試作の利用・利用停止）、報告、天気の判定記録

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied
  const today = todayJst()

  const [{ data: dayRows }, { data: users }, { data: ledger }, { data: reports }, { data: weather }] = await Promise.all([
    supabaseAdmin
      .from('ft_hourly_days')
      .select('date, start_hour, end_hour, capacity, theme, closed_hours')
      .gte('date', addDays(today, -7))
      .order('date'),
    supabaseAdmin
      .from('ft_users')
      .select('id, name, email, is_graduate, hourly_tester, hourly_blocked, nickname')
      .order('created_at'),
    supabaseAdmin.from('ft_point_ledger').select('user_id, amount'),
    supabaseAdmin
      .from('ft_hourly_reports')
      .select('id, body, handled, created_at, user:ft_users(name, email)')
      .order('created_at', { ascending: false })
      .limit(50),
    supabaseAdmin
      .from('ft_hourly_weather')
      .select('date, hour, checked_at, pop, precip, weather_code, wind, would_close, reasons')
      .gte('date', addDays(today, -14))
      .order('date', { ascending: false })
      .order('hour'),
  ])
  const days = (dayRows ?? []) as DayRow[]

  const { data: slots } = days.length
    ? await supabaseAdmin
        .from('ft_hourly_slots')
        .select('date, hour, status, price, points_used, booked_at, headcount, rebate_points, first_bonus, user:ft_users(name)')
        .in('date', days.map((d) => d.date))
        .in('status', ['active', 'closed'])
        .order('booked_at')
    : { data: [] }

  const balance = new Map<string, number>()
  for (const l of ledger ?? []) balance.set(l.user_id, (balance.get(l.user_id) ?? 0) + l.amount)

  return NextResponse.json({
    today,
    days: days.map((d) => {
      const hours = []
      for (let h = d.start_hour; h < d.end_hour; h++) {
        const inSlot = (slots ?? []).filter((s) => s.date === d.date && s.hour === h && s.status === 'active')
        hours.push({
          hour: h,
          closed: d.closed_hours.includes(h),
          names: inSlot.map((s) => {
            const u = Array.isArray(s.user) ? s.user[0] : s.user
            return u?.name ?? '不明'
          }),
          sales: inSlot.reduce((sum, s) => sum + s.price, 0),
        })
      }
      return { date: d.date, startHour: d.start_hour, endHour: d.end_hour, capacity: d.capacity, theme: d.theme, hours }
    }),
    users: (users ?? []).map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      nickname: u.nickname,
      isGraduate: u.is_graduate,
      tester: u.hourly_tester,
      blocked: u.hourly_blocked,
      points: balance.get(u.id) ?? 0,
    })),
    reports: (reports ?? []).map((r) => {
      const u = Array.isArray(r.user) ? r.user[0] : r.user
      return { id: r.id, body: r.body, handled: r.handled, at: r.created_at, from: u ? `${u.name}（${u.email}）` : '退会済みの会員' }
    }),
    weather: weather ?? [],
  })
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const bodySchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('saveDay'),
      date: dateSchema,
      startHour: z.number().int().min(0).max(23),
      endHour: z.number().int().min(1).max(24),
      capacity: z.number().int().min(1).max(200),
      theme: z.string().trim().max(40).optional().default(''),
    })
    .refine((v) => v.endHour > v.startHour, { message: '終了は開始より後にしてください' }),
  z.object({ action: z.literal('deleteDay'), date: dateSchema }),
  z.object({ action: z.literal('close'), date: dateSchema, hours: z.array(z.number().int().min(0).max(23)).min(1), reason: z.string().trim().max(200).optional().default('') }),
  z.object({
    action: z.literal('userFlags'),
    userId: z.uuid(),
    isGraduate: z.boolean().optional(),
    tester: z.boolean().optional(),
    blocked: z.boolean().optional(),
  }),
  z.object({ action: z.literal('reportHandled'), id: z.uuid(), handled: z.boolean() }),
])

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    const custom = parsed.error.issues.find((i) => i.code === 'custom')?.message
    return NextResponse.json({ error: custom ?? '入力内容を確認してください' }, { status: 400 })
  }
  const v = parsed.data

  if (v.action === 'saveDay') {
    if (v.date < todayJst()) return NextResponse.json({ error: '過去の日付は登録できません' }, { status: 400 })
    // 訓練会の開催日・ほかの区分が確定している日は、時間貸しの営業日にできない
    const [{ data: session }, { data: approved }] = await Promise.all([
      supabaseAdmin.from('ft_sessions').select('theme').eq('date', v.date).maybeSingle(),
      supabaseAdmin.from('ft_dates').select('activity:ft_activities(name)').eq('date', v.date).eq('operator_status', 'approved'),
    ])
    if (session) {
      return NextResponse.json({ error: `この日は訓練会「${session.theme}」の開催日です` }, { status: 400 })
    }
    if ((approved ?? []).length > 0) {
      const a = approved![0].activity
      const name = (Array.isArray(a) ? a[0] : a)?.name ?? 'ほかの利用区分'
      return NextResponse.json({ error: `この日は「${name}」が確定済みです` }, { status: 400 })
    }
    // 予約が入っている枠を、営業時間の外に出したり定員より多くしたりしない
    const { data: active } = await supabaseAdmin.from('ft_hourly_slots').select('hour').eq('date', v.date).eq('status', 'active')
    const perHour = new Map<number, number>()
    for (const s of active ?? []) perHour.set(s.hour, (perHour.get(s.hour) ?? 0) + 1)
    for (const [h, n] of perHour) {
      if (h < v.startHour || h >= v.endHour) {
        return NextResponse.json({ error: `${hourLabel(h)} に予約があるため、その時間を営業時間から外せません` }, { status: 400 })
      }
      if (n > v.capacity) {
        return NextResponse.json({ error: `${hourLabel(h)} に ${n}人 の予約があるため、定員をそれより少なくできません` }, { status: 400 })
      }
    }
    const { error } = await supabaseAdmin
      .from('ft_hourly_days')
      .upsert(
        { date: v.date, start_hour: v.startHour, end_hour: v.endHour, capacity: v.capacity, theme: v.theme || null },
        { onConflict: 'date' }
      )
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  }

  if (v.action === 'deleteDay') {
    const { count } = await supabaseAdmin
      .from('ft_hourly_slots')
      .select('id', { count: 'exact', head: true })
      .eq('date', v.date)
      .eq('status', 'active')
    if ((count ?? 0) > 0) {
      return NextResponse.json(
        { error: `この日は予約が ${count}件 あります。先に「営業を中止」で返金してから削除してください` },
        { status: 400 }
      )
    }
    const { error } = await supabaseAdmin.from('ft_hourly_days').delete().eq('date', v.date)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  }

  if (v.action === 'close') {
    const { data, error } = await supabaseAdmin.rpc('ft_hourly_close', { p_date: v.date, p_hours: v.hours })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    const rows = (data ?? []) as { userId: string; hour: number; refundCash: number; refundPoints: number }[]
    // 人ごとにまとめて知らせる
    const byUser = new Map<string, typeof rows>()
    for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r])
    const { data: users } = byUser.size
      ? await supabaseAdmin.from('ft_users').select('id, name, email').in('id', [...byUser.keys()])
      : { data: [] }
    for (const u of users ?? []) {
      const list = byUser.get(u.id) ?? []
      await sendMail(
        u.email,
        `【時間貸し利用】${dateLabel(v.date)} 営業中止のお知らせ`,
        mailBody([
          `${u.name} 様`,
          '',
          `誠に申し訳ございませんが、${dateLabel(v.date)} の次の時間帯は営業を中止いたします。`,
          ...(v.reason ? ['', `理由: ${v.reason}`] : []),
          '',
          ...list.map((r) => `・${hourLabel(r.hour)}`),
          '',
          `返金: ${yen(list.reduce((s, r) => s + r.refundCash, 0))}／ポイントの返還: ${list
            .reduce((s, r) => s + r.refundPoints, 0)
            .toLocaleString('ja-JP')}pt（手数料はかかりません）`,
          '※現在は試作のため、実際のご請求・ご返金はありません。',
          HOURLY_URL,
        ])
      )
    }
    return NextResponse.json({ ok: true, refunded: rows.length, people: byUser.size })
  }

  if (v.action === 'userFlags') {
    const patch: Record<string, boolean> = {}
    if (v.isGraduate !== undefined) patch.is_graduate = v.isGraduate
    if (v.tester !== undefined) patch.hourly_tester = v.tester
    if (v.blocked !== undefined) patch.hourly_blocked = v.blocked
    if (Object.keys(patch).length === 0) return NextResponse.json({ error: '入力内容を確認してください' }, { status: 400 })
    const { error } = await supabaseAdmin.from('ft_users').update(patch).eq('id', v.userId)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  }

  const { error } = await supabaseAdmin.from('ft_hourly_reports').update({ handled: v.handled }).eq('id', v.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}
