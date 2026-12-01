import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { newTicketCode } from '@/lib/ticket-code'
import { mailBody, sendMail } from '@/lib/notify'
import { jstDateLabel } from '@/lib/bank'
import { SITE_URL } from '@/lib/site'

// 無料チケットのキャンペーン。
// 共通のリンクを開いた会員に、訓練会に1回使えるチケットを1人1枚発行する（同じ電話番号の別アカウントにも出さない）

const TICKET_MONTHS = 6 // チケットの有効期限（発行からの月数）

interface Campaign {
  id: string
  slug: string
  name: string
  deadline: string
  is_active: boolean
}

const todayJst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

async function campaignOf(slug: string): Promise<Campaign | null> {
  const { data } = await supabaseAdmin
    .from('ft_campaigns')
    .select('id, slug, name, deadline, is_active')
    .eq('slug', slug.toLowerCase())
    .maybeSingle()
  return (data as Campaign | null) ?? null
}

// 受け取り済みのチケット（なければ null）
async function claimedTicket(campaignId: string, userId: string) {
  const { data } = await supabaseAdmin
    .from('ft_campaign_claims')
    .select('coupon:ft_coupons(code, expires_at, remaining_uses)')
    .eq('campaign_id', campaignId)
    .eq('user_id', userId)
    .maybeSingle()
  if (!data) return null
  const coupon = (Array.isArray(data.coupon) ? data.coupon[0] : data.coupon) as {
    code: string
    expires_at: string
    remaining_uses: number
  } | null
  return {
    code: coupon?.code ?? null,
    expiresAt: coupon?.expires_at ?? null,
    used: coupon ? coupon.remaining_uses <= 0 : false,
  }
}

// 受け取り済みのチケットを、コードが付くまで少し待って返す。
// 同時に2回押されたとき、先の処理がチケットを発行し終える前に後の処理が来ることがあるため
async function claimedTicketSettled(campaignId: string, userId: string) {
  let ticket = await claimedTicket(campaignId, userId)
  for (let i = 0; i < 8 && ticket && !ticket.code; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    ticket = await claimedTicket(campaignId, userId)
  }
  return ticket
}

// キャンペーンの内容と、自分が受け取り済みかどうか
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const campaign = await campaignOf(slug)
  if (!campaign) return NextResponse.json({ error: 'このリンクは無効です' }, { status: 404 })

  const userId = z.uuid().safeParse(req.nextUrl.searchParams.get('userId'))
  return NextResponse.json({
    name: campaign.name,
    deadline: campaign.deadline,
    open: campaign.is_active && todayJst() <= campaign.deadline,
    ticketMonths: TICKET_MONTHS,
    claimed: userId.success ? await claimedTicket(campaign.id, userId.data) : null,
  })
}

const claimSchema = z.object({ userId: z.uuid() })

// チケットを受け取る
export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const parsed = claimSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'ログインしてからお受け取りください' }, { status: 400 })
  }
  const { userId } = parsed.data

  const campaign = await campaignOf(slug)
  if (!campaign) return NextResponse.json({ error: 'このリンクは無効です' }, { status: 404 })

  const { data: user } = await supabaseAdmin
    .from('ft_users')
    .select('id, name, email, phone')
    .eq('id', userId)
    .maybeSingle()
  if (!user) {
    return NextResponse.json({ error: 'ログインしてからお受け取りください' }, { status: 400 })
  }

  // すでに受け取っていれば、そのチケットを返す（期限後でも見られるようにする）
  const already = await claimedTicketSettled(campaign.id, userId)
  if (already) return NextResponse.json({ ...already, alreadyClaimed: true })

  if (!campaign.is_active || todayJst() > campaign.deadline) {
    return NextResponse.json({ error: 'このキャンペーンの受け取り期間は終了しました' }, { status: 400 })
  }

  // 同じ電話番号の別アカウントで受け取り済みなら出さない
  const phoneDigits = digits(user.phone)
  if (phoneDigits) {
    const { count } = await supabaseAdmin
      .from('ft_campaign_claims')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaign.id)
      .eq('phone_digits', phoneDigits)
    if ((count ?? 0) > 0) {
      return NextResponse.json(
        { error: 'ご登録の電話番号では、すでにこのチケットを受け取り済みです（お一人様1枚までです）' },
        { status: 400 }
      )
    }
  }

  const { data: activity } = await supabaseAdmin
    .from('ft_activities')
    .select('id, name')
    .eq('slug', 'meetup')
    .single()
  if (!activity) return NextResponse.json({ error: '発行に失敗しました' }, { status: 500 })

  // 先に受け取りの記録を作る（同時に2回押されても、1人1枚の制約で片方だけが通る）
  const { data: claim, error: claimError } = await supabaseAdmin
    .from('ft_campaign_claims')
    .insert({ campaign_id: campaign.id, user_id: userId, phone_digits: phoneDigits || null })
    .select('id')
    .single()
  if (claimError || !claim) {
    const again = await claimedTicketSettled(campaign.id, userId)
    if (again) return NextResponse.json({ ...again, alreadyClaimed: true })
    return NextResponse.json({ error: '発行に失敗しました。もう一度お試しください' }, { status: 500 })
  }

  const expires = new Date()
  expires.setMonth(expires.getMonth() + TICKET_MONTHS)
  const { data: coupon, error: couponError } = await supabaseAdmin
    .from('ft_coupons')
    .insert({
      code: newTicketCode(),
      description: `無料参加チケット: ${campaign.name}`,
      activity_id: activity.id,
      remaining_uses: 1,
      expires_at: expires.toISOString(),
    })
    .select('id, code, expires_at')
    .single()
  if (couponError || !coupon) {
    // 発行できなかったら記録を消して、もう一度受け取れるようにする
    await supabaseAdmin.from('ft_campaign_claims').delete().eq('id', claim.id)
    return NextResponse.json({ error: '発行に失敗しました。もう一度お試しください' }, { status: 500 })
  }
  await supabaseAdmin.from('ft_campaign_claims').update({ coupon_id: coupon.id }).eq('id', claim.id)

  // 応答を返す前に送信まで終わらせる（待たずに返すと Vercel で処理が止められることがある）
  await sendMail(
    user.email,
    '【AICHI AIR BASE】訓練会の無料参加チケットをお届けします',
    mailBody([
      `${user.name} 様`,
      '',
      `${activity.name}に1回使える無料チケットを発行しました。`,
      '',
      `チケットコード: ${coupon.code}`,
      `有効期限: ${jstDateLabel(coupon.expires_at)}`,
      '',
      '予約カレンダーで参加したい開催日を選び、チケットコードを入力してお申し込みください。',
      `予約カレンダー: ${SITE_URL}/booking/reserve/meetup`,
      `発行済みのコードは「マイチケット」でいつでも確認できます: ${SITE_URL}/booking/tickets`,
    ])
  ).catch(console.error)

  return NextResponse.json(
    { code: coupon.code, expiresAt: coupon.expires_at, used: false, alreadyClaimed: false },
    { status: 201 }
  )
}
