import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/admin-auth'
import { BANK_ACCOUNT } from '@/lib/bank'
import { optionLines, optionRows, rowsTotal, type BillingRow, type CharterOptions } from '@/lib/charter'

// 請求書・領収書（管理者用）: 貸切の予約から、または予約なしで作り、行（追加・控除）を直して保存する。
// 1件の保存データを、請求書としても領収書としても表示する

interface UserRef {
  name: string
  company_name: string | null
}
const userOf = (u: unknown): UserRef | null => (Array.isArray(u) ? u[0] : u) as UserRef | null

const jstNow = () => new Date(Date.now() + 9 * 3600 * 1000)
const ymd = (d: Date) => `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`
const code = (d: Date) =>
  `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  const id = req.nextUrl.searchParams.get('id')
  if (id) {
    if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: '見つかりません' }, { status: 404 })
    const [{ data: doc }, { data: shop }] = await Promise.all([
      supabaseAdmin.from('ft_billing_docs').select('id, request_id, meta, rows, total_jpy, paid_at').eq('id', id).maybeSingle(),
      supabaseAdmin.from('ft_drone_shop').select('doc_issuer, doc_seal').eq('id', 1).maybeSingle(),
    ])
    if (!doc) return NextResponse.json({ error: '見つかりません' }, { status: 404 })
    return NextResponse.json({
      doc: { id: doc.id, requestId: doc.request_id, meta: doc.meta, rows: doc.rows, totalJpy: doc.total_jpy, paidAt: doc.paid_at },
      issuer: shop?.doc_issuer ?? null,
      seal: shop?.doc_seal ?? null,
      bank: BANK_ACCOUNT,
    })
  }

  const since = new Date(Date.now() - 180 * 24 * 3600 * 1000).toISOString().slice(0, 10)
  const [{ data: docs, error }, { data: charter }] = await Promise.all([
    supabaseAdmin.from('ft_billing_docs').select('id, request_id, meta, total_jpy, paid_at, updated_at').order('created_at', { ascending: false }).limit(300),
    supabaseAdmin.from('ft_activities').select('id').eq('slug', 'charter').maybeSingle(),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const { data: requests } = charter
    ? await supabaseAdmin
        .from('ft_requests')
        .select('id, date, options, user:ft_users(name, company_name)')
        .eq('activity_id', charter.id)
        .eq('status', 'active')
        .gte('date', since)
        .order('date', { ascending: false })
        .limit(200)
    : { data: [] }
  const docByRequest = new Map((docs ?? []).filter((d) => d.request_id).map((d) => [d.request_id as string, d.id as string]))

  return NextResponse.json({
    docs: (docs ?? []).map((d) => {
      const m = (d.meta ?? {}) as Record<string, string>
      return { id: d.id, toName: m.toName ?? '', subject: m.subject ?? '', totalJpy: d.total_jpy, paidAt: d.paid_at, updatedAt: d.updated_at }
    }),
    requests: (requests ?? []).map((r) => {
      const u = userOf(r.user)
      return {
        id: r.id,
        date: r.date,
        userName: u?.name ?? '不明',
        companyName: u?.company_name ?? null,
        optionLines: optionLines(r.options as CharterOptions | null),
        docId: docByRequest.get(r.id) ?? null,
      }
    }),
  })
}

const text = z.string().max(400)
const metaSchema = z.object({
  toName: text,
  subject: text,
  invoiceNo: text,
  invoiceDate: text,
  due: text,
  receiptNo: text,
  receiptDate: text,
  tadashi: text,
  note: z.string().max(1000),
})
const rowSchema = z.object({
  name: z.string().max(120),
  quantity: z.number().int().min(0).max(10_000),
  unitJpy: z.number().int().min(-100_000_000).max(100_000_000), // マイナスは控除
})
const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), requestId: z.uuid().optional() }),
  z.object({ action: z.literal('save'), id: z.uuid(), meta: metaSchema, rows: z.array(rowSchema).max(40) }),
  z.object({ action: z.literal('paid'), id: z.uuid(), paid: z.boolean() }),
  z.object({ action: z.literal('delete'), id: z.uuid() }),
])

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied
  const parsed = actionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください' }, { status: 400 })
  const a = parsed.data

  if (a.action === 'create') {
    const now = jstNow()
    const nextMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 0))
    const { data: shop } = await supabaseAdmin.from('ft_drone_shop').select('doc_issuer').eq('id', 1).maybeSingle()
    const meta: z.infer<typeof metaSchema> = {
      toName: '',
      subject: '飛行場 貸切利用料',
      invoiceNo: `B${code(now)}A`,
      invoiceDate: ymd(now),
      due: ymd(nextMonthEnd),
      receiptNo: `R${code(now)}A`,
      receiptDate: ymd(now),
      tadashi: '飛行場の貸切利用料として',
      note: ((shop?.doc_issuer ?? {}) as { note?: string }).note ?? '',
    }
    let rows: BillingRow[] = []
    if (a.requestId) {
      const { data: existing } = await supabaseAdmin.from('ft_billing_docs').select('id').eq('request_id', a.requestId).maybeSingle()
      if (existing) return NextResponse.json({ id: existing.id })
      const { data: r } = await supabaseAdmin
        .from('ft_requests')
        .select('id, date, options, user:ft_users(name, company_name)')
        .eq('id', a.requestId)
        .maybeSingle()
      if (!r) return NextResponse.json({ error: '予約が見つかりません' }, { status: 404 })
      const u = userOf(r.user)
      const [, m, d] = String(r.date).split('-').map(Number)
      const options = r.options as CharterOptions | null
      meta.toName = u?.company_name ? `${u.company_name} 御中\n${u.name} 様` : `${u?.name ?? ''} 様`
      meta.subject = `${m}月${d}日 飛行場 貸切利用料`
      if (options?.other) meta.note = `${meta.note}\nご相談（別途お見積り）: ${options.other}`.trim()
      // 基本料金は貸切利用券で支払い済みなので0円の行にする。卸価格で請求する相手は、単価を直す
      rows = [{ name: `貸切利用（${m}月${d}日）※貸切利用券でお支払い済み`, quantity: 1, unitJpy: 0 }, ...optionRows(options)]
    }
    const { data: created, error } = await supabaseAdmin
      .from('ft_billing_docs')
      .insert({ request_id: a.requestId ?? null, meta, rows, total_jpy: rowsTotal(rows) })
      .select('id')
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ id: created.id }, { status: 201 })
  }

  if (a.action === 'save') {
    const { data, error } = await supabaseAdmin
      .from('ft_billing_docs')
      .update({ meta: a.meta, rows: a.rows, total_jpy: rowsTotal(a.rows), updated_at: new Date().toISOString() })
      .eq('id', a.id)
      .select('id')
      .maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!data) return NextResponse.json({ error: '見つかりません' }, { status: 404 })
    return NextResponse.json({ ok: true, totalJpy: rowsTotal(a.rows) })
  }

  if (a.action === 'paid') {
    const { error } = await supabaseAdmin.from('ft_billing_docs').update({ paid_at: a.paid ? new Date().toISOString() : null }).eq('id', a.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  const { error } = await supabaseAdmin.from('ft_billing_docs').delete().eq('id', a.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
