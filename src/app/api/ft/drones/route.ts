import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { BANK_ACCOUNT, bankLines, jstDateLabel, TRANSFER_DEADLINE_DAYS } from '@/lib/bank'
import { mailBody, notifyAdmins, sendMail } from '@/lib/notify'
import { pointsBalance } from '@/lib/hourly-server'
import {
  itemMailLines,
  itemsLabel,
  MAX_CART_LINES,
  MAX_PENDING_ORDERS,
  MAX_QUANTITY,
  pointsFor,
  shippingFor,
  type DroneOrderItem,
} from '@/lib/drones'
import { SITE_URL } from '@/lib/site'

// 機体販売ショップ（利用者向け）。支払いは銀行振込のみ。
// GET: 商品一覧・自分のポイントと注文 / ?order=<id> で注文1件の状況（振込先の案内）
// POST: 注文する（振込先をメールで案内し、振込待ちにする）
// 公開前（ft_drone_shop.is_open = false）は、案内用リンク（?k=<鍵>）を開いた人と、許可済みの会員（ft_users.drone_buyer）にだけ商品を出す。
// ログインした会員が正しい鍵で開くと、その会員を許可済みにする（次からは鍵なしで開ける）

// ショップに入れるか。鍵が正しく、まだ許可済みでない会員は、ここで許可済みにする
async function access(user: { id: string; drone_buyer: boolean } | null, key: string | null | undefined) {
  const { data } = await supabaseAdmin.from('ft_drone_shop').select('is_open, invite_key, shipping_fee_jpy, free_shipping_min_jpy').eq('id', 1).maybeSingle()
  const open = data?.is_open === true
  const keyOk = !!key && !!data?.invite_key && key === data.invite_key
  if (keyOk && user && !user.drone_buyer) {
    await supabaseAdmin.from('ft_users').update({ drone_buyer: true }).eq('id', user.id)
  }
  return {
    open,
    visible: open || keyOk || user?.drone_buyer === true,
    shipping: { feeJpy: data?.shipping_fee_jpy ?? 800, freeMinJpy: data?.free_shipping_min_jpy ?? 11000 },
  }
}

async function findBuyer(userId: string | null) {
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return null
  const { data } = await supabaseAdmin.from('ft_users').select('id, drone_buyer, name, phone, ship_zip, ship_address').eq('id', userId).maybeSingle()
  return data
}

export async function GET(req: NextRequest) {
  const orderId = req.nextUrl.searchParams.get('order')
  if (orderId) {
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data: o } = await supabaseAdmin
      .from('ft_drone_orders')
      .select('status, items, total_jpy, shipping_jpy, points, transfer_deadline, delivery, pass_count')
      .eq('id', orderId)
      .maybeSingle()
    if (!o) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const waiting = o.status === 'pending'
    return NextResponse.json({
      status: o.status,
      items: ((o.items ?? []) as DroneOrderItem[]).map((i) => ({ name: i.name, unitPriceJpy: i.unitPriceJpy, quantity: i.quantity })),
      totalJpy: o.total_jpy,
      shippingJpy: o.shipping_jpy,
      delivery: o.delivery,
      passCount: o.pass_count,
      // 付与済みならその数、振込待ちなら予定の数（送料はポイントの対象外）
      points: waiting ? pointsFor(o.total_jpy - o.shipping_jpy) : o.points,
      transferDeadline: waiting ? o.transfer_deadline : null,
      bank: waiting ? BANK_ACCOUNT : null,
    })
  }

  const user = await findBuyer(req.nextUrl.searchParams.get('userId'))
  const { open, visible, shipping } = await access(user, req.nextUrl.searchParams.get('k'))
  if (!visible) return NextResponse.json({ open, visible, shipping, loggedIn: !!user, products: [], points: null, orders: [] })

  const [{ data: products }, { data: orders }, points, { data: passes }] = await Promise.all([
    supabaseAdmin
      .from('ft_drone_products')
      .select('id, name, series, category, price_jpy')
      .eq('is_active', true)
      .order('sort'),
    user
      ? supabaseAdmin
          .from('ft_drone_orders')
          .select('id, status, items, total_jpy, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [] }),
    user ? pointsBalance(user.id) : Promise.resolve(null),
    user
      ? supabaseAdmin
          .from('ft_hourly_passes')
          .select('expires_at')
          .eq('user_id', user.id)
          .eq('status', 'active')
          .gt('expires_at', new Date().toISOString())
          .order('expires_at')
      : Promise.resolve({ data: [] }),
  ])

  return NextResponse.json({
    open,
    visible,
    loggedIn: !!user,
    shipping,
    points,
    // 使える無料チケット（時間貸し1時間）の有効期限
    passes: (passes ?? []).map((p) => p.expires_at),
    // お届け先の初期値。お名前と電話は会員情報から、住所は前回のご注文から
    ship: user
      ? { name: user.name, phone: user.phone ?? '', zip: user.ship_zip ?? '', address: user.ship_address ?? '' }
      : null,
    products: (products ?? []).map((p) => ({ id: p.id, name: p.name, series: p.series, category: p.category, priceJpy: p.price_jpy })),
    orders: (orders ?? []).map((o) => ({
      id: o.id,
      status: o.status,
      label: itemsLabel((o.items ?? []) as DroneOrderItem[]),
      totalJpy: o.total_jpy,
      orderedAt: o.created_at,
    })),
  })
}

const schema = z.object({
  userId: z.uuid(),
  items: z
    .array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(MAX_QUANTITY) }))
    .min(1)
    .max(MAX_CART_LINES),
  delivery: z.enum(['ship', 'pickup']).default('ship'),
  shipName: z.string().trim().min(1).max(60),
  // 宅配のときだけ必須（下で確かめる）
  shipZip: z.string().trim().max(10).optional().default(''),
  shipAddress: z.string().trim().max(200).optional().default(''),
  shipPhone: z.string().trim().regex(/^[0-9+\-() ]{9,20}$/),
  note: z.string().trim().max(500).optional().default(''),
  key: z.string().max(100).optional(),
})

export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: '入力内容を確認してください（郵便番号は7桁、電話番号は数字で入力してください）' }, { status: 400 })
  }
  const v = parsed.data
  const pickup = v.delivery === 'pickup'
  if (!pickup && (!/^\d{3}-?\d{4}$/.test(v.shipZip) || v.shipAddress.length < 5)) {
    return NextResponse.json({ error: '入力内容を確認してください（郵便番号は7桁、住所は都道府県から入力してください）' }, { status: 400 })
  }

  const { data: user } = await supabaseAdmin
    .from('ft_users')
    .select('id, name, email, phone, company_name, drone_buyer')
    .eq('id', v.userId)
    .maybeSingle()
  if (!user) return NextResponse.json({ error: '利用者登録が必要です' }, { status: 400 })
  const shop = await access(user, v.key)
  if (!shop.visible) {
    return NextResponse.json({ error: '機体販売ショップは準備中です' }, { status: 403 })
  }

  // 価格と商品名は、送られてきた値ではなくデータベースの今の値を使う
  const ids = v.items.map((i) => i.productId)
  if (new Set(ids).size !== ids.length) return NextResponse.json({ error: '入力内容を確認してください' }, { status: 400 })
  const { data: found } = await supabaseAdmin.from('ft_drone_products').select('id, name, category, price_jpy').in('id', ids).eq('is_active', true)
  const byId = new Map((found ?? []).map((p) => [p.id, p]))
  if (byId.size !== ids.length) {
    return NextResponse.json({ error: '販売を終了した商品が入っています。画面を読み込み直して、かごの中身をご確認ください' }, { status: 404 })
  }
  const items: DroneOrderItem[] = v.items.map((i) => {
    const p = byId.get(i.productId)!
    return { productId: p.id, name: p.name, unitPriceJpy: p.price_jpy, quantity: i.quantity }
  })

  const { count } = await supabaseAdmin
    .from('ft_drone_orders')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('status', 'pending')
  if ((count ?? 0) >= MAX_PENDING_ORDERS) {
    return NextResponse.json(
      { error: 'お振込み待ちのご注文が複数あります。先のご注文のお振込み、またはお問い合わせフォームからの取り消しのご連絡をお願いします' },
      { status: 400 }
    )
  }

  const subtotal = items.reduce((sum, i) => sum + (i.unitPriceJpy ?? 0) * i.quantity, 0)
  const hasPhysical = (found ?? []).some((p) => p.category !== 'care')
  const shipping = pickup ? 0 : shippingFor(subtotal, hasPhysical, shop.shipping.feeJpy, shop.shipping.freeMinJpy)
  // 飛行場受け取りの特典: 機体1台につき無料チケット1枚（入金確認時に発行）
  const categoryOf = new Map((found ?? []).map((p) => [p.id, p.category]))
  const passCount = pickup ? v.items.reduce((sum, i) => sum + (categoryOf.get(i.productId) === 'drone' ? i.quantity : 0), 0) : 0
  const total = subtotal + shipping // お振込みいただく金額
  const deadline = new Date(Date.now() + TRANSFER_DEADLINE_DAYS * 24 * 3600 * 1000).toISOString()
  const { data: order, error } = await supabaseAdmin
    .from('ft_drone_orders')
    .insert({
      user_id: user.id,
      // 1商品だけの注文は従来どおりの列にも入れる。複数のときは items が正
      product_id: items.length === 1 ? items[0].productId : null,
      product_name: itemsLabel(items),
      unit_price_jpy: items.length === 1 ? items[0].unitPriceJpy : null,
      quantity: items.reduce((sum, i) => sum + i.quantity, 0),
      items,
      total_jpy: total,
      shipping_jpy: shipping,
      delivery: v.delivery,
      pass_count: passCount,
      transfer_deadline: deadline,
      ship_name: v.shipName,
      ship_zip: pickup ? null : v.shipZip,
      ship_address: pickup ? null : v.shipAddress,
      ship_phone: v.shipPhone,
      note: v.note || null,
    })
    .select('id')
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  // 次のご注文で入力を省けるよう、お届け先を会員情報に覚えておく（電話は未登録のときだけ）
  const remember = { ...(pickup ? {} : { ship_zip: v.shipZip, ship_address: v.shipAddress }), ...(user.phone ? {} : { phone: v.shipPhone }) }
  if (Object.keys(remember).length > 0) await supabaseAdmin.from('ft_users').update(remember).eq('id', user.id)

  const amount = `${total.toLocaleString('ja-JP')}円（税込）`
  const deadlineLabel = jstDateLabel(deadline)
  const points = pointsFor(subtotal)
  const shippingLine = pickup
    ? '送料: なし（飛行場で受け取り）'
    : `送料: ${shipping > 0 ? `${shipping.toLocaleString('ja-JP')}円` : hasPhysical ? '無料' : 'なし（お届けする物がないため）'}`
  const passLines = passCount > 0 ? [`特典: 時間貸し利用1時間の無料チケット ${passCount}枚（ご入金の確認後に発行・有効期限は発行から6か月）`] : []
  const destLines = pickup
    ? ['■ お受け取り', '飛行場（AICHI AIR BASE）でお受け取り', `${v.shipName} 様 ／ 電話: ${v.shipPhone}`, 'お受け取りの日時は、ご入金の確認後にメールでご相談します。']
    : ['■ お届け先', `${v.shipName} 様`, `〒${v.shipZip} ${v.shipAddress}`, `電話: ${v.shipPhone}`]
  const item = itemsLabel(items)
  // 応答を返す前に送信まで終わらせる（待たずに返すと Vercel で処理が止められることがある）
  await Promise.all([
    sendMail(
      user.email,
      '【フライトライブ】お振込みのご案内（機体のご注文）',
      mailBody([
        `${user.name} 様`,
        '',
        'ご注文ありがとうございます。下記の口座へお振込みをお願いします。',
        pickup ? 'ご入金を確認しましたら、お受け取りの日時についてメールでご連絡します。' : 'ご入金を確認しましたら、発送についてメールでご連絡します。',
        '',
        ...itemMailLines(items),
        shippingLine,
        `お振込金額: ${amount}`,
        `お振込期限: ${deadlineLabel}`,
        `付与予定のポイント: ${points.toLocaleString('ja-JP')}ポイント（ご入金の確認後）`,
        ...passLines,
        '',
        '■ お振込先',
        ...bankLines(),
        '',
        ...destLines,
        '',
        `・お振込名義は、ご登録のお名前（${user.name} 様）または法人名でお願いします。`,
        '  別の名義で振り込まれる場合は、お問い合わせフォームからお知らせください。',
        '・振込手数料はお客様のご負担でお願いします。',
        '・ご入金の確認には、通常1〜3営業日かかります。',
        '・期限までにご入金を確認できない場合、ご注文を取り消すことがあります。',
        '',
        `ご注文の状況: ${SITE_URL}/booking/drones/order/${order.id}`,
      ])
    ),
    notifyAdmins(
      `【機体・振込待ち】${item}（${total.toLocaleString('ja-JP')}円）`,
      mailBody([
        '機体販売ショップで注文が入りました。入金を確認したら、管理画面の「機体販売」で「入金確認済み」を押してください（ポイントが付与されます）。',
        '',
        `注文者: ${user.name}${user.company_name ? `（${user.company_name}）` : ''}`,
        `メール: ${user.email}`,
        ...itemMailLines(items),
        shippingLine,
        `金額: ${amount}`,
        `振込期限: ${deadlineLabel}`,
        pickup
          ? `受け取り: 飛行場で受け取り（${v.shipName} 様 電話 ${v.shipPhone}）／無料チケット ${passCount}枚を入金確認時に発行`
          : `お届け先: ${v.shipName} 様 〒${v.shipZip} ${v.shipAddress} 電話 ${v.shipPhone}`,
        ...(v.note ? [`連絡事項: ${v.note}`] : []),
        '',
        `管理画面: ${SITE_URL}/booking/dashboard/drones`,
      ])
    ),
  ]).catch(console.error)

  return NextResponse.json({ orderId: order.id }, { status: 201 })
}
