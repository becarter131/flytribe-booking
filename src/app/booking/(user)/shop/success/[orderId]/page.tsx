'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'

interface OrderInfo {
  status: 'pending' | 'paid' | 'cancelled'
  priceJpy: number
  paymentMethod: 'card' | 'bank_transfer'
  itemLabel: string | null
  ticketCodes: string[]
  transferDeadline: string | null
  bank: { bank: string; branch: string; type: string; number: string; holder: string } | null
}

// 日本時間の「2026年12月8日」表記
function dateLabel(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`
}

// 決済完了ページ: チケットコードの発行を待って表示する（セットは枚数分のコード）。
// 銀行振込の注文では、振込先・金額・期限を案内する（メールのリンクからも開ける）
export default function ShopSuccessPage() {
  const { orderId } = useParams<{ locale: string; orderId: string }>()
  const [order, setOrder] = useState<OrderInfo | null>(null)
  const [copiedCode, setCopiedCode] = useState<string | null>(null)

  const fetchOrder = useCallback(async () => {
    const res = await fetch(`/api/ft/shop/orders/${orderId}`)
    if (res.ok) setOrder(await res.json())
  }, [orderId])

  // Webhook 処理完了までポーリング（最大30秒）
  useEffect(() => {
    let tries = 0
    let timer: ReturnType<typeof setInterval> | null = null
    const start = async () => {
      await fetchOrder()
      timer = setInterval(async () => {
        tries++
        if (tries > 15) {
          if (timer) clearInterval(timer)
          return
        }
        await fetchOrder()
      }, 2000)
    }
    void start()
    return () => {
      if (timer) clearInterval(timer)
    }
  }, [fetchOrder])

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedCode(key)
      setTimeout(() => setCopiedCode(null), 2000)
    } catch {
      // 非対応環境では何もしない
    }
  }

  const codes = order?.ticketCodes ?? []

  return (
    <main className="min-h-screen bg-gradient-to-br from-sky-50 to-blue-100 flex items-center justify-center px-4 py-8">
      <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-md text-center">
        {!order ? (
          <p className="text-gray-500">読み込み中...</p>
        ) : codes.length > 0 ? (
          <>
            <p className="text-5xl mb-4">🎫</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">
              {codes.length > 1
                ? `チケットを${codes.length}枚発行しました！`
                : 'チケットを発行しました！'}
            </h1>
            {order.itemLabel && (
              <p className="text-sm text-gray-500 mb-4">{order.itemLabel}</p>
            )}
            <div className="space-y-2 mb-3">
              {codes.map((code, i) => (
                <div
                  key={code}
                  className="bg-sky-50 border-2 border-sky-300 rounded-xl px-4 py-3 flex items-center justify-between gap-2"
                >
                  <div className="text-left">
                    {codes.length > 1 && (
                      <p className="text-xs text-gray-500">{i + 1}枚目</p>
                    )}
                    <p className="font-mono text-lg font-bold text-sky-800 tracking-wider">
                      {code}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copy(code, code)}
                    className={`shrink-0 text-xs px-3 py-1.5 rounded-lg border transition-colors ${
                      copiedCode === code
                        ? 'bg-green-50 text-green-700 border-green-300'
                        : 'text-sky-700 border-sky-300 hover:bg-sky-50'
                    }`}
                  >
                    {copiedCode === code ? '✓ コピー済' : 'コピー'}
                  </button>
                </div>
              ))}
            </div>
            {codes.length > 1 && (
              <button
                type="button"
                onClick={() => copy(codes.join('\n'), '__all__')}
                className={`text-sm px-4 py-2 rounded-lg border mb-4 transition-colors ${
                  copiedCode === '__all__'
                    ? 'bg-green-50 text-green-700 border-green-300'
                    : 'text-sky-700 border-sky-300 hover:bg-sky-50'
                }`}
              >
                {copiedCode === '__all__' ? '✓ コピーしました' : '📋 全コードをまとめてコピー'}
              </button>
            )}
            <p className="text-xs text-gray-500 mb-6">
              予約時に「チケットコード」欄へ1枚分のコードを入力してご利用ください。
              {codes.length > 1 && 'コードは1枚ずつ別の方に渡してお使いいただけます。'}
              有効期限は発行から半年間です。
              発行済みのコードと有効期限は「マイチケット」からいつでも確認できます。
            </p>
            <div className="flex flex-col gap-2">
              <Link
                href="/booking/tickets"
                className="inline-block bg-sky-600 text-white font-semibold px-6 py-3 rounded-lg hover:bg-sky-700"
              >
                マイチケットを見る
              </Link>
              <Link href="/booking" className="text-sm text-gray-500 hover:text-sky-700 py-1">
                トップに戻る
              </Link>
            </div>
          </>
        ) : order.paymentMethod === 'bank_transfer' && order.status === 'pending' ? (
          <>
            <p className="text-5xl mb-4">🏦</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">
              銀行振込でのご購入を受け付けました
            </h1>
            <p className="text-sm text-gray-600 mb-4 text-left">
              下記の口座へお振込みをお願いします。同じ内容をご登録のメールアドレスにもお送りしています。
            </p>
            <dl className="text-left text-sm border border-sky-200 rounded-xl overflow-hidden mb-3">
              {[
                ['商品', order.itemLabel ?? 'チケット'],
                ['お振込金額', `${order.priceJpy.toLocaleString()}円（税込）`],
                ['お振込期限', order.transferDeadline ? dateLabel(order.transferDeadline) : '—'],
              ].map(([k, v]) => (
                <div key={k} className="flex border-b border-sky-100 last:border-b-0">
                  <dt className="w-28 shrink-0 bg-sky-50 text-gray-600 px-3 py-2">{k}</dt>
                  <dd className="px-3 py-2 font-semibold text-gray-800">{v}</dd>
                </div>
              ))}
            </dl>
            {order.bank && (
              <dl className="text-left text-sm border border-gray-200 rounded-xl overflow-hidden mb-4">
                {[
                  ['金融機関', order.bank.bank],
                  ['支店', order.bank.branch],
                  ['口座種別', order.bank.type],
                  ['口座番号', order.bank.number],
                  ['口座名義', order.bank.holder],
                ].map(([k, v]) => (
                  <div key={k} className="flex border-b border-gray-100 last:border-b-0">
                    <dt className="w-28 shrink-0 bg-gray-50 text-gray-600 px-3 py-2">{k}</dt>
                    <dd className="px-3 py-2 font-semibold text-gray-800">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            <ul className="text-xs text-gray-500 mb-6 text-left list-disc pl-4 space-y-1">
              <li>お振込名義は、ご登録のお名前または法人名でお願いします。</li>
              <li>振込手数料はお客様のご負担でお願いします。</li>
              <li>
                ご入金の確認後（通常1〜3営業日）にチケットコードを発行し、メールでお知らせします。「マイチケット」にも表示されます。
              </li>
              <li>期限までにご入金を確認できない場合、ご注文を取り消すことがあります。</li>
            </ul>
            <div className="flex flex-col gap-2">
              <Link
                href="/booking/tickets"
                className="inline-block bg-sky-600 text-white font-semibold px-6 py-3 rounded-lg hover:bg-sky-700"
              >
                マイチケットを見る
              </Link>
              <Link href="/booking" className="text-sm text-gray-500 hover:text-sky-700 py-1">
                トップに戻る
              </Link>
            </div>
          </>
        ) : order.status === 'cancelled' ? (
          <>
            <p className="text-5xl mb-4">🚫</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">このご注文は取り消されました</h1>
            <p className="text-sm text-gray-600 mb-6 text-left">
              すでにお振込み済みの場合は、お手数ですがお問い合わせフォームからご連絡ください。
              あらためてご購入いただく場合は、ショップからご注文ください。
            </p>
            <div className="flex flex-col gap-2">
              <Link
                href="/booking/shop"
                className="inline-block bg-sky-600 text-white font-semibold px-6 py-3 rounded-lg hover:bg-sky-700"
              >
                ショップへ
              </Link>
              <Link href="/booking/contact" className="text-sm text-gray-500 hover:text-sky-700 py-1">
                お問い合わせ
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="text-5xl mb-4">⏳</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">
              決済を確認しています...
            </h1>
            <p className="text-sm text-gray-500">
              チケットコードの発行まで少々お待ちください（自動で更新されます）
            </p>
          </>
        )}
      </div>
    </main>
  )
}
