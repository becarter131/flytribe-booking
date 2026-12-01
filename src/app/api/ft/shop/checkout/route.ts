import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { getStripe } from '@/lib/stripe'
import { courseItemLabel, ITEM_TYPE_LABEL } from '@/lib/course-labels'
import { bankLines, jstDateLabel, TRANSFER_DEADLINE_DAYS } from '@/lib/bank'
import { mailBody, notifyAdmins, sendMail } from '@/lib/notify'
import { SITE_URL } from '@/lib/site'

const schema = z
  .object({
    basicItemId: z.uuid().optional(),             // 講座チケット: 基本講習
    optionItemIds: z.array(z.uuid()).max(3).optional().default([]), // 限定解除オプション
    shopProductId: z.uuid().optional(),           // 利用券（飛行会・貸切）
    userId: z.uuid(),
    paymentMethod: z.enum(['card', 'bank_transfer']).optional().default('card'),
  })
  .refine((v) => !!v.basicItemId !== !!v.shopProductId, {
    message: 'basicItemId か shopProductId のどちらか一方を指定してください',
  })

// 1人が同時に持てる振込待ちの注文の上限（いたずら・押し間違いの積み上がりを防ぐ）
const MAX_PENDING_TRANSFERS = 5

// 失敗した注文レコードを取り消す（未決済の pending のみ）
async function discardOrder(orderId: string): Promise<void> {
  await supabaseAdmin.from('ft_ticket_order_items').delete().eq('order_id', orderId)
  await supabaseAdmin.from('ft_ticket_orders').delete().eq('id', orderId).eq('status', 'pending')
}

interface Line {
  name: string // 決済画面・メールに出す名前
  priceJpy: number
  courseItemId?: string
}

// ショップ購入: 利用券（飛行会・貸切）または 講座チケット（基本講習 + 限定解除オプション）。
// - カード: Stripe Checkout へ進む（決済完了の Webhook でチケットを発行）
// - 銀行振込: 会社の口座を案内して振込待ちにする（管理者が入金確認するとチケットを発行）
export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: '入力内容を確認してください' }, { status: 400 })
  }
  const { basicItemId, optionItemIds, shopProductId, userId, paymentMethod } = parsed.data

  const { data: user } = await supabaseAdmin
    .from('ft_users')
    .select('*')
    .eq('id', userId)
    .single()
  if (!user) return NextResponse.json({ error: '利用者登録が必要です' }, { status: 400 })

  // ===== 購入内容を確かめる =====
  let lines: Line[]
  let label: string // 注文全体の商品名
  if (shopProductId) {
    const { data: product } = await supabaseAdmin
      .from('ft_shop_products')
      .select('*')
      .eq('id', shopProductId)
      .eq('is_active', true)
      .single()
    if (!product) return NextResponse.json({ error: '商品が見つかりません' }, { status: 404 })
    lines = [{ name: product.name, priceJpy: product.price_jpy }]
    label = product.name
  } else {
    const { data: basic } = await supabaseAdmin
      .from('ft_course_items')
      .select('*')
      .eq('id', basicItemId!)
      .eq('is_active', true)
      .single()
    if (!basic || basic.item_type !== 'basic') {
      return NextResponse.json({ error: '基本講習を選択してください' }, { status: 400 })
    }
    // オプションの検証: 同じ機体・等級・区分の限定解除のみ許可
    const options: (typeof basic)[] = []
    for (const optionId of optionItemIds) {
      const { data: option } = await supabaseAdmin
        .from('ft_course_items')
        .select('*')
        .eq('id', optionId)
        .eq('is_active', true)
        .single()
      if (
        !option ||
        option.item_type === 'basic' ||
        option.machine !== basic.machine ||
        option.license !== basic.license ||
        option.experience !== basic.experience
      ) {
        return NextResponse.json(
          { error: '選択したオプションはこの基本講習に追加できません' },
          { status: 400 }
        )
      }
      options.push(option)
    }
    lines = [basic, ...options].map((i) => ({
      name:
        i.item_type === 'basic'
          ? `講座チケット: ${courseItemLabel(i)}`
          : `限定解除オプション: ${ITEM_TYPE_LABEL[i.item_type]}`,
      priceJpy: i.price_jpy,
      courseItemId: i.id,
    }))
    label = courseItemLabel(basic) + options.map((o) => `＋${ITEM_TYPE_LABEL[o.item_type]}`).join('')
  }
  const total = lines.reduce((s, l) => s + l.priceJpy, 0)

  const stripe = getStripe()
  if (paymentMethod === 'card' && !stripe) {
    return NextResponse.json({ error: '決済機能が設定されていません' }, { status: 500 })
  }
  if (paymentMethod === 'bank_transfer') {
    const { count } = await supabaseAdmin
      .from('ft_ticket_orders')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('payment_method', 'bank_transfer')
      .eq('status', 'pending')
    if ((count ?? 0) >= MAX_PENDING_TRANSFERS) {
      return NextResponse.json(
        {
          error:
            'お振込み待ちのご注文が複数あります。先のご注文のお振込み、またはお問い合わせフォームからの取り消しのご連絡をお願いします',
        },
        { status: 400 }
      )
    }
  }

  // ===== 注文を記録する =====
  const deadline =
    paymentMethod === 'bank_transfer'
      ? new Date(Date.now() + TRANSFER_DEADLINE_DAYS * 24 * 3600 * 1000).toISOString()
      : null
  const { data: order, error } = await supabaseAdmin
    .from('ft_ticket_orders')
    .insert({
      user_id: userId,
      shop_product_id: shopProductId ?? null,
      course_item_id: basicItemId ?? null,
      price_jpy: total,
      payment_method: paymentMethod,
      transfer_deadline: deadline,
    })
    .select()
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  if (!shopProductId) {
    const { error: itemsError } = await supabaseAdmin.from('ft_ticket_order_items').insert(
      lines.map((l) => ({
        order_id: order.id,
        course_item_id: l.courseItemId,
        price_jpy: l.priceJpy,
      }))
    )
    if (itemsError) {
      await discardOrder(order.id)
      return NextResponse.json({ error: itemsError.message }, { status: 400 })
    }
  }

  const proto = req.headers.get('x-forwarded-proto') ?? 'http'
  const origin = req.headers.get('origin') ?? `${proto}://${req.headers.get('host')}`

  // ===== 銀行振込: 振込先を案内して振込待ちにする =====
  if (paymentMethod === 'bank_transfer') {
    const amount = `${total.toLocaleString('ja-JP')}円（税込）`
    const deadlineLabel = jstDateLabel(deadline!)
    const statusUrl = `${SITE_URL}/booking/shop/success/${order.id}`
    // 応答を返す前に送信まで終わらせる（待たずに返すと Vercel で処理が止められることがある）
    await Promise.all([
      sendMail(
        user.email,
        '【フライトライブ】お振込みのご案内',
        mailBody([
          `${user.name} 様`,
          '',
          'ご注文ありがとうございます。下記の口座へお振込みをお願いします。',
          'ご入金を確認しましたら、チケットコードをメールでお送りします。',
          '',
          `商品: ${label}`,
          `お振込金額: ${amount}`,
          `お振込期限: ${deadlineLabel}`,
          '',
          '■ お振込先',
          ...bankLines(),
          '',
          `・お振込名義は、ご登録のお名前（${user.name} 様）または法人名でお願いします。`,
          '  別の名義で振り込まれる場合は、お問い合わせフォームからお知らせください。',
          '・振込手数料はお客様のご負担でお願いします。',
          '・ご入金の確認には、通常1〜3営業日かかります。',
          '・期限までにご入金を確認できない場合、ご注文を取り消すことがあります。',
          '',
          `ご注文の状況: ${statusUrl}`,
        ])
      ),
      notifyAdmins(
        `【振込待ち】${label}（${total.toLocaleString('ja-JP')}円）`,
        mailBody([
          '銀行振込での注文が入りました。入金を確認したら、管理画面の「振込待ちの注文」で「入金確認済み」を押してください（チケットが発行されます）。',
          '',
          `注文者: ${user.name}${user.company_name ? `（${user.company_name}）` : ''}`,
          `メール: ${user.email}`,
          `電話: ${user.phone ?? '未登録'}`,
          `商品: ${label}`,
          `金額: ${amount}`,
          `振込期限: ${deadlineLabel}`,
          '',
          `管理画面: ${SITE_URL}/booking/dashboard`,
        ])
      ),
    ]).catch(console.error)
    return NextResponse.json(
      { checkoutUrl: `${origin}/booking/shop/success/${order.id}` },
      { status: 201 }
    )
  }

  // ===== カード: Stripe Checkout =====
  try {
    const session = await stripe!.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: lines.map((l) => ({
        price_data: {
          currency: 'jpy',
          product_data: { name: l.name },
          unit_amount: l.priceJpy,
        },
        quantity: 1,
      })),
      customer_email: user.email,
      metadata: { ftTicketOrderId: order.id },
      success_url: `${origin}/booking/shop/success/${order.id}`,
      cancel_url: `${origin}/booking/shop`,
    })
    return NextResponse.json({ checkoutUrl: session.url }, { status: 201 })
  } catch (e) {
    console.error('checkout session create failed:', e)
    await discardOrder(order.id)
    return NextResponse.json(
      { error: '決済ページの作成に失敗しました。時間をおいて再度お試しください' },
      { status: 400 }
    )
  }
}
