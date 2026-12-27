'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'

// 機体販売ショップの書類（管理者用）: 領収書（お客様あて）と発注書（仕入先あて）。
// 注文の内容から下書きを作り、画面上で直してから印刷（PDFに保存）する。直した内容は保存しない。

interface Issuer {
  name?: string
  zip?: string
  address?: string
  tel?: string
  email?: string
  person?: string
  note?: string
  invoiceNo?: string // 適格請求書発行事業者の登録番号（領収書にだけ載せる）
}
interface DocOrder {
  id: string
  status: 'pending' | 'paid' | 'shipped' | 'cancelled'
  items: { name: string; unitPriceJpy: number | null; quantity: number }[]
  totalJpy: number
  shippingJpy: number
  delivery: 'ship' | 'pickup'
  orderedAt: string
  paidAt: string | null
  shipName: string
  shipZip: string | null
  shipAddress: string | null
  shipPhone: string
  userName: string
  companyName: string | null
}
interface Row {
  name: string
  quantity: number
  unit: number
}

const jst = (iso?: string | null) => new Date((iso ? new Date(iso).getTime() : Date.now()) + 9 * 3600 * 1000)
const ymd = (d: Date) => `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`
const code = (d: Date) => `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`
const num = (n: number) => n.toLocaleString('ja-JP')
const RATE_KEY = 'ftDronePoRate'
const SUPPLIER_KEY = 'ftDronePoSupplier'

// 画面上で直せる文字（印刷すると普通の文字に見える）
function Edit({ value, className = '' }: { value: string; className?: string }) {
  return (
    <span
      contentEditable
      suppressContentEditableWarning
      className={`outline-none rounded-sm print:bg-transparent bg-amber-50 focus:bg-amber-100 whitespace-pre-wrap ${className}`}
    >
      {value}
    </span>
  )
}

export default function DroneDocPage() {
  const { id, type } = useParams<{ id: string; type: string }>()
  const isPo = type === 'po'
  const [order, setOrder] = useState<DocOrder | null>(null)
  const [issuer, setIssuer] = useState<Issuer>({})
  const [seal, setSeal] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [rate, setRate] = useState(90)
  const [supplier, setSupplier] = useState('')

  useEffect(() => {
    let active = true
    const run = async () => {
      const token = sessionStorage.getItem('adminPassword')
      if (!token) {
        if (active) setError('管理画面でログインしてから開いてください')
        return
      }
      const res = await fetch(`/api/admin/ft/drones?doc=${id}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      if (!active) return
      if (!res.ok) {
        setError(res.status === 401 ? '管理画面でログインしてから開いてください' : '注文が見つかりません')
        return
      }
      const d = (await res.json()) as { issuer: Issuer | null; seal: string | null; order: DocOrder }
      const savedRate = Number(localStorage.getItem(RATE_KEY))
      const r = savedRate > 0 && savedRate <= 100 ? savedRate : 90
      setRate(r)
      setSupplier(localStorage.getItem(SUPPLIER_KEY) ?? '')
      setIssuer(d.issuer ?? {})
      setSeal(d.seal)
      setOrder(d.order)
      const base: Row[] = d.order.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        unit: isPo ? Math.floor(((i.unitPriceJpy ?? 0) * r) / 100) : (i.unitPriceJpy ?? 0),
      }))
      if (!isPo && d.order.shippingJpy > 0) base.push({ name: '送料', quantity: 1, unit: d.order.shippingJpy })
      setRows(base)
    }
    void run()
    return () => {
      active = false
    }
  }, [id, isPo])

  if (error) {
    return (
      <main className="max-w-xl mx-auto p-6 text-sm text-gray-700">
        <p>{error}</p>
        <Link href="/booking/dashboard/drones" className="inline-block mt-3 text-sky-700 underline">
          機体販売の管理へ
        </Link>
      </main>
    )
  }
  if (!order) return <main className="p-6 text-sm text-gray-500">読み込み中...</main>

  const applyRate = (r: number) => {
    setRate(r)
    if (r > 0 && r <= 100) {
      localStorage.setItem(RATE_KEY, String(r))
      setRows(order.items.map((i) => ({ name: i.name, quantity: i.quantity, unit: Math.floor(((i.unitPriceJpy ?? 0) * r) / 100) })))
    }
  }
  const setRow = (n: number, patch: Partial<Row>) => setRows((list) => list.map((row, i) => (i === n ? { ...row, ...patch } : row)))

  const total = rows.reduce((s, r) => s + r.unit * r.quantity, 0)
  const tax = Math.floor((total * 10) / 110)
  const today = jst()
  const title = isPo ? '発　注　書' : '領　収　書'
  const customer = order.companyName ? `${order.companyName} 御中\n${order.userName} 様` : `${order.shipName || order.userName} 様`
  const shipTo =
    order.delivery === 'pickup'
      ? `${issuer.name ?? ''}（${issuer.zip ?? ''} ${issuer.address ?? ''}）`
      : `${order.shipName} 様　〒${order.shipZip ?? ''} ${order.shipAddress ?? ''}　TEL ${order.shipPhone}`
  const blank = Math.max(0, 8 - rows.length)

  return (
    <main className="bg-gray-100 min-h-screen py-4 print:bg-white print:py-0">
      <style>{`@media print { @page { size: A4; margin: 14mm } body * { visibility: hidden } #doc, #doc * { visibility: visible } footer, .no-print { display: none !important } html, body, body > div, main { min-height: 0 !important; height: auto !important; background: #fff !important } #doc { width: 100% !important; min-height: 0 !important; box-shadow: none !important; margin: 0 !important; padding: 0 !important } }`}</style>

      <div className="max-w-[210mm] mx-auto px-3 mb-3 text-sm no-print">
        <Link href="/booking/dashboard/drones" className="text-sky-700 hover:underline">
          ← 機体販売の管理へ
        </Link>
        <div className="bg-white rounded-xl shadow-sm p-3 mt-2 space-y-2">
          <p className="text-gray-700">
            色のついた部分は、その場で書き直せます（保存はされません）。直したら「印刷 / PDFに保存」を押し、送信先で「PDFに保存」を選んでください。
          </p>
          {!isPo && order.status === 'pending' && <p className="text-red-600">この注文は、まだ入金確認済みになっていません。</p>}
          {isPo && (
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1">
                仕入先
                <input
                  value={supplier}
                  onChange={(e) => {
                    setSupplier(e.target.value)
                    localStorage.setItem(SUPPLIER_KEY, e.target.value)
                  }}
                  placeholder="株式会社○○"
                  className="border border-gray-300 rounded px-2 py-1 w-52"
                />
              </label>
              <label className="flex items-center gap-1">
                掛率
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={rate}
                  onChange={(e) => applyRate(Number(e.target.value))}
                  className="border border-gray-300 rounded px-2 py-1 w-16 text-right"
                />
                %（定価に掛けて単価を出します。単価は表の中でも直せます）
              </label>
            </div>
          )}
          <button type="button" onClick={() => window.print()} className="bg-sky-600 text-white font-semibold px-4 py-2 rounded-lg hover:bg-sky-700">
            印刷 / PDFに保存
          </button>
        </div>
      </div>

      <div className="overflow-x-auto print:overflow-visible">
        <div id="doc" className="bg-white shadow-sm mx-auto w-[210mm] min-h-[280mm] p-[14mm] text-[13px] leading-relaxed text-black">
          <h1 className="text-center text-2xl font-bold tracking-widest mb-6">{title}</h1>

          <div className="flex justify-between items-start gap-4">
            <div className="text-lg font-semibold border-b border-black pb-1 min-w-[55%]">
              <Edit key={isPo ? supplier : 'c'} value={isPo ? `${supplier || '（仕入先名）'} 御中` : customer} />
            </div>
            <div className="text-right whitespace-nowrap">
              <p>
                {isPo ? '発注日' : '発行日'}：<Edit value={ymd(today)} />
              </p>
              <p>
                {isPo ? '発注書番号' : '領収書番号'}：<Edit value={`${isPo ? 'P' : 'R'}${code(today)}A`} />
              </p>
            </div>
          </div>

          <div className="flex justify-between items-start gap-4 mt-6">
            <div className="flex-1 space-y-1">
              <p>{isPo ? '下記の通り発注いたします。' : '下記の通り領収いたしました。'}</p>
              {isPo ? (
                <>
                  <p>
                    件名：<Edit value="DJI製品のご発注" />
                  </p>
                  <p>
                    納品先：<Edit value={shipTo} />
                  </p>
                  <p>
                    希望納期：<Edit value="最短でお願いいたします" />
                  </p>
                </>
              ) : (
                <>
                  <p>
                    但し：<Edit value="ドローン機体・関連商品の代金として" />
                  </p>
                  <p>
                    入金日：<Edit value={ymd(jst(order.paidAt))} />
                  </p>
                  <p>
                    お支払方法：<Edit value="銀行振込" />
                  </p>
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
              {!isPo && issuer.invoiceNo && <p>登録番号：{issuer.invoiceNo}</p>}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {seal && <img src={seal} alt="社印" className="absolute right-0 top-0 w-[70px] h-[70px] opacity-90" />}
            </div>
          </div>

          <div className="flex items-end gap-4 border-b-2 border-black mt-6 pb-1 w-[60%]">
            <span className="font-semibold">{isPo ? '発注金額' : '領収金額'}</span>
            <span className="text-2xl font-bold">¥{num(total)}</span>
            <span className="text-xs">（税込）</span>
          </div>

          <table className="w-full border-collapse mt-6">
            <thead>
              <tr className="bg-gray-100 print:bg-gray-100">
                <th className="border border-black px-2 py-1 text-left">摘要</th>
                <th className="border border-black px-2 py-1 w-16">数量</th>
                <th className="border border-black px-2 py-1 w-28">単価</th>
                <th className="border border-black px-2 py-1 w-32">税込金額</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  <td className="border border-black px-2 py-1">
                    <Edit value={r.name} />
                  </td>
                  <td className="border border-black px-2 py-1 text-right">{r.quantity}</td>
                  <td className="border border-black px-1 py-1 text-right">
                    <input
                      inputMode="numeric"
                      value={num(r.unit)}
                      onChange={(e) => setRow(n, { unit: Math.min(100_000_000, Number(e.target.value.replace(/[^0-9]/g, '')) || 0) })}
                      className="w-full text-right bg-amber-50 print:bg-transparent outline-none"
                    />
                  </td>
                  <td className="border border-black px-2 py-1 text-right">{num(r.unit * r.quantity)}</td>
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
            <p className="border border-black min-h-[22mm] p-2">
              <Edit value={isPo ? `お客様のご注文日：${ymd(jst(order.orderedAt))}` : (issuer.note ?? '')} className="block min-h-[16mm]" />
            </p>
          </div>
        </div>
      </div>
    </main>
  )
}
