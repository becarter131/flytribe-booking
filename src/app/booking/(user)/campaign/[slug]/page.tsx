'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'

// 無料チケットのキャンペーンの受け取りページ（公式LINEなどから共通のリンクで開く）。
// 会員登録（ログイン）した人に、訓練会に1回使えるチケットを1人1枚発行する

interface Ticket {
  code: string | null
  expiresAt: string | null
  used: boolean
}
interface CampaignInfo {
  name: string
  deadline: string
  open: boolean
  ticketMonths: number
  claimed: Ticket | null
}

// 日本時間の「2026年12月8日」表記
function dateLabel(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number)
    return `${y}年${m}月${d}日`
  }
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`
}

export default function CampaignPage() {
  const { slug } = useParams<{ slug: string }>()
  const [info, setInfo] = useState<CampaignInfo | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null)
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    const userId = localStorage.getItem('ftUserId')
    setLoggedIn(!!userId)
    const res = await fetch(`/api/ft/campaigns/${slug}${userId ? `?userId=${userId}` : ''}`)
    if (res.status === 404) {
      setNotFound(true)
      return
    }
    if (!res.ok) return
    const body: CampaignInfo = await res.json()
    setInfo(body)
    if (body.claimed) setTicket(body.claimed)
  }, [slug])

  useEffect(() => {
    const run = async () => {
      await load()
    }
    void run()
  }, [load])

  // 会員登録・ログインのあと、このページへ戻ってくる
  const rememberReturn = () => {
    try {
      sessionStorage.setItem('ftReturnTo', `/booking/campaign/${slug}`)
    } catch {
      // 保存できない環境では、トップへ戻るだけ
    }
  }

  const claim = async () => {
    const userId = localStorage.getItem('ftUserId')
    if (!userId) return
    setError(null)
    setSubmitting(true)
    try {
      const res = await fetch(`/api/ft/campaigns/${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok) setTicket(body)
      else setError(body.error ?? `エラーが発生しました (${res.status})`)
    } catch (e) {
      setError(`通信エラー: ${String(e)}`)
    }
    setSubmitting(false)
  }

  const copy = async () => {
    if (!ticket?.code) return
    try {
      await navigator.clipboard.writeText(ticket.code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // 非対応環境では何もしない
    }
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-sky-50 to-blue-100 flex items-center justify-center px-4 py-8">
      <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-md text-center">
        {notFound ? (
          <>
            <p className="text-5xl mb-4">🔗</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">このリンクは無効です</h1>
            <p className="text-sm text-gray-600 mb-6">
              リンクが正しいかご確認ください。
            </p>
            <Link href="/booking" className="text-sm text-sky-700 hover:underline">
              AICHI AIR BASE 予約システムのトップへ
            </Link>
          </>
        ) : !info || loggedIn === null ? (
          <p className="text-gray-500">読み込み中...</p>
        ) : ticket ? (
          <>
            <p className="text-5xl mb-4">🎫</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">
              {ticket.used ? 'このチケットは使用済みです' : '無料参加チケットを発行しました'}
            </h1>
            <p className="text-sm text-gray-500 mb-4">{info.name}</p>
            {ticket.code && (
              <div className="bg-sky-50 border-2 border-sky-300 rounded-xl px-4 py-3 flex items-center justify-between gap-2 mb-3">
                <p className="font-mono text-lg font-bold text-sky-800 tracking-wider">{ticket.code}</p>
                <button
                  type="button"
                  onClick={copy}
                  className={`shrink-0 text-xs px-3 py-1.5 rounded-lg border transition-colors ${
                    copied
                      ? 'bg-green-50 text-green-700 border-green-300'
                      : 'text-sky-700 border-sky-300 hover:bg-sky-50'
                  }`}
                >
                  {copied ? '✓ コピー済' : 'コピー'}
                </button>
              </div>
            )}
            <p className="text-xs text-gray-500 mb-6 text-left">
              訓練会に1回（1名分）参加できます。
              {ticket.expiresAt && `有効期限は ${dateLabel(ticket.expiresAt)} です。`}
              予約カレンダーで開催日を選び、このコードを入力してお申し込みください。
              コードはメールでもお送りしています。「マイチケット」でもいつでも確認できます。
            </p>
            <div className="flex flex-col gap-2">
              <Link
                href="/booking/reserve/meetup"
                className="inline-block bg-sky-600 text-white font-semibold px-6 py-3 rounded-lg hover:bg-sky-700"
              >
                訓練会の開催日を見る
              </Link>
              <Link href="/booking/tickets" className="text-sm text-gray-500 hover:text-sky-700 py-1">
                マイチケットを見る
              </Link>
            </div>
          </>
        ) : !info.open ? (
          <>
            <p className="text-5xl mb-4">⌛</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">受け取り期間は終了しました</h1>
            <p className="text-sm text-gray-600 mb-6">
              「{info.name}」の受け取りは {dateLabel(info.deadline)} まででした。
              {loggedIn ? '' : 'すでに受け取った方は、ログインするとチケットを確認できます。'}
            </p>
            <div className="flex flex-col gap-2">
              {!loggedIn && (
                <Link
                  href="/booking/login"
                  onClick={rememberReturn}
                  className="inline-block bg-sky-600 text-white font-semibold px-6 py-3 rounded-lg hover:bg-sky-700"
                >
                  ログイン
                </Link>
              )}
              <Link href="/booking/reserve/meetup" className="text-sm text-sky-700 hover:underline py-1">
                訓練会の開催日を見る
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="text-5xl mb-4">🎁</p>
            <h1 className="text-xl font-bold text-gray-800 mb-2">訓練会 無料参加チケット</h1>
            <p className="text-sm text-gray-500 mb-4">{info.name}</p>
            <ul className="text-sm text-gray-700 text-left bg-sky-50 border border-sky-200 rounded-xl p-4 mb-5 space-y-1 list-disc pl-8">
              <li>AICHI AIR BASE の訓練会に、1回（1名分）無料で参加できます。</li>
              <li>お一人様1枚までです。</li>
              <li>受け取りは {dateLabel(info.deadline)} までです。</li>
              <li>チケットは、受け取った日から{info.ticketMonths}か月間使えます。</li>
            </ul>
            {error && (
              <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4 text-left">
                {error}
              </p>
            )}
            {loggedIn ? (
              <button
                type="button"
                onClick={claim}
                disabled={submitting}
                className="w-full bg-sky-600 text-white font-semibold py-3 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                {submitting ? '発行中...' : 'チケットを受け取る'}
              </button>
            ) : (
              <>
                <p className="text-sm text-gray-600 mb-3 text-left">
                  受け取りには会員登録（無料）が必要です。登録が終わると、このページに戻ります。
                </p>
                <div className="flex flex-col gap-2">
                  <Link
                    href="/booking/register"
                    onClick={rememberReturn}
                    className="inline-block bg-sky-600 text-white font-semibold px-6 py-3 rounded-lg hover:bg-sky-700"
                  >
                    会員登録して受け取る
                  </Link>
                  <Link
                    href="/booking/login"
                    onClick={rememberReturn}
                    className="inline-block border-2 border-sky-600 text-sky-700 font-semibold px-6 py-3 rounded-lg hover:bg-sky-50"
                  >
                    登録済みの方はログイン
                  </Link>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </main>
  )
}
