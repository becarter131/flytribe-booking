'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { CATEGORY_LABEL, CATEGORY_ORDER, SERIES_ORDER, type DroneCategory } from '@/lib/drones'

// 機体販売ショップの管理（管理者用）。
// 認証はダッシュボードと同じ sessionStorage のセッショントークンを使う

interface Product {
  id: string
  djiId: number | null
  ean: string | null
  name: string
  series: string
  category: DroneCategory
  listPriceJpy: number
  priceJpy: number
  isActive: boolean
}
interface Order {
  id: string
  status: 'pending' | 'paid' | 'shipped' | 'cancelled'
  items: { name: string; unitPriceJpy: number | null; quantity: number }[]
  totalJpy: number
  shippingJpy: number
  points: number
  orderedAt: string
  deadline: string
  overdue: boolean
  paidAt: string | null
  shippedAt: string | null
  delivery: 'ship' | 'pickup'
  passCount: number
  shipName: string
  shipZip: string | null
  shipAddress: string | null
  shipPhone: string
  note: string | null
  userName: string
  companyName: string | null
  email: string | null
}
interface Member {
  id: string
  name: string
  email: string
  companyName: string | null
  allowed: boolean
}
interface Data {
  isOpen: boolean
  shippingFeeJpy: number
  freeShippingMinJpy: number
  inviteUrl: string | null
  users: Member[]
  products: Product[]
  orders: Order[]
}

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`
const day = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`
}
const STATUS: Record<Order['status'], [string, string]> = {
  pending: ['振込待ち', 'bg-amber-100 text-amber-800'],
  paid: ['入金確認済み・未発送', 'bg-sky-100 text-sky-800'],
  shipped: ['発送済み', 'bg-green-100 text-green-800'],
  cancelled: ['取り消し', 'bg-gray-100 text-gray-600'],
}

export default function DronesAdminPage() {
  const [token, setToken] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const [data, setData] = useState<Data | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')
  const [copied, setCopied] = useState(false)
  const [ship, setShip] = useState<{ fee: string; min: string } | null>(null)
  const [category, setCategory] = useState<DroneCategory>('drone')

  const fetchData = useCallback(async (t: string): Promise<Data | 'denied' | null> => {
    const res = await fetch('/api/admin/ft/drones', { headers: { Authorization: `Bearer ${t}` }, cache: 'no-store' })
    if (res.status === 401) return 'denied'
    return res.ok ? ((await res.json()) as Data) : null
  }, [])

  useEffect(() => {
    let active = true
    const run = async () => {
      const saved = sessionStorage.getItem('adminPassword')
      const d = saved ? await fetchData(saved) : null
      if (!active) return
      if (d === 'denied') {
        sessionStorage.removeItem('adminPassword')
        setToken(null)
      } else {
        setToken(saved)
        if (d) setData(d)
      }
      setChecked(true)
    }
    void run()
    return () => {
      active = false
    }
  }, [fetchData])

  const act = async (body: Record<string, unknown>, done: string) => {
    if (!token) return
    setBusy(true)
    setMessage(null)
    const res = await fetch('/api/admin/ft/drones', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => ({}))) as { error?: string; points?: number }
    setBusy(false)
    if (!res.ok) {
      setMessage({ ok: false, text: json.error ?? '保存できませんでした' })
    } else {
      setMessage({ ok: true, text: json.points !== undefined ? `${done}（${json.points.toLocaleString('ja-JP')}ポイントを付与）` : done })
    }
    const d = await fetchData(token)
    if (d && d !== 'denied') setData(d)
  }

  const savePrice = (p: Product) => {
    const n = Number((prices[p.id] ?? '').replace(/[,\s円]/g, ''))
    if (!Number.isInteger(n) || n < 1) {
      setMessage({ ok: false, text: '価格は1円以上の整数で入れてください' })
      return
    }
    void act({ action: 'product', productId: p.id, priceJpy: n }, `${p.name} の価格を ${yen(n)} にしました`).then(() =>
      setPrices((s) => {
        const next = { ...s }
        delete next[p.id]
        return next
      })
    )
  }

  if (!checked) return <main className="p-6 text-sm text-gray-500">読み込み中です…</main>
  if (!token) {
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
        <div className="bg-white rounded-2xl shadow-sm p-8 text-center text-sm">
          <p>管理画面にログインしてから開いてください。</p>
          <Link href="/booking/dashboard" className="inline-block mt-3 text-sky-700 underline">
            管理画面へ
          </Link>
        </div>
      </main>
    )
  }

  const orders = data?.orders ?? []
  const groups: [string, Order[]][] = [
    ['振込待ち', orders.filter((o) => o.status === 'pending').reverse()],
    ['入金確認済み・未発送', orders.filter((o) => o.status === 'paid').reverse()],
    ['発送済み・取り消し（直近90日）', orders.filter((o) => o.status === 'shipped' || o.status === 'cancelled')],
  ]
  const allProducts = data?.products ?? []
  const products = allProducts.filter((p) => p.category === category)

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="max-w-3xl mx-auto">
        <Link href="/booking/dashboard" className="text-sm text-sky-700 hover:underline">
          ← 管理画面へ
        </Link>
        <h1 className="text-2xl font-bold text-gray-800 mt-3 mb-4">🛒 機体販売</h1>

        {message && (
          <p className={`text-sm rounded-lg px-3 py-2 mb-4 ${message.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{message.text}</p>
        )}

        {data && (
          <section className="bg-white rounded-2xl shadow-sm p-5 mb-6">
            <h2 className="font-bold text-gray-800 mb-2">ショップの公開</h2>
            <p className="text-sm text-gray-700 mb-3">
              いまは <span className="font-bold">{data.isOpen ? '公開中' : '非公開（準備中）'}</span> です。
              {!data.isOpen && '非公開の間は、下の案内用リンクを開いた人にだけ商品が見えます。'}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (data.isOpen || window.confirm('機体販売ショップを公開します。すべての会員が注文できるようになります。よろしいですか？')) {
                  void act({ action: 'setOpen', isOpen: !data.isOpen }, data.isOpen ? '非公開にしました' : '公開しました')
                }
              }}
              className={`text-sm font-semibold px-4 py-2 rounded-lg disabled:opacity-50 ${
                data.isOpen ? 'border border-gray-300 text-gray-700 hover:bg-gray-50' : 'bg-sky-600 text-white hover:bg-sky-700'
              }`}
            >
              {data.isOpen ? '非公開にする' : '公開する'}
            </button>
            <p className="text-xs text-gray-500 mt-2">
              会員向けの画面: <Link href="/booking/drones" className="text-sky-700 underline">/booking/drones</Link>
            </p>
          </section>
        )}

        {data && (
          <section className="bg-white rounded-2xl shadow-sm p-5 mb-6">
            <h2 className="font-bold text-gray-800 mb-1">送料</h2>
            <p className="text-xs text-gray-500 mb-3">
              商品の合計が基準額より少ない注文に、一律の送料を足します。Care Refresh だけの注文は0円です。変更はこれからの注文に効き、すでに入った注文の金額は変わりません。
            </p>
            <div className="flex flex-wrap items-end gap-3 text-sm">
              <label className="text-gray-700">
                一律の送料（円）
                <input
                  inputMode="numeric"
                  value={ship?.fee ?? String(data.shippingFeeJpy)}
                  onChange={(e) => setShip({ fee: e.target.value, min: ship?.min ?? String(data.freeShippingMinJpy) })}
                  className="block w-28 border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900 bg-white mt-1"
                />
              </label>
              <label className="text-gray-700">
                送料無料になる合計（円）
                <input
                  inputMode="numeric"
                  value={ship?.min ?? String(data.freeShippingMinJpy)}
                  onChange={(e) => setShip({ fee: ship?.fee ?? String(data.shippingFeeJpy), min: e.target.value })}
                  className="block w-32 border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900 bg-white mt-1"
                />
              </label>
              <button
                type="button"
                disabled={busy || !ship || !/^\d+$/.test(ship.fee) || !/^\d+$/.test(ship.min)}
                onClick={() => {
                  if (!ship) return
                  void act({ action: 'shipping', feeJpy: Number(ship.fee), freeMinJpy: Number(ship.min) }, '送料の設定を保存しました').then(() => setShip(null))
                }}
                className="bg-sky-600 text-white font-semibold px-4 py-2 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                保存
              </button>
            </div>
          </section>
        )}

        {data && !data.isOpen && (
          <section className="bg-white rounded-2xl shadow-sm p-5 mb-6">
            <h2 className="font-bold text-gray-800 mb-1">案内用リンク</h2>
            <p className="text-xs text-gray-500 mb-2">
              このリンクをお客様に送ってください。開いた人は商品を見られ、会員登録（またはログイン）をすると注文できます。こちらでの許可の操作は要りません。
            </p>
            {data.inviteUrl && (
              <>
                <p className="text-sm text-gray-800 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 break-all mb-2">{data.inviteUrl}</p>
                <div className="flex flex-wrap gap-2 mb-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(data.inviteUrl!)
                        setCopied(true)
                        setTimeout(() => setCopied(false), 2000)
                      } catch {
                        // コピーできない環境では、上の文字を選んでコピーしてもらう
                      }
                    }}
                    className="bg-sky-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-sky-700"
                  >
                    {copied ? '✓ コピーしました' : 'リンクをコピー'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('リンクを作り直します。いまのリンクは使えなくなります（すでに開いてログインした会員は、そのまま使えます）。')) {
                        void act({ action: 'newInvite' }, 'リンクを作り直しました')
                      }
                    }}
                    className="border border-gray-300 text-gray-700 text-sm px-4 py-2 rounded-lg hover:bg-gray-50 disabled:opacity-50"
                  >
                    作り直す
                  </button>
                </div>
              </>
            )}
            <p className="text-xs text-gray-500 mb-4">
              リンクが転送されると、その先の人も見られます。広がりすぎたら「作り直す」で止めてください。
            </p>
            <h3 className="font-semibold text-gray-800 text-sm mb-1">見られる会員（{data.users.filter((u) => u.allowed).length}人）</h3>
            <p className="text-xs text-gray-500 mb-3">
              リンクを開いてログインした会員は、ここに自動で入ります。手で足したり外したりもできます。
            </p>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="名前・メールアドレスで探す"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white text-sm mb-2"
            />
            <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
              {data.users
                .filter((u) => {
                  const q = query.trim().toLowerCase()
                  return q ? `${u.name} ${u.companyName ?? ''} ${u.email}`.toLowerCase().includes(q) : true
                })
                .sort((a, b) => Number(b.allowed) - Number(a.allowed))
                .map((u) => (
                  <div key={u.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words text-gray-800">
                      {u.name}
                      {u.companyName && `（${u.companyName}）`}
                      <span className="block text-xs text-gray-500 break-all">{u.email}</span>
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void act({ action: 'buyer', userId: u.id, allowed: !u.allowed }, `${u.name} 様を${u.allowed ? '対象から外しました' : '見せる会員にしました'}`)}
                      className={`shrink-0 px-3 py-1 rounded-lg disabled:opacity-50 ${
                        u.allowed ? 'bg-green-100 text-green-800 border border-green-300' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      {u.allowed ? '✓ 見せている（外す）' : '見せる'}
                    </button>
                  </div>
                ))}
            </div>
          </section>
        )}

        {groups.map(([title, list]) => (
          <section key={title} className="bg-white rounded-2xl shadow-sm p-5 mb-6">
            <h2 className="font-bold text-gray-800 mb-3">
              {title}（{list.length}件）
            </h2>
            {list.length === 0 && <p className="text-sm text-gray-500">ありません</p>}
            <div className="space-y-3">
              {list.map((o) => (
                <div key={o.id} className="border border-gray-200 rounded-xl p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${STATUS[o.status][1]}`}>{STATUS[o.status][0]}</span>
                    {o.overdue && <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-700">期限切れ</span>}
                    <span className="text-xs text-gray-500">
                      注文 {day(o.orderedAt)}
                      {o.status === 'pending' && ` ／ 期限 ${day(o.deadline)}`}
                      {o.paidAt && ` ／ 入金確認 ${day(o.paidAt)}`}
                      {o.shippedAt && ` ／ 発送 ${day(o.shippedAt)}`}
                    </span>
                  </div>
                  <ul className="font-semibold text-gray-800 break-words">
                    {o.items.map((i, n) => (
                      <li key={n}>
                        {i.name} × {i.quantity}
                        {o.items.length > 1 && i.unitPriceJpy !== null && (
                          <span className="font-normal text-xs text-gray-500">（{yen(i.unitPriceJpy * i.quantity)}）</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="text-gray-800">
                    {yen(o.totalJpy)}
                    {o.shippingJpy > 0 && <span className="text-xs text-gray-500">（うち送料 {yen(o.shippingJpy)}）</span>}
                    {o.status !== 'pending' && o.status !== 'cancelled' && (
                      <span className="text-xs text-gray-500">（{o.points.toLocaleString('ja-JP')}ポイント付与）</span>
                    )}
                  </p>
                  <p className="text-gray-600 break-words">
                    注文者: {o.userName}
                    {o.companyName && `（${o.companyName}）`} {o.email}
                  </p>
                  <p className="text-gray-600 break-words">
                    {o.delivery === 'pickup'
                      ? `🏁 飛行場で受け取り: ${o.shipName} 様 ／ ${o.shipPhone}${o.passCount > 0 ? `（無料チケット ${o.passCount}枚${o.status === 'pending' ? 'を入金確認時に発行' : o.status === 'cancelled' ? 'は発行なし' : 'を発行済み'}）` : ''}`
                      : `お届け先: ${o.shipName} 様 〒${o.shipZip} ${o.shipAddress} ／ ${o.shipPhone}`}
                  </p>
                  {o.note && <p className="text-gray-600 break-words">連絡事項: {o.note}</p>}
                  {o.status !== 'cancelled' && (
                    <div className="flex flex-wrap gap-3 mt-2 text-sm">
                      {o.status === 'pending' ? (
                        <span className="text-xs text-gray-500">領収書は、入金確認済みにすると作れます</span>
                      ) : (
                        <Link href={`/booking/dashboard/drones/doc/${o.id}/receipt`} className="text-sky-700 underline">
                          🧾 領収書を作る
                        </Link>
                      )}
                      <Link href={`/booking/dashboard/drones/doc/${o.id}/po`} className="text-sky-700 underline">
                        📄 発注書を作る
                      </Link>
                    </div>
                  )}
                  {(o.status === 'pending' || o.status === 'paid') && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {o.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (window.confirm(`${o.userName} 様からの ${yen(o.totalJpy)} の入金を確認済みにします。ポイントが付与され、メールが送られます。`)) {
                                void act({ action: 'confirm', orderId: o.id }, '入金確認済みにしました')
                              }
                            }}
                            className="bg-sky-600 text-white font-semibold px-3 py-1.5 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                          >
                            入金確認済み
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (window.confirm('この注文を取り消します。注文者へメールが送られます。')) {
                                void act({ action: 'cancel', orderId: o.id }, '注文を取り消しました')
                              }
                            }}
                            className="border border-gray-300 text-gray-700 px-3 py-1.5 rounded-lg hover:bg-gray-50 disabled:opacity-50"
                          >
                            取り消す
                          </button>
                        </>
                      )}
                      {o.status === 'paid' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm('発送済みにします。注文者へメールが送られます。')) {
                              void act({ action: 'ship', orderId: o.id }, '発送済みにしました')
                            }
                          }}
                          className="bg-sky-600 text-white font-semibold px-3 py-1.5 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                        >
                          発送済みにする
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))}

        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="font-bold text-gray-800 mb-1">商品（全{allProducts.length}点）</h2>
          <p className="text-xs text-gray-500 mb-3">
            価格は税込です。「公式の定価」は取り込んだ日（機体は2026年12月21日、Care Refresh とアクセサリーは12月26日）の DJI 公式ストアの価格で、自動では更新されません。
          </p>
          <div className="flex flex-wrap gap-2 mb-3">
            {CATEGORY_ORDER.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`text-sm px-3 py-1.5 rounded-full border ${
                  category === c ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-gray-700 border-gray-300'
                }`}
              >
                {CATEGORY_LABEL[c]}（{allProducts.filter((p) => p.category === c).length}）
              </button>
            ))}
          </div>
          {SERIES_ORDER.filter((s) => products.some((p) => p.series === s)).map((s) => (
            <div key={s} className="mb-4">
              <h3 className="font-semibold text-gray-700 text-sm mb-1">{s}</h3>
              <div className="divide-y divide-gray-100">
                {products
                  .filter((p) => p.series === s)
                  .map((p) => (
                    <div key={p.id} className={`py-2 text-sm ${p.isActive ? '' : 'opacity-60'}`}>
                      <p className="text-gray-800 break-words">{p.name}</p>
                      <p className="text-xs text-gray-500">
                        公式の定価 {yen(p.listPriceJpy)} ／ 商品ID {p.djiId ?? '—'} ／ EAN {p.ean ?? 'なし（セット品）'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        <input
                          inputMode="numeric"
                          value={prices[p.id] ?? String(p.priceJpy)}
                          onChange={(e) => setPrices({ ...prices, [p.id]: e.target.value })}
                          className="w-32 border border-gray-300 rounded-lg px-2 py-1 text-gray-900 bg-white"
                          aria-label={`${p.name} の販売価格`}
                        />
                        <span className="text-xs text-gray-500">円</span>
                        {prices[p.id] !== undefined && prices[p.id] !== String(p.priceJpy) && (
                          <button type="button" disabled={busy} onClick={() => savePrice(p)} className="bg-sky-600 text-white px-3 py-1 rounded-lg disabled:opacity-50">
                            保存
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void act({ action: 'product', productId: p.id, isActive: !p.isActive }, `${p.name} を${p.isActive ? '掲載から外しました' : '掲載しました'}`)}
                          className="border border-gray-300 text-gray-700 px-3 py-1 rounded-lg hover:bg-gray-50 disabled:opacity-50"
                        >
                          {p.isActive ? '掲載中（外す）' : '掲載していない（載せる）'}
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </section>
      </div>
    </main>
  )
}
