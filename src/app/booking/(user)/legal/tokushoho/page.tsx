import { SITE_URL } from '@/lib/site'
import { supabaseAdmin } from '@/lib/supabase'

// 特定商取引法に基づく表記
// 機体販売の送料は、管理画面で変えた金額（ft_drone_shop）をそのまま表示する
export const dynamic = 'force-dynamic'

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`

const rowsFor = (feeJpy: number, freeMinJpy: number): [string, string][] => [
  ['販売事業者', '株式会社フライトライブ'],
  ['運営責任者', '代表取締役社長　諸橋 拓也'],
  ['所在地', '〒489-0002　愛知県瀬戸市余床町820番地'],
  ['電話番号', '080-8109-1854（受付時間外はお問い合わせフォームをご利用ください）'],
  ['メールアドレス', 'info@flytribe.co.jp'],
  ['販売URL', `${SITE_URL}/booking`],
  ['販売価格', '各商品・講座のページに表示する金額（消費税込み）'],
  ['販売価格以外の必要料金', 'インターネット接続に係る通信料金、銀行振込の場合の振込手数料（いずれもお客様のご負担となります）'],
  [
    '送料（機体販売ショップ）',
    `全国一律${yen(feeJpy)}（税込）。商品の合計が${yen(freeMinJpy)}以上のご注文は無料です。沖縄・離島へのお届けは別途送料がかかり、お振込みの前にメールでご案内します。DJI Care Refresh はコードをメールでお送りするため、送料はかかりません`,
  ],
  ['支払方法', 'チケット: クレジットカード決済（Stripe）／銀行振込。機体販売ショップ: 銀行振込のみ'],
  [
    '支払時期',
    'クレジットカード: ご注文時に決済されます。銀行振込: ご注文後にご案内する当社の口座へ、ご注文から7日以内にお振込みください（チケットは入金確認後に発行し、機体販売ショップの商品は入金確認後に発送します。期限までに入金を確認できない場合はご注文を取り消すことがあります）',
  ],
  [
    '商品（チケット）の引き渡し時期',
    'クレジットカード決済完了後、即時にチケットコードを発行します。銀行振込の場合は入金確認後に発行します。チケットの有効期限は発行から6ヶ月です',
  ],
  [
    '商品（機体販売ショップ）の引き渡し時期',
    'ご入金の確認後、仕入れ先から発送します。発送の時期は、ご入金の確認後にメールでお知らせします。DJI Care Refresh のコードは、ご入金の確認後にメールでお送りします',
  ],
  [
    '返品・交換（機体販売ショップ）',
    '初期不良の場合は、商品の到着後7日以内にお問い合わせフォームまたはメールでご連絡ください。交換いたします（返送の送料は当社が負担します）。お客様のご都合による返品・交換はお受けしておりません',
  ],
  [
    'キャンセル・返金（チケット）',
    'チケット購入後の返金・払い戻しはお受けしておりません。予約確定後の利用者都合によるキャンセルの場合、使用されたチケットは返還されません。天候不良または事業者都合により施設をご利用いただけない場合は、使用予定のチケットを返還します（有効期限内で再利用いただけます）。最低催行人数に達せず予約が成立しなかった場合も、チケットは自動的に返還されます',
  ],
  [
    'サービスの提供時期',
    '予約確定後、予約日に施設をご利用いただけます（予約は管理者の承認をもって確定します）',
  ],
]

export default async function TokushohoPage() {
  const { data } = await supabaseAdmin.from('ft_drone_shop').select('shipping_fee_jpy, free_shipping_min_jpy').eq('id', 1).maybeSingle()
  const ROWS = rowsFor(data?.shipping_fee_jpy ?? 800, data?.free_shipping_min_jpy ?? 11000)
  return (
    <main className="min-h-screen bg-gradient-to-br from-sky-50 to-blue-100 px-4 py-10">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold text-gray-800 mb-6">特定商取引法に基づく表記</h1>
        <div className="bg-white rounded-2xl shadow-md overflow-hidden">
          <table className="w-full text-sm">
            <tbody>
              {ROWS.map(([k, v]) => (
                <tr key={k} className="border-b border-gray-100 last:border-b-0">
                  <th className="text-left align-top bg-gray-50 px-4 py-3 w-44 font-medium text-gray-600">
                    {k}
                  </th>
                  <td className="px-4 py-3 text-gray-700 leading-relaxed">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  )
}
