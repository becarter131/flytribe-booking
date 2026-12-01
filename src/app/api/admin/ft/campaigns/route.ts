import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/admin-auth'

// 無料チケットのキャンペーンの管理（管理者用）

const todayJst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)

// キャンペーンの一覧（新しい順）と、受け取った人
export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  const [{ data: campaigns, error }, { data: claims }] = await Promise.all([
    supabaseAdmin.from('ft_campaigns').select('*').order('created_at', { ascending: false }),
    supabaseAdmin
      .from('ft_campaign_claims')
      .select(
        'campaign_id, created_at, user:ft_users(name, email, phone), coupon:ft_coupons(code, remaining_uses)'
      )
      .order('created_at', { ascending: false }),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const today = todayJst()
  return NextResponse.json(
    (campaigns ?? []).map((c) => {
      const mine = (claims ?? []).filter((cl) => cl.campaign_id === c.id)
      return {
        id: c.id,
        slug: c.slug,
        name: c.name,
        deadline: c.deadline,
        isActive: c.is_active,
        open: c.is_active && today <= c.deadline,
        createdAt: c.created_at,
        claimCount: mine.length,
        usedCount: mine.filter((cl) => {
          const coupon = Array.isArray(cl.coupon) ? cl.coupon[0] : cl.coupon
          return coupon ? coupon.remaining_uses <= 0 : false
        }).length,
        claims: mine.map((cl) => {
          const user = (Array.isArray(cl.user) ? cl.user[0] : cl.user) as {
            name: string
            email: string
            phone: string | null
          } | null
          const coupon = (Array.isArray(cl.coupon) ? cl.coupon[0] : cl.coupon) as {
            code: string
            remaining_uses: number
          } | null
          return {
            userName: user?.name ?? '不明',
            email: user?.email ?? null,
            phone: user?.phone ?? null,
            code: coupon?.code ?? null,
            used: coupon ? coupon.remaining_uses <= 0 : false,
            claimedAt: cl.created_at,
          }
        }),
      }
    })
  )
}

const saveSchema = z.object({
  id: z.uuid().optional(), // 指定すると変更
  name: z.string().trim().min(1).max(60),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{3,40}$/, 'リンクの末尾は、半角の英小文字・数字・ハイフンで3〜40文字にしてください'),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isActive: z.boolean().optional().default(true),
})

// キャンペーンの登録・変更
export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  const parsed = saveSchema.safeParse(await req.json())
  if (!parsed.success) {
    const custom = parsed.error.issues.find((i) => i.path[0] === 'slug')?.message
    return NextResponse.json({ error: custom ?? '入力内容を確認してください' }, { status: 400 })
  }
  const v = parsed.data
  const row = { name: v.name, slug: v.slug, deadline: v.deadline, is_active: v.isActive }

  if (v.id) {
    // 配った後にリンクが変わると開けなくなるため、受け取りがあったらリンクの末尾は変えられない
    const { data: current } = await supabaseAdmin
      .from('ft_campaigns')
      .select('slug')
      .eq('id', v.id)
      .maybeSingle()
    if (!current) return NextResponse.json({ error: 'キャンペーンが見つかりません' }, { status: 404 })
    if (current.slug !== v.slug) {
      const { count } = await supabaseAdmin
        .from('ft_campaign_claims')
        .select('id', { count: 'exact', head: true })
        .eq('campaign_id', v.id)
      if ((count ?? 0) > 0) {
        return NextResponse.json(
          { error: 'すでに受け取った人がいるため、リンクの末尾は変更できません' },
          { status: 400 }
        )
      }
    }
  } else if (v.deadline < todayJst()) {
    return NextResponse.json({ error: '受け取り期限は今日以降にしてください' }, { status: 400 })
  }

  const { error } = v.id
    ? await supabaseAdmin.from('ft_campaigns').update(row).eq('id', v.id)
    : await supabaseAdmin.from('ft_campaigns').insert(row)
  if (error) {
    return NextResponse.json(
      { error: error.code === '23505' ? 'このリンクの末尾はすでに使われています' : error.message },
      { status: 400 }
    )
  }
  return NextResponse.json({ ok: true }, { status: v.id ? 200 : 201 })
}
