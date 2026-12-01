import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { BANK_ACCOUNT } from '@/lib/bank'
import { orderLabel } from '@/lib/ticket-issue'

// チケット購入注文の状態と発行済みコード（決済完了ページ・振込案内ページ用）
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const { data: order } = await supabaseAdmin
    .from('ft_ticket_orders')
    .select('id, status, price_jpy, payment_method, transfer_deadline, course_item_id, shop_product_id')
    .eq('id', id)
    .single()
  if (!order) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const { data: coupons } = await supabaseAdmin
    .from('ft_coupons')
    .select('code')
    .eq('ticket_order_id', order.id)
    .order('code')

  const waitingTransfer = order.payment_method === 'bank_transfer' && order.status === 'pending'

  return NextResponse.json({
    status: order.status,
    priceJpy: order.price_jpy,
    paymentMethod: order.payment_method ?? 'card',
    itemLabel: await orderLabel(order),
    ticketCodes: (coupons ?? []).map((c) => c.code),
    // 振込待ちの間だけ、振込先と期限を返す
    transferDeadline: waitingTransfer ? order.transfer_deadline : null,
    bank: waitingTransfer ? BANK_ACCOUNT : null,
  })
}
