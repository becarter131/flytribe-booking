import { randomBytes } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/admin-auth'
import { mailBody, sendMail } from '@/lib/notify'
import { SITE_URL } from '@/lib/site'
import { itemMailLines, type DroneOrderItem } from '@/lib/drones'

// 機体販売ショップの管理（管理者用）:
// 注文の入金確認（ポイント付与）・発送済み・取り消し、商品の価格と掲載、ショップの公開、公開前に見せる会員の指定

interface UserRef {
  name: string
  email: string
  phone: string | null
  company_name: string | null
}
const userOf = (u: unknown): UserRef | null => (Array.isArray(u) ? u[0] : u) as UserRef | null
const yen = (n: number) => `${n.toLocaleString('ja-JP')}円（税込）`

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  // 領収書・発注書の画面用: 注文1件と、書類に載せる発行者の情報・社印
  const docId = req.nextUrl.searchParams.get('doc')
  if (docId) {
    if (!z.uuid().safeParse(docId).success) return NextResponse.json({ error: '注文が見つかりません' }, { status: 404 })
    const [{ data: shopDoc }, { data: o }] = await Promise.all([
      supabaseAdmin.from('ft_drone_shop').select('doc_issuer, doc_seal').eq('id', 1).maybeSingle(),
      supabaseAdmin
        .from('ft_drone_orders')
        .select(
          'id, status, items, total_jpy, shipping_jpy, delivery, created_at, paid_at, ship_name, ship_zip, ship_address, ship_phone, user:ft_users(name, email, phone, company_name)'
        )
        .eq('id', docId)
        .maybeSingle(),
    ])
    if (!o) return NextResponse.json({ error: '注文が見つかりません' }, { status: 404 })
    const user = userOf(o.user)
    return NextResponse.json({
      issuer: shopDoc?.doc_issuer ?? null,
      seal: shopDoc?.doc_seal ?? null,
      order: {
        id: o.id,
        status: o.status,
        items: ((o.items ?? []) as DroneOrderItem[]).map((i) => ({ name: i.name, unitPriceJpy: i.unitPriceJpy, quantity: i.quantity })),
        totalJpy: o.total_jpy,
        shippingJpy: o.shipping_jpy,
        delivery: o.delivery,
        orderedAt: o.created_at,
        paidAt: o.paid_at,
        shipName: o.ship_name,
        shipZip: o.ship_zip,
        shipAddress: o.ship_address,
        shipPhone: o.ship_phone,
        userName: user?.name ?? '',
        companyName: user?.company_name ?? null,
      },
    })
  }

  const since = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString()
  const [{ data: shop }, { data: products, error }, { data: orders }, { data: users }] = await Promise.all([
    supabaseAdmin.from('ft_drone_shop').select('is_open, invite_key, shipping_fee_jpy, free_shipping_min_jpy').eq('id', 1).maybeSingle(),
    supabaseAdmin
      .from('ft_drone_products')
      .select('id, dji_id, ean, name, series, category, list_price_jpy, price_jpy, is_active')
      .order('sort'),
    supabaseAdmin
      .from('ft_drone_orders')
      .select(
        'id, status, items, total_jpy, shipping_jpy, delivery, pass_count, points, created_at, transfer_deadline, paid_at, shipped_at, ship_name, ship_zip, ship_address, ship_phone, note, user:ft_users(name, email, phone, company_name)'
      )
      .or(`status.in.(pending,paid),created_at.gte.${since}`)
      .order('created_at', { ascending: false })
      .limit(200),
    supabaseAdmin.from('ft_users').select('id, name, email, company_name, drone_buyer').order('created_at', { ascending: false }),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const now = Date.now()
  return NextResponse.json({
    isOpen: shop?.is_open === true,
    shippingFeeJpy: shop?.shipping_fee_jpy ?? 800,
    freeShippingMinJpy: shop?.free_shipping_min_jpy ?? 11000,
    inviteUrl: shop?.invite_key ? `${SITE_URL}/booking/drones?k=${shop.invite_key}` : null,
    users: (users ?? []).map((u) => ({ id: u.id, name: u.name, email: u.email, companyName: u.company_name ?? null, allowed: u.drone_buyer === true })),
    products: (products ?? []).map((p) => ({
      id: p.id,
      djiId: p.dji_id,
      ean: p.ean,
      name: p.name,
      series: p.series,
      category: p.category,
      listPriceJpy: p.list_price_jpy,
      priceJpy: p.price_jpy,
      isActive: p.is_active,
    })),
    orders: (orders ?? []).map((o) => {
      const user = userOf(o.user)
      return {
        id: o.id,
        status: o.status,
        items: ((o.items ?? []) as DroneOrderItem[]).map((i) => ({ name: i.name, unitPriceJpy: i.unitPriceJpy, quantity: i.quantity })),
        totalJpy: o.total_jpy,
        shippingJpy: o.shipping_jpy,
        delivery: o.delivery,
        passCount: o.pass_count,
        points: o.points,
        orderedAt: o.created_at,
        deadline: o.transfer_deadline,
        overdue: o.status === 'pending' && new Date(o.transfer_deadline).getTime() < now,
        paidAt: o.paid_at,
        shippedAt: o.shipped_at,
        shipName: o.ship_name,
        shipZip: o.ship_zip,
        shipAddress: o.ship_address,
        shipPhone: o.ship_phone,
        note: o.note,
        userName: user?.name ?? '不明',
        companyName: user?.company_name ?? null,
        email: user?.email ?? null,
      }
    }),
  })
}

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('confirm'), orderId: z.uuid() }),
  z.object({ action: z.literal('ship'), orderId: z.uuid() }),
  z.object({ action: z.literal('cancel'), orderId: z.uuid() }),
  z.object({ action: z.literal('setOpen'), isOpen: z.boolean() }),
  z.object({ action: z.literal('buyer'), userId: z.uuid(), allowed: z.boolean() }),
  z.object({ action: z.literal('newInvite') }),
  z.object({
    action: z.literal('shipping'),
    feeJpy: z.number().int().min(0).max(100_000),
    freeMinJpy: z.number().int().min(0).max(10_000_000),
  }),
  z.object({
    action: z.literal('product'),
    productId: z.uuid(),
    priceJpy: z.number().int().min(1).max(100_000_000).optional(),
    isActive: z.boolean().optional(),
  }),
])

const ORDER_COLUMNS = 'id, items, delivery, total_jpy, points, user:ft_users(name, email, phone, company_name)'

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied
  const parsed = actionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください' }, { status: 400 })
  const a = parsed.data

  if (a.action === 'setOpen') {
    const { error } = await supabaseAdmin.from('ft_drone_shop').update({ is_open: a.isOpen }).eq('id', 1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // 案内用リンクを作り直す（前のリンクは使えなくなる。すでに許可済みの会員はそのまま）
  if (a.action === 'newInvite') {
    const { error } = await supabaseAdmin.from('ft_drone_shop').update({ invite_key: randomBytes(18).toString('base64url') }).eq('id', 1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // 送料の設定（これからの注文に使う。すでに入った注文の金額は変わらない）
  if (a.action === 'shipping') {
    const { error } = await supabaseAdmin
      .from('ft_drone_shop')
      .update({ shipping_fee_jpy: a.feeJpy, free_shipping_min_jpy: a.freeMinJpy })
      .eq('id', 1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  if (a.action === 'buyer') {
    const { error } = await supabaseAdmin.from('ft_users').update({ drone_buyer: a.allowed }).eq('id', a.userId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  if (a.action === 'product') {
    const patch: Record<string, unknown> = {}
    if (a.priceJpy !== undefined) patch.price_jpy = a.priceJpy
    if (a.isActive !== undefined) patch.is_active = a.isActive
    if (Object.keys(patch).length === 0) return NextResponse.json({ ok: true })
    const { error } = await supabaseAdmin.from('ft_drone_products').update(patch).eq('id', a.productId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  const already = NextResponse.json({ error: 'この注文はすでに処理されています。画面を更新してください' }, { status: 409 })

  // 入金確認: 入金済みへの変更とポイントの付与を、データベース側の1つの処理で行う
  if (a.action === 'confirm') {
    const { data: result, error } = await supabaseAdmin.rpc('ft_drone_confirm', { p_order: a.orderId })
    if (error) {
      if (error.message.includes('すでに処理')) return already
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    const points = (result as { points?: number } | null)?.points ?? 0
    const passes = (result as { passes?: number } | null)?.passes ?? 0
    const { data: order } = await supabaseAdmin.from('ft_drone_orders').select(ORDER_COLUMNS).eq('id', a.orderId).maybeSingle()
    const user = userOf(order?.user)
    if (order && user?.email) {
      await sendMail(
        user.email,
        '【フライトライブ】ご入金を確認しました（機体のご注文）',
        mailBody([
          `${user.name} 様`,
          '',
          'ご入金を確認しました。ありがとうございます。',
          order.delivery === 'pickup' ? 'お受け取りの日時について、あらためてメールでご連絡します。' : '発送しましたら、あらためてメールでお知らせします。',
          '',
          ...itemMailLines((order.items ?? []) as DroneOrderItem[]),
          `金額: ${yen(order.total_jpy)}`,
          `付与したポイント: ${points.toLocaleString('ja-JP')}ポイント`,
          ...(passes > 0 ? [`発行した特典: 時間貸し利用1時間の無料チケット ${passes}枚（有効期限は本日から6か月。時間貸し利用のご予約でお使いいただけます）`] : []),
          '',
          `ご注文の状況: ${SITE_URL}/booking/drones/order/${order.id}`,
        ])
      ).catch(console.error)
    }
    return NextResponse.json({ ok: true, points, passes })
  }

  // 発送済み（入金確認済みの注文だけ）/ 取り消し（振込待ちの注文だけ）
  const from = a.action === 'ship' ? 'paid' : 'pending'
  const { data: order, error } = await supabaseAdmin
    .from('ft_drone_orders')
    .update(a.action === 'ship' ? { status: 'shipped', shipped_at: new Date().toISOString() } : { status: 'cancelled' })
    .eq('id', a.orderId)
    .eq('status', from)
    .select(ORDER_COLUMNS)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!order) return already

  const user = userOf(order.user)
  if (user?.email) {
    const itemLines = itemMailLines((order.items ?? []) as DroneOrderItem[])
    await sendMail(
      user.email,
      a.action === 'ship' ? (order.delivery === 'pickup' ? '【フライトライブ】商品をお渡ししました' : '【フライトライブ】商品を発送しました') : '【フライトライブ】ご注文を取り消しました',
      mailBody(
        a.action === 'ship'
          ? [
              `${user.name} 様`,
              '',
              order.delivery === 'pickup' ? 'ご注文の商品をお渡ししました。ありがとうございました。' : 'ご注文の商品を発送しました。到着までしばらくお待ちください。',
              '',
              ...itemLines,
            ]
          : [
              `${user.name} 様`,
              '',
              '機体のご注文を取り消しましたのでお知らせします。',
              '',
              ...itemLines,
              `金額: ${yen(order.total_jpy)}`,
              '',
              'すでにお振込み済みの場合や、お心当たりのない場合は、お手数ですがお問い合わせフォームからご連絡ください。',
            ]
      )
    ).catch(console.error)
  }
  return NextResponse.json({ ok: true })
}
