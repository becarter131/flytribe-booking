import { NextRequest, NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { supabaseAdmin } from '@/lib/supabase'
import { getStripe } from '@/lib/stripe'
import { issueTickets, sendPurchaseMails } from '@/lib/ticket-issue'

// Stripe Webhook: チケット購入の決済完了でチケットコードを発行する
// - カード決済: checkout.session.completed 時点で支払い済み
// - 銀行振込は Stripe を通さない（会社の口座へ直接振込・管理者が入金確認して発行する）
export async function POST(req: NextRequest) {
  const stripe = getStripe()
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!stripe || !secret) {
    return NextResponse.json({ error: 'Stripe is not configured' }, { status: 500 })
  }

  const signature = req.headers.get('stripe-signature')
  if (!signature) {
    return NextResponse.json({ error: 'Missing signature' }, { status: 400 })
  }

  const rawBody = await req.text()
  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, secret)
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const session = event.data.object
    const orderId = session.metadata?.ftTicketOrderId
    if (!orderId) return NextResponse.json({ received: true })

    const paymentIntentId =
      typeof session.payment_intent === 'string'
        ? session.payment_intent
        : session.payment_intent?.id

    // 銀行振込の completed は入金待ち: PaymentIntent の記録だけ行い、発行は入金確認後
    if (session.payment_status !== 'paid') {
      if (paymentIntentId) {
        await supabaseAdmin
          .from('ft_ticket_orders')
          .update({ stripe_payment_intent_id: paymentIntentId })
          .eq('id', orderId)
          .eq('status', 'pending')
      }
      return NextResponse.json({ received: true })
    }

    // 二重処理防止: pending の注文のみ paid に更新し、更新できた場合だけ発行する
    const { data: order, error } = await supabaseAdmin
      .from('ft_ticket_orders')
      .update({
        status: 'paid',
        stripe_payment_intent_id: paymentIntentId ?? null,
        paid_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .eq('status', 'pending')
      .select('id, user_id, course_item_id, shop_product_id')
      .maybeSingle()

    if (error) {
      // 500 を返すと Stripe が自動リトライする
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    if (order) {
      const { error: issueError } = await issueTickets(order)
      if (issueError) {
        // 発行に失敗したら注文を支払い待ちへ戻し、500 を返して Stripe にやり直させる
        await supabaseAdmin
          .from('ft_ticket_orders')
          .update({ status: 'pending', paid_at: null })
          .eq('id', order.id)
        return NextResponse.json({ error: issueError }, { status: 500 })
      }
      // 応答を返す前に送信まで終わらせる（待たずに返すと Vercel で処理が止められることがある）
      await sendPurchaseMails(order.id).catch(console.error)
    }
  }

  return NextResponse.json({ received: true })
}
