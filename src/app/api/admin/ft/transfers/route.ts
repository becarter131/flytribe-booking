import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/admin-auth'
import { issueTickets, orderLabel, sendPurchaseMails } from '@/lib/ticket-issue'
import { mailBody, sendMail } from '@/lib/notify'

// 銀行振込の注文の管理（管理者用）。
// 会社の口座への入金を確認したら「入金確認済み」にする → チケットを発行して購入者へメールする

interface UserRef {
  name: string
  email: string
  phone: string | null
  company_name: string | null
}
const userOf = (u: unknown): UserRef | null => (Array.isArray(u) ? u[0] : u) as UserRef | null

// 振込待ちの注文（古い順）と、直近30日に入金確認・取り消しした注文
export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString()
  const columns =
    'id, status, price_jpy, created_at, transfer_deadline, paid_at, course_item_id, shop_product_id, user:ft_users(name, email, phone, company_name)'
  const [{ data: waiting, error }, { data: done }] = await Promise.all([
    supabaseAdmin
      .from('ft_ticket_orders')
      .select(columns)
      .eq('payment_method', 'bank_transfer')
      .eq('status', 'pending')
      .order('created_at', { ascending: true }),
    supabaseAdmin
      .from('ft_ticket_orders')
      .select(columns)
      .eq('payment_method', 'bank_transfer')
      .neq('status', 'pending')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(30),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const now = Date.now()
  const rows = await Promise.all(
    [...(waiting ?? []), ...(done ?? [])].map(async (o) => {
      const user = userOf(o.user)
      return {
        id: o.id,
        status: o.status,
        priceJpy: o.price_jpy,
        label: await orderLabel(o),
        orderedAt: o.created_at,
        deadline: o.transfer_deadline,
        overdue:
          o.status === 'pending' &&
          o.transfer_deadline != null &&
          new Date(o.transfer_deadline).getTime() < now,
        paidAt: o.paid_at,
        userName: user?.name ?? '不明',
        companyName: user?.company_name ?? null,
        email: user?.email ?? null,
        phone: user?.phone ?? null,
      }
    })
  )
  return NextResponse.json(rows)
}

const actionSchema = z.object({
  orderId: z.uuid(),
  action: z.enum(['confirm', 'cancel']),
})

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  const parsed = actionSchema.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: '入力内容を確認してください' }, { status: 400 })
  }
  const { orderId, action } = parsed.data

  // 二重処理防止: 振込待ち（pending）の銀行振込の注文だけを更新し、更新できた場合だけ先へ進む
  const { data: order, error } = await supabaseAdmin
    .from('ft_ticket_orders')
    .update(
      action === 'confirm'
        ? { status: 'paid', paid_at: new Date().toISOString() }
        : { status: 'cancelled' }
    )
    .eq('id', orderId)
    .eq('payment_method', 'bank_transfer')
    .eq('status', 'pending')
    .select('id, price_jpy, course_item_id, shop_product_id, user:ft_users(name, email, phone, company_name)')
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!order) {
    return NextResponse.json(
      { error: 'この注文はすでに処理されています。画面を更新してください' },
      { status: 409 }
    )
  }

  if (action === 'confirm') {
    const { error: issueError } = await issueTickets(order)
    if (issueError) {
      // 発行に失敗したら振込待ちへ戻す（もう一度押せるようにする）
      await supabaseAdmin
        .from('ft_ticket_orders')
        .update({ status: 'pending', paid_at: null })
        .eq('id', order.id)
      return NextResponse.json(
        { error: `チケットの発行に失敗しました。もう一度お試しください（${issueError}）` },
        { status: 500 }
      )
    }
    await sendPurchaseMails(order.id).catch(console.error)
    return NextResponse.json({ ok: true })
  }

  const user = userOf(order.user)
  if (user?.email) {
    await sendMail(
      user.email,
      '【フライトライブ】ご注文を取り消しました',
      mailBody([
        `${user.name} 様`,
        '',
        '銀行振込でのご注文を取り消しましたのでお知らせします。',
        '',
        `商品: ${await orderLabel(order)}`,
        `金額: ${(order.price_jpy as number).toLocaleString('ja-JP')}円（税込）`,
        '',
        'すでにお振込み済みの場合や、お心当たりのない場合は、お手数ですがお問い合わせフォームからご連絡ください。',
        'あらためてご購入いただく場合は、ショップからご注文ください。',
      ])
    ).catch(console.error)
  }
  return NextResponse.json({ ok: true })
}
