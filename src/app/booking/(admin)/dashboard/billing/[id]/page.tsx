'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { BILLING_PRESETS, rowsTotal, type BillingRow } from '@/lib/charter'

// 請求書・領収書の編集と印刷（管理者用）。
// 行（追加・控除）と数量を直して保存し、請求書または領収書として印刷（PDFに保存）する

interface Meta {
  toName: string
  subject: string
  invoiceNo: string
  invoiceDate: string
  due: string
  receiptNo: string
  receiptDate: string
  tadashi: string
  note: string
}
interface Issuer {
  name?: string
  zip?: string
  address?: string
  tel?: string
  email?: string
  person?: string
  invoiceNo?: string // 適格請求書発行事業者の登録番号（領収書にだけ載せる）
}
interface Bank {
  bank: string
  branch: string
  type: string
  number: string
  holder: string
}

const num = (n: number) => n.toLocaleString('ja-JP')
const FIELD = 'bg-amber-50 print:bg-transparent print:placeholder:text-transparent outline-none rounded-sm px-1'

export default function BillingDocPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const [meta, setMeta] = useState<Meta | null>(null)
  const [rows, setRows] = useState<BillingRow[]>([])
  const [issuer, setIssuer] = useState<Issuer>({})
  const [seal, setSeal] = useState<string | null>(null)
  const [bank, setBank] = useState<Bank | null>(null)
  const [kind, setKind] = useState<'invoice' | 'receipt'>('invoice')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    const run = async () => {
      const token = sessionStorage.getItem('adminPassword')
      if (!token) {
        if (active) setError('管理画面でログインしてから開いてください')
        return
      }
      const res = await fetch(`/api/admin/ft/billing?id=${id}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      if (!active) return
      if (!res.ok) {
        setError(res.status === 401 ? '管理画面でログインしてから開いてください' : '見つかりません')
        return
      }
      const d = (await res.json()) as { doc: { meta: Meta; rows: BillingRow[] }; issuer: Issuer | null; seal: string | null; bank: Bank }
      setMeta(d.doc.meta)
      setRows(d.doc.rows)
      setIssuer(d.issuer ?? {})
      setSeal(d.seal)
      setBank(d.bank)
    }
    void run()
    return () => {
      active = false
    }
  }, [id])

  if (error) {
    return (
      <main className="max-w-xl mx-auto p-6 text-sm text-gray-700">
        <p>{error}</p>
        <Link href="/booking/dashboard/billing" className="inline-block mt-3 text-sky-700 underline">
          請求書・領収書の一覧へ
        </Link>
      </main>
    )
  }
  if (!meta) return <main className="p-6 text-sm text-gray-500">読み込み中...</main>

  const set = (patch: Partial<Meta>) => {
    setMeta({ ...meta, ...patch })
    setSaved(false)
  }
  const setRow = (n: number, patch: Partial<BillingRow>) => {
    setRows((list) => list.map((r, i) => (i === n ? { ...r, ...patch } : r)))
    setSaved(false)
  }
  const addRow = (r: BillingRow) => {
    setRows((list) => (list.length >= 40 ? list : [...list, { ...r }]))
    setSaved(false)
  }
  const stepRow = (n: number, delta: number) => {
    setRows((list) => list.map((r, i) => (i === n ? { ...r, quantity: Math.max(0, Math.min(10_000, r.quantity + delta)) } : r)))
    setSaved(false)
  }
  const removeRow = (n: number) => {
    setRows((list) => list.filter((_, i) => i !== n))
    setSaved(false)
  }

  const call = async (body: Record<string, unknown>) => {
    const token = sessionStorage.getItem('adminPassword') ?? ''
    setBusy(true)
    try {
      const res = await fetch('/api/admin/ft/billing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string }
        window.alert(j.error ?? '保存できませんでした')
        return false
      }
      return true
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    if (await call({ action: 'save', id, meta, rows })) setSaved(true)
  }

  const isInvoice = kind === 'invoice'
  const total = rowsTotal(rows)
  const tax = Math.floor((total * 10) / 110)
  const blank = Math.max(0, 8 - rows.length)
  const text = (key: keyof Meta, width: string) => (
    <input value={meta[key]} onChange={(e) => set({ [key]: e.target.value })} className={`${FIELD} ${width}`} />
  )

  return (
    <main className="bg-gray-100 min-h-screen py-4">
      <style>{`@media print { @page { size: A4; margin: 14mm } body * { visibility: hidden } #doc, #doc * { visibility: visible } footer, .no-print { display: none !important } html, body, body > div, main { min-height: 0 !important; height: auto !important; background: #fff !important } #doc { width: 100% !important; min-height: 0 !important; box-shadow: none !important; margin: 0 !important; padding: 0 !important } textarea { resize: none } }`}</style>

      <div className="max-w-[210mm] mx-auto px-3 mb-3 text-sm no-print">
        <Link href="/booking/dashboard/billing" className="text-sky-700 hover:underline">
          ← 請求書・領収書の一覧へ
        </Link>
        <div className="bg-white rounded-xl shadow-sm p-3 mt-2 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['invoice', 'receipt'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`px-4 py-1.5 rounded-full font-semibold border ${kind === k ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-gray-700 border-gray-300'}`}
              >
                {k === 'invoice' ? '請求書' : '領収書'}
              </button>
            ))}
            <span className="text-xs text-gray-500">同じ内容を、請求書としても領収書としても出せます</span>
          </div>
          <div>
            <p className="text-gray-700 mb-1">行を足す（追加の費用・控除）:</p>
            <div className="flex flex-wrap gap-2">
              {BILLING_PRESETS.map((p) => (
                <button key={p.name} type="button" onClick={() => addRow(p)} className="border border-gray-300 rounded-lg px-2 py-1 hover:bg-gray-50">
                  ＋ {p.name}（{p.unitJpy < 0 ? '−' : ''}
                  {num(Math.abs(p.unitJpy))}円）
                </button>
              ))}
              <button type="button" onClick={() => addRow({ name: '', quantity: 1, unitJpy: 0 })} className="border border-gray-300 rounded-lg px-2 py-1 hover:bg-gray-50">
                ＋ 自由に書く行
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              色のついた部分は書き直せます。数量は − ＋ で増減でき、単価をマイナスにすると控除になります。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={busy || saved} onClick={() => void save()} className="bg-sky-600 text-white font-semibold px-4 py-2 rounded-lg hover:bg-sky-700 disabled:opacity-50">
              {saved ? '保存済み' : '保存する'}
            </button>
            <button type="button" onClick={() => window.print()} className="border border-sky-600 text-sky-700 font-semibold px-4 py-2 rounded-lg hover:bg-sky-50">
              印刷 / PDFに保存
            </button>
            {!saved && <span className="text-xs text-red-600">まだ保存していない変更があります</span>}
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (window.confirm('この請求書・領収書を削除します。元に戻せません。') && (await call({ action: 'delete', id }))) {
                  router.push('/booking/dashboard/billing')
                }
              }}
              className="ml-auto text-xs text-red-600 underline disabled:opacity-50"
            >
              削除する
            </button>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto print:overflow-visible">
        <div id="doc" className="bg-white shadow-sm mx-auto w-[210mm] min-h-[280mm] p-[14mm] text-[13px] leading-relaxed text-black">
          <h1 className="text-center text-2xl font-bold tracking-widest mb-6">{isInvoice ? '請　求　書' : '領　収　書'}</h1>

          <div className="flex justify-between items-start gap-4">
            <div className="text-lg font-semibold border-b border-black pb-1 w-[55%]">
              <textarea
                value={meta.toName}
                onChange={(e) => set({ toName: e.target.value })}
                rows={Math.max(1, meta.toName.split('\n').length)}
                placeholder="株式会社○○ 御中"
                className={`${FIELD} w-full resize-none block`}
              />
            </div>
            <div className="text-right whitespace-nowrap">
              <p>
                {isInvoice ? '請求日' : '発行日'}：{text(isInvoice ? 'invoiceDate' : 'receiptDate', 'w-28 text-right')}
              </p>
              <p>
                {isInvoice ? '請求書番号' : '領収書番号'}：{text(isInvoice ? 'invoiceNo' : 'receiptNo', 'w-28 text-right')}
              </p>
            </div>
          </div>

          <div className="flex justify-between items-start gap-4 mt-6">
            <div className="flex-1 space-y-1">
              <p>{isInvoice ? '下記の通りご請求申し上げます。' : '下記の通り領収いたしました。'}</p>
              {isInvoice ? (
                <>
                  <p>件名：{text('subject', 'w-[75%]')}</p>
                  <p>支払期限：{text('due', 'w-32')}</p>
                  {bank && (
                    <p>
                      振込先：{bank.bank} {bank.branch} {bank.type} {bank.number}
                      <br />
                      <span className="pl-[4em]">{bank.holder}</span>
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p>但し：{text('tadashi', 'w-[75%]')}</p>
                  <p>件名：{text('subject', 'w-[75%]')}</p>
                </>
              )}
            </div>
            <div className="relative pr-16 whitespace-nowrap">
              <p className="font-semibold">{issuer.name}</p>
              <p>{issuer.zip}</p>
              <p>{issuer.address}</p>
              <p>{issuer.tel}</p>
              <p>{issuer.email}</p>
              <p>{issuer.person}</p>
              {!isInvoice && issuer.invoiceNo && <p>登録番号：{issuer.invoiceNo}</p>}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {seal && <img src={seal} alt="社印" className="absolute right-0 top-0 w-[70px] h-[70px] opacity-90" />}
            </div>
          </div>

          <div className="flex items-end gap-4 border-b-2 border-black mt-6 pb-1 w-[60%]">
            <span className="font-semibold">{isInvoice ? '請求金額' : '領収金額'}</span>
            <span className="text-2xl font-bold">¥{num(total)}</span>
            <span className="text-xs">（税込）</span>
          </div>

          <table className="w-full border-collapse mt-6">
            <thead>
              <tr className="bg-gray-100">
                <th className="border border-black px-2 py-1 text-left">摘要</th>
                <th className="border border-black px-2 py-1 w-28">数量</th>
                <th className="border border-black px-2 py-1 w-28">単価</th>
                <th className="border border-black px-2 py-1 w-28">税込金額</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  <td className="border border-black px-1 py-1">
                    <span className="flex items-center gap-1">
                      <button type="button" aria-label="この行を消す" onClick={() => removeRow(n)} className="no-print text-red-500 px-1">
                        ×
                      </button>
                      <input value={r.name} onChange={(e) => setRow(n, { name: e.target.value })} placeholder="摘要" className={`${FIELD} w-full`} />
                    </span>
                  </td>
                  <td className="border border-black px-1 py-1">
                    <span className="flex items-center justify-end gap-1">
                      <button type="button" aria-label="1つ減らす" onClick={() => stepRow(n, -1)} className="no-print w-6 h-6 border border-gray-300 rounded">
                        −
                      </button>
                      <input
                        inputMode="numeric"
                        aria-label="数量"
                        value={r.quantity}
                        onChange={(e) => setRow(n, { quantity: Math.min(10_000, Number(e.target.value.replace(/[^0-9]/g, '')) || 0) })}
                        className={`${FIELD} w-10 text-right`}
                      />
                      <button type="button" aria-label="1つ増やす" onClick={() => stepRow(n, 1)} className="no-print w-6 h-6 border border-gray-300 rounded">
                        ＋
                      </button>
                    </span>
                  </td>
                  <td className="border border-black px-1 py-1">
                    <input
                      aria-label="単価"
                      value={r.unitJpy < 0 ? `-${num(-r.unitJpy)}` : num(r.unitJpy)}
                      onChange={(e) => {
                        const v = e.target.value
                        const n2 = Math.min(100_000_000, Number(v.replace(/[^0-9]/g, '')) || 0)
                        setRow(n, { unitJpy: /^\s*[-−ー]/.test(v) ? -n2 : n2 })
                      }}
                      className={`${FIELD} w-full text-right`}
                    />
                  </td>
                  <td className="border border-black px-2 py-1 text-right">{num(r.quantity * r.unitJpy)}</td>
                </tr>
              ))}
              {Array.from({ length: blank }).map((_, n) => (
                <tr key={`b${n}`}>
                  <td className="border border-black px-2 py-1">&nbsp;</td>
                  <td className="border border-black" />
                  <td className="border border-black" />
                  <td className="border border-black" />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="px-2 py-1" colSpan={2} />
                <td className="border border-black px-2 py-1 text-xs whitespace-nowrap">うち消費税(10%)</td>
                <td className="border border-black px-2 py-1 text-right">{num(tax)}</td>
              </tr>
              <tr>
                <td className="px-2 py-1" colSpan={2} />
                <td className="border border-black px-2 py-1 font-semibold">合計金額</td>
                <td className="border border-black px-2 py-1 text-right font-semibold">{num(total)}</td>
              </tr>
            </tfoot>
          </table>

          <div className="mt-6">
            <p className="font-semibold">備考</p>
            <textarea
              value={meta.note}
              onChange={(e) => set({ note: e.target.value })}
              rows={Math.max(3, meta.note.split('\n').length)}
              className={`${FIELD} border border-black w-full p-2 resize-none block`}
            />
          </div>
        </div>
      </div>
    </main>
  )
}
