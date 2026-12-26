'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { STATUS_LABEL, type DroneOrderStatus } from '@/lib/drones'

// 機体のご注文の状況。振込待ちの間は、振込先・金額・期限を案内する（メールのリンクからも開ける）

interface OrderInfo {
  status: DroneOrderStatus
  items: { name: string; quantity: number }[]
  totalJpy: number
  shippingJpy: number
  delivery: 'ship' | 'pickup'
  passCount: number
  points: number
  transferDeadline: string | null
  bank: { bank: string; branch: string; type: string; number: string; holder: string } | null
}

function dateLabel(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`
}

const HEAD: Record<DroneOrderStatus, [string, string]> = {
  pending: ['🏦', 'ご注文を受け付けました'],
  paid: ['✅', 'ご入金を確認しました'],
  shipped: ['📦', '商品を発送しました'],
  cancelled: ['🚫', 'このご注文は取り消されました'],
}

export default function DroneOrderPage() {
  const { id } = useParams<{ id: string }>()
  const [order, setOrder] = useState<OrderInfo | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    const run = async () => {
      const res = await fetch(`/api/ft/drones?order=${id}`, { cache: 'no-store' })
      if (res.ok) setOrder((await res.json()) as OrderInfo)
      else setMissing(true)
    }
    void run()
  }, [id])

  const rows = (list: [string, string][], tone: 'sky' | 'gray') => (
    <dl className={`text-left text-sm border rounded-xl overflow-hidden mb-3 ${tone === 'sky' ? 'border-sky-200' : 'border-gray-200'}`}>
      {list.map(([k, v]) => (
        <div key={k} className={`flex border-b last:border-b-0 ${tone === 'sky' ? 'border-sky-100' : 'border-gray-100'}`}>
          <dt className={`w-28 shrink-0 text-gray-600 px-3 py-2 ${tone === 'sky' ? 'bg-sky-50' : 'bg-gray-50'}`}>{k}</dt>
          <dd className="px-3 py-2 font-semibold text-gray-800 break-words min-w-0 whitespace-pre-line">{v}</dd>
        </div>
      ))}
    </dl>
  )

  return (
    <main className="min-h-screen bg-gradient-to-br from-sky-50 to-blue-100 flex items-center justify-center px-4 py-8">
      <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-md text-center">
        {missing ? (
          <p className="text-gray-600">ご注文が見つかりません。</p>
        ) : !order ? (
          <p className="text-gray-500">読み込み中...</p>
        ) : (
          <>
            <p className="text-5xl mb-4">{HEAD[order.status][0]}</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">{HEAD[order.status][1]}</h1>
            {order.status === 'pending' && (
              <p className="text-sm text-gray-600 mb-4 text-left">
                下記の口座へお振込みをお願いします。同じ内容をご登録のメールアドレスにもお送りしています。
              </p>
            )}
            {rows(
              [
                ['商品', order.items.map((i) => `${i.name} × ${i.quantity}`).join('\n')],
                ...(order.shippingJpy > 0 ? ([['送料', `${order.shippingJpy.toLocaleString('ja-JP')}円`]] as [string, string][]) : []),
                [order.status === 'pending' ? 'お振込金額' : '金額', `${order.totalJpy.toLocaleString('ja-JP')}円（税込）`],
                ...(order.transferDeadline ? ([['お振込期限', dateLabel(order.transferDeadline)]] as [string, string][]) : []),
                ...(order.delivery === 'pickup' ? ([['受け取り', '飛行場（AICHI AIR BASE）']] as [string, string][]) : []),
                ['状況', order.delivery === 'pickup' && order.status === 'paid' ? 'ご入金確認済み（お受け取り待ち）' : order.delivery === 'pickup' && order.status === 'shipped' ? 'お渡し済み' : STATUS_LABEL[order.status]],
                ...(order.passCount > 0 && order.status !== 'cancelled'
                  ? ([['特典', `時間貸し1時間の無料チケット ${order.passCount}枚（${order.status === 'pending' ? 'ご入金の確認後に発行' : '発行済み'}）`]] as [string, string][])
                  : []),
                ...(order.status !== 'cancelled'
                  ? ([[order.status === 'pending' ? '付与予定' : '付与済み', `${order.points.toLocaleString('ja-JP')}ポイント`]] as [string, string][])
                  : []),
              ],
              'sky'
            )}
            {order.bank &&
              rows(
                [
                  ['金融機関', order.bank.bank],
                  ['支店', order.bank.branch],
                  ['口座種別', order.bank.type],
                  ['口座番号', order.bank.number],
                  ['口座名義', order.bank.holder],
                ],
                'gray'
              )}
            {order.status === 'pending' && (
              <ul className="text-xs text-gray-500 mb-4 text-left list-disc pl-4 space-y-1">
                <li>お振込名義は、ご登録のお名前または法人名でお願いします。</li>
                <li>振込手数料はお客様のご負担でお願いします。</li>
                <li>
                  ご入金の確認（通常1〜3営業日）のあと、{order.delivery === 'pickup' ? 'お受け取りの日時' : '発送'}についてメールでご連絡します。
                </li>
                <li>期限までにご入金を確認できない場合、ご注文を取り消すことがあります。</li>
              </ul>
            )}
            {order.status === 'cancelled' && (
              <p className="text-sm text-gray-600 mb-4 text-left">
                すでにお振込み済みの場合は、お手数ですがお問い合わせフォームからご連絡ください。
              </p>
            )}
            <div className="flex flex-col gap-2 mt-4">
              <Link href="/booking/drones" className="inline-block bg-sky-600 text-white font-semibold px-6 py-3 rounded-lg hover:bg-sky-700">
                機体販売ショップへ
              </Link>
              <Link href="/booking/contact" className="text-sm text-gray-500 hover:text-sky-700 py-1">
                お問い合わせ
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  )
}
