import 'server-only'
import { supabaseAdmin } from '@/lib/supabase'
import { courseItemLabel, ITEM_TYPE_LABEL } from '@/lib/course-labels'
import { newTicketCode } from '@/lib/ticket-code'
import { mailBody, notifyAdmins, sendMail } from '@/lib/notify'
import { jstDateLabel } from '@/lib/bank'
import { SITE_URL } from '@/lib/site'

// 支払い済みになった注文のチケット発行と、購入完了の通知。
// カード決済（Stripe Webhook）と銀行振込（管理者の入金確認）の両方から使う

interface OrderRef {
  id: string
  course_item_id: string | null
  shop_product_id: string | null
}

// 注文の商品名（メール・管理画面用）
export async function orderLabel(order: OrderRef): Promise<string> {
  if (order.shop_product_id) {
    const { data: product } = await supabaseAdmin
      .from('ft_shop_products')
      .select('name')
      .eq('id', order.shop_product_id)
      .single()
    return product?.name ?? '利用券'
  }
  const { data: orderItems } = await supabaseAdmin
    .from('ft_ticket_order_items')
    .select('item:ft_course_items(*)')
    .eq('order_id', order.id)
  const items = (orderItems ?? [])
    .map(
      (r) =>
        r.item as unknown as {
          machine: string
          license: string
          experience: string
          item_type: string
          days: number | null
        } | null
    )
    .filter((i) => i !== null)
  items.sort((a) => (a!.item_type === 'basic' ? -1 : 1))
  if (items.length === 0) return '講座チケット'
  return (
    courseItemLabel(items[0]!) +
    items
      .slice(1)
      .map((i) => `＋${ITEM_TYPE_LABEL[i!.item_type]}`)
      .join('')
  )
}

// チケットコードを発行する。失敗時は error を返す（呼び出し側でやり直せるようにする）
export async function issueTickets(order: OrderRef): Promise<{ error: string | null }> {
  // ===== 利用券（訓練会・貸切）: セットは1回券コードを枚数分発行する =====
  if (order.shop_product_id) {
    const { data: product } = await supabaseAdmin
      .from('ft_shop_products')
      .select('*')
      .eq('id', order.shop_product_id)
      .single()
    const { data: activity } = await supabaseAdmin
      .from('ft_activities')
      .select('id')
      .eq('slug', product?.activity_slug ?? '')
      .single()

    const uses = product?.uses ?? 1
    const rows = Array.from({ length: uses }, () => ({
      code: newTicketCode(),
      description: `購入チケット: ${product?.name ?? '利用券'}`,
      activity_id: activity?.id ?? null,
      remaining_uses: 1,
      ticket_order_id: order.id,
    }))
    const { data: coupons, error } = await supabaseAdmin.from('ft_coupons').insert(rows).select('id')
    if (error) return { error: error.message }
    await supabaseAdmin
      .from('ft_ticket_orders')
      .update({ coupon_id: coupons?.[0]?.id ?? null })
      .eq('id', order.id)
    return { error: null }
  }

  // ===== 講座チケット: 基本講習 + 限定解除オプションを1枚に統合して発行 =====
  const label = await orderLabel(order)
  const { data: courseActivity } = await supabaseAdmin
    .from('ft_activities')
    .select('id')
    .eq('slug', 'course')
    .single()
  const { data: coupon, error } = await supabaseAdmin
    .from('ft_coupons')
    .insert({
      code: newTicketCode(),
      description: label === '講座チケット' ? '購入チケット' : `購入チケット: ${label}`,
      activity_id: courseActivity?.id ?? null,
      course_item_id: order.course_item_id,
      remaining_uses: 1,
      ticket_order_id: order.id,
    })
    .select('id')
    .single()
  if (error) return { error: error.message }
  await supabaseAdmin.from('ft_ticket_orders').update({ coupon_id: coupon.id }).eq('id', order.id)
  return { error: null }
}

// 購入完了の通知（購入者へチケットコード、管理者へ購入の知らせ）
export async function sendPurchaseMails(orderId: string): Promise<void> {
  const { data: order } = await supabaseAdmin
    .from('ft_ticket_orders')
    .select('id, price_jpy, payment_method, course_item_id, shop_product_id, user:ft_users(name, email, company_name)')
    .eq('id', orderId)
    .single()
  if (!order) return
  const user = (Array.isArray(order.user) ? order.user[0] : order.user) as {
    name: string
    email: string
    company_name: string | null
  } | null
  const { data: coupons } = await supabaseAdmin
    .from('ft_coupons')
    .select('code, expires_at')
    .eq('ticket_order_id', orderId)
    .order('code')
  const codes = (coupons ?? []).map((c) => c.code as string)
  const expires = coupons?.[0]?.expires_at ? jstDateLabel(coupons[0].expires_at as string) : null
  const label = await orderLabel(order)
  const method = order.payment_method === 'bank_transfer' ? '銀行振込' : 'クレジットカード'
  const amount = `${(order.price_jpy as number).toLocaleString('ja-JP')}円（税込）`

  if (user?.email) {
    await sendMail(
      user.email,
      '【フライトライブ】チケットを発行しました',
      mailBody([
        `${user.name} 様`,
        '',
        order.payment_method === 'bank_transfer'
          ? 'ご入金を確認しました。チケットを発行しましたのでお知らせします。'
          : 'ご購入ありがとうございます。チケットを発行しましたのでお知らせします。',
        '',
        `商品: ${label}`,
        `金額: ${amount}`,
        `お支払い方法: ${method}`,
        '',
        codes.length > 1 ? `チケットコード（${codes.length}枚）:` : 'チケットコード:',
        ...codes.map((c) => `  ${c}`),
        ...(expires ? ['', `有効期限: ${expires}`] : []),
        '',
        '予約時に「チケットコード」欄へ入力してご利用ください。',
        `発行済みのコードは「マイチケット」でいつでも確認できます: ${SITE_URL}/booking/tickets`,
      ])
    )
  }
  await notifyAdmins(
    `【チケット購入】${label}（${method}）`,
    mailBody([
      'チケットが購入され、コードを発行しました。',
      '',
      `購入者: ${user?.name ?? '不明'}${user?.company_name ? `（${user.company_name}）` : ''}`,
      `メール: ${user?.email ?? '不明'}`,
      `商品: ${label}`,
      `金額: ${amount}`,
      `お支払い方法: ${method}`,
      `発行枚数: ${codes.length}枚`,
    ])
  )
}
