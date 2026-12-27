'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

// 請求書・領収書の一覧（管理者用）。貸切の予約から作るか、予約なしで新しく作る

interface DocItem {
  id: string
  toName: string
  subject: string
  totalJpy: number
  paidAt: string | null
  updatedAt: string
}
interface RequestItem {
  id: string
  date: string
  userName: string
  companyName: string | null
  optionLines: string[]
  docId: string | null
}
interface Data {
  docs: DocItem[]
  requests: RequestItem[]
}

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`

export default function BillingListPage() {
  const router = useRouter()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const token = sessionStorage.getItem('adminPassword')
    if (!token) return setError('管理画面でログインしてから開いてください')
    const res = await fetch('/api/admin/ft/billing', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
    if (!res.ok) return setError(res.status === 401 ? '管理画面でログインしてから開いてください' : '読み込めませんでした')
    setData((await res.json()) as Data)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [load])

  const post = async (body: Record<string, unknown>) => {
    const token = sessionStorage.getItem('adminPassword') ?? ''
    setBusy(true)
    try {
      const res = await fetch('/api/admin/ft/billing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => ({}))) as { id?: string; error?: string }
      if (!res.ok) {
        setError(json.error ?? 'エラーが発生しました')
        return null
      }
      return json
    } finally {
      setBusy(false)
    }
  }

  const create = async (requestId?: string) => {
    const r = await post({ action: 'create', ...(requestId ? { requestId } : {}) })
    if (r?.id) router.push(`/booking/dashboard/billing/${r.id}`)
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="max-w-3xl mx-auto">
        <Link href="/booking/dashboard" className="text-sm text-sky-700 hover:underline">
          ← 予約管理へ
        </Link>
        <h1 className="text-2xl font-bold text-gray-800 mt-2 mb-1">🧾 請求書・領収書</h1>
        <p className="text-sm text-gray-600 mb-6">
          貸切利用の請求書と領収書を作ります。追加の費用や控除は、作ったあとの画面で行を足したり、数を増減したりして直せます。
        </p>
        {error && <p className="text-sm text-red-600 mb-4">{error}</p>}

        <section className="bg-white rounded-2xl shadow-sm p-5 mb-6">
          <h2 className="font-bold text-gray-800 mb-1">予約なしで作る</h2>
          <p className="text-xs text-gray-500 mb-3">
            予約システムを通さなかった利用（関連会社への請求など）に使います。宛名と行を自分で入れます。
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void create()}
            className="bg-sky-600 text-white font-semibold px-4 py-2 rounded-lg hover:bg-sky-700 disabled:opacity-50"
          >
            ＋ 新しく作る
          </button>
        </section>

        <section className="bg-white rounded-2xl shadow-sm p-5 mb-6">
          <h2 className="font-bold text-gray-800 mb-1">貸切の予約から作る</h2>
          <p className="text-xs text-gray-500 mb-3">半年前から先の、有効な貸切の予約です。申込時に選ばれたオプションが行に入ります。</p>
          {data && data.requests.length === 0 && <p className="text-sm text-gray-500">貸切の予約はありません</p>}
          <ul className="space-y-2">
            {data?.requests.map((r) => (
              <li key={r.id} className="border border-gray-200 rounded-xl p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-gray-800">
                    <span className="font-semibold">{r.date}</span> {r.companyName ? `${r.companyName}（${r.userName}）` : r.userName}
                  </span>
                  {r.docId ? (
                    <Link href={`/booking/dashboard/billing/${r.docId}`} className="text-sky-700 underline">
                      作成済みを開く
                    </Link>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => void create(r.id)} className="text-sky-700 underline disabled:opacity-50">
                      請求書・領収書を作る
                    </button>
                  )}
                </div>
                {r.optionLines.length > 0 && <p className="text-xs text-gray-600 whitespace-pre-line mt-1">{r.optionLines.join('\n')}</p>}
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="font-bold text-gray-800 mb-3">作成済み（{data?.docs.length ?? 0}件）</h2>
          {data && data.docs.length === 0 && <p className="text-sm text-gray-500">まだありません</p>}
          <ul className="space-y-2">
            {data?.docs.map((d) => (
              <li key={d.id} className="border border-gray-200 rounded-xl p-3 text-sm flex flex-wrap items-center justify-between gap-2">
                <span className="text-gray-800 break-words">
                  <span className={`text-xs px-2 py-0.5 rounded-full mr-2 ${d.paidAt ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                    {d.paidAt ? '入金済み' : '未入金'}
                  </span>
                  {d.toName.split('\n')[0] || '（宛名なし）'} ／ {d.subject} ／ <span className="font-semibold">{yen(d.totalJpy)}</span>
                </span>
                <span className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      if (await post({ action: 'paid', id: d.id, paid: !d.paidAt })) void load()
                    }}
                    className="text-gray-600 underline disabled:opacity-50"
                  >
                    {d.paidAt ? '未入金に戻す' : '入金済みにする'}
                  </button>
                  <Link href={`/booking/dashboard/billing/${d.id}`} className="text-sky-700 underline">
                    開く
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  )
}
