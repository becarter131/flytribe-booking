'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  CATEGORY_LABEL,
  CATEGORY_ORDER,
  MAX_QUANTITY,
  pointsFor,
  SERIES_ORDER,
  shippingFor,
  STATUS_LABEL,
  type DroneCategory,
  type DroneDelivery,
  type DroneOrderStatus,
} from '@/lib/drones'

// 機体販売ショップ。支払いは銀行振込のみ。購入金額の1%をポイントで付与する

interface Product {
  id: string
  name: string
  series: string
  category: DroneCategory
  priceJpy: number
}
interface MyOrder {
  id: string
  status: DroneOrderStatus
  label: string
  totalJpy: number
  orderedAt: string
}
interface Data {
  open: boolean
  visible: boolean
  loggedIn: boolean
  shipping: { feeJpy: number; freeMinJpy: number }
  points: number | null
  passes?: string[]
  ship: { name: string; phone: string; zip: string; address: string } | null
  products: Product[]
  orders: MyOrder[]
}

const KEY_NAME = 'ftDroneKey'
const CART_NAME = 'ftDroneCart' // かごの中身（商品ID → 数）。ログインをはさんでも残るよう端末に覚えておく
type Cart = Record<string, number>
const readCart = (): Cart => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CART_NAME) ?? '{}')
    return v && typeof v === 'object' ? (v as Cart) : {}
  } catch {
    return {}
  }
}
// ログイン・会員登録のあと、このページへ戻す
const toLogin = (router: { push: (p: string) => void }) => {
  sessionStorage.setItem('ftReturnTo', '/booking/drones')
  router.push('/booking/login')
}
const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`
const input = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white'

export default function DroneShopPage() {
  const router = useRouter()
  const [data, setData] = useState<Data | null>(null)
  const [category, setCategory] = useState<DroneCategory>('drone')
  const [series, setSeries] = useState<string>('all')
  const [cart, setCart] = useState<Cart>({})
  const [ordering, setOrdering] = useState(false)
  const [delivery, setDelivery] = useState<DroneDelivery>('ship')
  const [form, setForm] = useState({ shipName: '', shipZip: '', shipAddress: '', shipPhone: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    // 案内用リンクの鍵（?k=）は、ログインや会員登録をはさんでも使えるように端末に覚えておく
    const fromUrl = new URLSearchParams(window.location.search).get('k')
    if (fromUrl) localStorage.setItem(KEY_NAME, fromUrl)
    const params = new URLSearchParams()
    const userId = localStorage.getItem('ftUserId')
    const key = localStorage.getItem(KEY_NAME)
    if (userId) params.set('userId', userId)
    if (key) params.set('k', key)
    const res = await fetch(`/api/ft/drones?${params}`, { cache: 'no-store' })
    if (!res.ok) return
    const d = (await res.json()) as Data
    setData(d)
    setCart(readCart())
    // お届け先は会員情報から入れておく（入力済みの欄は上書きしない）
    const s = d.ship
    if (s) {
      setForm((f) => ({
        ...f,
        shipName: f.shipName || s.name,
        shipZip: f.shipZip || s.zip,
        shipAddress: f.shipAddress || s.address,
        shipPhone: f.shipPhone || s.phone,
      }))
    }
  }, [])

  useEffect(() => {
    const run = async () => {
      await load()
    }
    void run()
  }, [load])

  // かごの数を変える（0で取り出す）
  const setQty = (id: string, n: number) => {
    const next = { ...readCart() }
    if (n <= 0) delete next[id]
    else next[id] = Math.min(n, MAX_QUANTITY)
    localStorage.setItem(CART_NAME, JSON.stringify(next))
    setCart(next)
  }

  const openOrder = () => {
    if (!localStorage.getItem('ftUserId')) {
      toLogin(router)
      return
    }
    setError(null)
    setOrdering(true)
  }

  const submit = async () => {
    const userId = localStorage.getItem('ftUserId')
    if (!userId || lines.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/ft/drones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
          ...form,
          delivery,
          key: localStorage.getItem(KEY_NAME) ?? undefined,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; orderId?: string }
      if (res.ok && body.orderId) {
        // ブラウザの「戻る」でこの画面に戻ったとき、送信中の入力欄が残らないよう先に閉じておく（かごは空にし、履歴も更新）
        localStorage.removeItem(CART_NAME)
        setCart({})
        setOrdering(false)
        setBusy(false)
        void load()
        router.push(`/booking/drones/order/${body.orderId}`)
        return
      }
      setError(body.error ?? `エラーが発生しました (${res.status})`)
    } catch {
      setError('通信エラーが発生しました')
    }
    setBusy(false)
  }

  const allProducts = data?.products ?? []
  const categories = CATEGORY_ORDER.filter((c) => allProducts.some((p) => p.category === c))
  const products = allProducts.filter((p) => p.category === category)
  const seriesList = SERIES_ORDER.filter((s) => products.some((p) => p.series === s))
  const shown = series === 'all' ? seriesList : seriesList.filter((s) => s === series)
  // かごの中身（掲載が終わった商品は数えない）
  const lines = allProducts.filter((p) => cart[p.id] > 0).map((p) => ({ product: p, quantity: Math.min(cart[p.id], MAX_QUANTITY) }))
  const count = lines.reduce((sum, l) => sum + l.quantity, 0)
  const total = lines.reduce((sum, l) => sum + l.product.priceJpy * l.quantity, 0)
  const stepper = (p: Product, q: number) => (
    <div className="shrink-0 flex items-center border border-sky-300 rounded-lg overflow-hidden">
      <button type="button" aria-label="1つ減らす" onClick={() => setQty(p.id, q - 1)} className="w-9 h-9 text-lg text-sky-700 hover:bg-sky-50">
        −
      </button>
      <span className="w-7 text-center text-sm font-semibold text-gray-800">{q}</span>
      <button
        type="button"
        aria-label="1つ増やす"
        disabled={q >= MAX_QUANTITY}
        onClick={() => setQty(p.id, q + 1)}
        className="w-9 h-9 text-lg text-sky-700 hover:bg-sky-50 disabled:opacity-30"
      >
        ＋
      </button>
    </div>
  )
  // 送料（Care Refresh だけのご注文は、お届けする物がないので0円）
  const fee = data?.shipping ?? { feeJpy: 0, freeMinJpy: 0 }
  const hasPhysical = lines.some((l) => l.product.category !== 'care')
  const pickup = delivery === 'pickup'
  const shipping = pickup ? 0 : shippingFor(total, hasPhysical, fee.feeJpy, fee.freeMinJpy)
  // 飛行場受け取りの特典: 機体1台につき無料チケット1枚
  const passCount = pickup ? lines.reduce((sum, l) => sum + (l.product.category === 'drone' ? l.quantity : 0), 0) : 0
  const droneUnits = lines.reduce((sum, l) => sum + (l.product.category === 'drone' ? l.quantity : 0), 0)
  const filled = form.shipName.trim() && form.shipPhone.trim() && (pickup || (form.shipZip.trim() && form.shipAddress.trim()))

  return (
    <main className={`min-h-screen bg-gradient-to-br from-sky-50 to-blue-100 px-4 py-8 ${count > 0 ? 'pb-28' : ''}`}>
      <div className="max-w-2xl mx-auto">
        <Link href="/booking" className="text-sm text-sky-700 hover:underline">
          ← トップに戻る
        </Link>
        <h1 className="text-2xl font-bold text-gray-800 mt-3 mb-1">機体販売ショップ</h1>
        <p className="text-sm text-gray-600 mb-4">
          ドローン本体とセット、DJI Care Refresh、アクセサリーを販売しています。お支払いは銀行振込のみです。ご購入金額の1%をポイントでお付けします。
        </p>

        {!data ? (
          <p className="text-gray-500 text-sm">読み込み中...</p>
        ) : !data.visible ? (
          <p className="text-gray-600 text-sm text-center py-10 bg-white rounded-2xl border border-dashed border-gray-300">
            機体販売ショップは準備中です。
            {!data.loggedIn && (
              <span className="block mt-2">
                ご案内を受けた方は、お送りしたリンクから開いてください。
              </span>
            )}
          </p>
        ) : (
          <>
            {!data.open && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-4">
                このページは、ご案内した方にだけ表示しています。
              </p>
            )}
            {!data.loggedIn && (
              <p className="text-sm text-gray-700 bg-white rounded-xl border border-sky-200 px-4 py-3 mb-4">
                ご注文には会員登録（無料）が必要です。
                <button type="button" onClick={() => toLogin(router)} className="text-sky-700 underline ml-1">
                  ログイン・会員登録へ
                </button>
              </p>
            )}
            {data.points !== null && (
              <p className="text-sm text-gray-700 bg-white rounded-xl border border-sky-200 px-4 py-3 mb-4">
                現在のポイント: <span className="font-bold text-sky-700">{data.points.toLocaleString('ja-JP')}</span> ポイント
              </p>
            )}

            {(data.passes?.length ?? 0) > 0 && (
              <p className="text-sm text-gray-700 bg-white rounded-xl border border-sky-200 px-4 py-3 mb-4">
                🎫 時間貸し1時間の無料チケット: <span className="font-bold text-sky-700">{data.passes!.length}</span> 枚
                <span className="block text-xs text-gray-500">
                  有効期限: {data.passes!.map((p) => new Date(new Date(p).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '/')).join('、')}
                </span>
              </p>
            )}

            {data.orders.length > 0 && (
              <div className="bg-white rounded-2xl shadow-sm p-4 mb-5">
                <h2 className="font-bold text-gray-800 mb-2 text-sm">ご注文の履歴</h2>
                <ul className="divide-y divide-gray-100 text-sm">
                  {data.orders.map((o) => (
                    <li key={o.id}>
                      <Link href={`/booking/drones/order/${o.id}`} className="flex items-center justify-between gap-3 py-2 hover:bg-sky-50">
                        <span className="text-gray-800">
                          {o.label}
                          <span className="block text-xs text-gray-500">{yen(o.totalJpy)}</span>
                        </span>
                        <span className="shrink-0 text-xs text-sky-700">{STATUS_LABEL[o.status]} ›</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {categories.length > 1 && (
              <div className="grid grid-cols-3 gap-1 bg-white rounded-xl p-1 mb-3 shadow-sm">
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setCategory(c)
                      setSeries('all')
                    }}
                    className={`text-sm font-semibold py-2 rounded-lg ${
                      category === c ? 'bg-sky-600 text-white' : 'text-gray-700 hover:bg-sky-50'
                    }`}
                  >
                    {CATEGORY_LABEL[c]}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2 mb-4">
              {['all', ...seriesList].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSeries(s)}
                  className={`text-sm px-3 py-1.5 rounded-full border ${
                    series === s ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-sky-50'
                  }`}
                >
                  {s === 'all' ? 'すべて' : s}
                </button>
              ))}
            </div>

            {shown.map((s) => (
              <section key={s} className="mb-6">
                <h2 className="font-bold text-gray-800 mb-2">{s}</h2>
                <div className="space-y-2">
                  {products
                    .filter((p) => p.series === s)
                    .map((p) => (
                      <div key={p.id} className="bg-white rounded-xl shadow-sm p-4 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-800 break-words">{p.name}</p>
                          <p className="text-sky-700 font-bold">
                            {yen(p.priceJpy)}
                            <span className="text-xs font-normal text-gray-500">（税込）</span>
                          </p>
                          <p className="text-xs text-gray-500">{pointsFor(p.priceJpy).toLocaleString('ja-JP')}ポイント付与</p>
                        </div>
                        {cart[p.id] > 0 ? (
                          stepper(p, Math.min(cart[p.id], MAX_QUANTITY))
                        ) : (
                          <button
                            type="button"
                            onClick={() => setQty(p.id, 1)}
                            className="shrink-0 bg-sky-600 text-white text-sm font-semibold px-3 py-2 rounded-lg hover:bg-sky-700"
                          >
                            かごに入れる
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              </section>
            ))}
            {products.length === 0 && (
              <p className="text-gray-500 text-sm text-center py-8 bg-white rounded-2xl border border-dashed border-gray-300">
                現在、販売中の商品はありません
              </p>
            )}

            <ul className="text-xs text-gray-500 list-disc pl-4 space-y-1 mt-2">
              <li>複数の商品は、かごに入れてまとめて1回でご注文いただけます（お振込みも1回です）。</li>
              <li>
                送料は全国一律{yen(fee.feeJpy)}です。商品の合計が{yen(fee.freeMinJpy)}以上のご注文は送料無料です（沖縄・離島へのお届けは別途送料がかかります。お振込みの前にメールでご連絡します）。
              </li>
              <li>
                飛行場（AICHI AIR BASE）でのお受け取りは送料がかかりません。機体1台につき、時間貸し利用1時間の無料チケットを1枚お付けします（ご入金の確認後に発行・有効期限は発行から6か月・ご本人のみ）。
              </li>
              <li>DJI Care Refresh は、コードをメールでお送りします（送料はかかりません）。</li>
              <li>お支払いは銀行振込のみです（お振込期限は7日以内・振込手数料はお客様のご負担）。</li>
              <li>ポイントは、ご入金の確認後に付与します（ご購入金額の1%・1円未満切り捨て）。</li>
              <li>発送の時期は、ご入金の確認後にメールでお知らせします。</li>
              <li>
                初期不良は到着後7日以内のご連絡で交換します。お客様のご都合による返品・交換はお受けしておりません（
                <Link href="/booking/legal/tokushoho" className="underline">
                  特定商取引法に基づく表記
                </Link>
                ）。
              </li>
            </ul>
          </>
        )}
      </div>

      {count > 0 && !ordering && (
        <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-sky-200 shadow-[0_-4px_12px_rgba(0,0,0,0.08)] px-4 py-3">
          <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
            <p className="text-sm text-gray-700 min-w-0">
              🛒 かご {count}点
              <span className="block text-sky-700 font-bold text-lg leading-tight">{yen(total)}</span>
            </p>
            <button type="button" onClick={openOrder} className="shrink-0 bg-sky-600 text-white font-semibold px-5 py-3 rounded-lg hover:bg-sky-700">
              ご注文へ進む
            </button>
          </div>
        </div>
      )}

      {ordering && lines.length > 0 && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center px-4 z-50" onClick={() => !busy && setOrdering(false)}>
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-bold text-gray-800 mb-2">ご注文の内容</h2>
            <ul className="divide-y divide-gray-100 mb-4">
              {lines.map((l) => (
                <li key={l.product.id} className="py-2 flex items-center justify-between gap-3">
                  <span className="min-w-0 text-sm text-gray-800 break-words">
                    {l.product.name}
                    <span className="block text-xs text-gray-500">{yen(l.product.priceJpy * l.quantity)}</span>
                  </span>
                  {stepper(l.product, l.quantity)}
                </li>
              ))}
            </ul>

            <p className="text-sm font-semibold text-gray-800 mb-2">受け取り方</p>
            <div className="space-y-2 mb-4">
              {(
                [
                  ['ship', '🚚 宅配で受け取る', `送料 全国一律${yen(fee.feeJpy)}（商品の合計${yen(fee.freeMinJpy)}以上は無料）`],
                  ['pickup', '🏁 飛行場で受け取る', '送料なし。機体1台につき、時間貸し1時間の無料チケットを1枚お付けします'],
                ] as [DroneDelivery, string, string][]
              ).map(([value, title, desc]) => (
                <label
                  key={value}
                  className={`flex items-start gap-3 border rounded-xl px-3 py-2 cursor-pointer ${
                    delivery === value ? 'border-sky-500 bg-sky-50' : 'border-gray-300 bg-white'
                  }`}
                >
                  <input type="radio" name="delivery" className="mt-1" checked={delivery === value} onChange={() => setDelivery(value)} />
                  <span className="text-sm text-gray-800">
                    <span className="font-semibold">{title}</span>
                    <span className="block text-xs text-gray-600">{desc}</span>
                  </span>
                </label>
              ))}
            </div>

            <p className="text-sm font-semibold text-gray-800 mb-1">{pickup ? 'お受け取りになる方' : 'お届け先'}</p>
            <p className="text-xs text-gray-500 mb-2">
              {pickup
                ? '受け取り場所は当社の飛行場（AICHI AIR BASE）です。日時は、時間貸し利用の開催日の中から、ご入金の確認後にメールでご相談します。'
                : data?.ship?.address
                  ? '会員情報と前回のご注文から入力しています。変更もできます。'
                  : 'お名前と電話番号は会員情報から入力しています。ご住所は次回から自動で入ります。'}
            </p>
            <div className="space-y-2 mb-3">
              <input className={input} placeholder="お名前（法人の場合は法人名とご担当者名）" value={form.shipName} onChange={(e) => setForm({ ...form, shipName: e.target.value })} autoComplete="name" />
              {!pickup && (
                <>
                  <input className={input} placeholder="郵便番号（例: 489-0000）" inputMode="numeric" value={form.shipZip} onChange={(e) => setForm({ ...form, shipZip: e.target.value })} autoComplete="postal-code" />
                  <input className={input} placeholder="住所（都道府県から建物名まで）" value={form.shipAddress} onChange={(e) => setForm({ ...form, shipAddress: e.target.value })} autoComplete="street-address" />
                </>
              )}
              <input className={input} placeholder="電話番号" inputMode="tel" value={form.shipPhone} onChange={(e) => setForm({ ...form, shipPhone: e.target.value })} autoComplete="tel" />
              <textarea className={input} rows={2} placeholder={pickup ? '受け取りのご希望日など（任意）' : '連絡事項（任意）'} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>

            <div className="bg-sky-50 border border-sky-200 rounded-xl px-4 py-3 mb-3 text-sm">
              <p className="text-gray-600">商品の合計: {yen(total)}</p>
              <p className="text-gray-600">
                送料: {pickup ? 'なし（飛行場で受け取り）' : shipping > 0 ? yen(shipping) : hasPhysical ? '無料' : 'なし'}
                {shipping > 0 && (
                  <span className="text-xs text-amber-700">（あと{yen(fee.freeMinJpy - total)}で送料無料）</span>
                )}
              </p>
              <p className="text-gray-700">
                お振込金額 <span className="text-sky-700 font-bold text-lg">{yen(total + shipping)}</span>（税込）
              </p>
              <p className="text-gray-600">付与予定: {pointsFor(total).toLocaleString('ja-JP')}ポイント</p>
              {passCount > 0 && <p className="text-gray-600">特典: 🎫 時間貸し1時間の無料チケット {passCount}枚</p>}
              {!pickup && droneUnits > 0 && (
                <p className="text-xs text-amber-700">飛行場で受け取ると、無料チケット{droneUnits}枚が付きます。</p>
              )}
              <p className="text-gray-600">お支払い方法: 銀行振込</p>
            </div>

            {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
            <button
              type="button"
              disabled={busy || !filled}
              onClick={submit}
              className="w-full bg-sky-600 text-white font-semibold py-3 rounded-lg hover:bg-sky-700 disabled:opacity-50"
            >
              {busy ? '送信中...' : '🏦 銀行振込で注文する'}
            </button>
            <p className="text-xs text-gray-500 mt-3">
              次の画面とメールで振込先口座をご案内します。ご入金の確認（通常1〜3営業日）のあと、{pickup ? 'お受け取りの日時' : '発送'}についてご連絡します。
            </p>
            <button type="button" disabled={busy} onClick={() => setOrdering(false)} className="w-full text-sm text-gray-500 hover:text-gray-700 mt-3 py-1">
              買い物に戻る
            </button>
          </div>
        </div>
      )}
    </main>
  )
}
