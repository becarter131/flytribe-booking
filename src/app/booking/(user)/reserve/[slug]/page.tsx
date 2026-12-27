'use client'

import { useCallback, useEffect, useState } from 'react'
import { CHARTER_OPTIONS, optionRows, rowsTotal, type CharterOptions } from '@/lib/charter'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import type { FtDateState } from '@/lib/ft'

interface DayInfo {
  count: number
  state: FtDateState
}

interface ActivityInfo {
  id: string
  slug: string
  name: string
  description: string | null
  minParticipants: number
  maxParticipants: number | null
}

// 訓練会の開催日（当社が登録した日だけ参加申込できる）
interface SessionInfo {
  date: string
  theme: string
  startTime: string | null
  endTime: string | null
  description: string | null
  minParticipants: number
  maxParticipants: number
  parts: PartInfo[]
}
// 開催日の中の「部」（午前の部・午後の部など）。部があるときは、申込で参加する部を選ぶ
interface PartInfo {
  id: string
  name: string
  startTime: string | null
  endTime: string | null
  target: string | null
  capacity: number
  count: number
}

interface MyRequest {
  id: string
  date: string
  theme?: string | null
  parts?: string[]
  partySize: number
  status: 'active' | 'cancelled' | 'rejected'
  confirmed: boolean
  couponCodes: string[]
}

const REQUEST_STATUS_LABEL: Record<MyRequest['status'], string> = {
  active: '受付中',
  cancelled: 'キャンセル済み',
  rejected: '受付停止（チケットは再利用可）',
}

const STATE_STYLE: Record<FtDateState, string> = {
  blank: 'bg-white hover:bg-sky-50 text-gray-700',
  tentative: 'bg-yellow-200 hover:bg-yellow-300 text-yellow-900',
  confirmed: 'bg-green-300 hover:bg-green-400 text-green-900',
  rejected: 'bg-red-200 text-red-800 cursor-not-allowed',
  occupied: 'bg-gray-300 text-gray-500 cursor-not-allowed',
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

// 説明文の中の URL を、押せるリンクにして返す
function linkify(text: string) {
  return text.split(/(https?:\/\/[^\s　]+)/g).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sky-700 underline break-all"
      >
        {part}
      </a>
    ) : (
      part
    )
  )
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function ReserveCalendarPage() {
  const { slug } = useParams<{ locale: string; slug: string }>()
  const router = useRouter()
  // 貸切業務利用は会社単位で数えるため単位を「社」にする
  const unit = slug === 'charter' ? '社' : '名'
  // 訓練会は、開催日だけ申し込める（それ以外の日は ✕）
  const isSession = slug === 'meetup'

  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [activity, setActivity] = useState<ActivityInfo | null>(null)
  const [days, setDays] = useState<Record<string, Record<string, DayInfo>>>({})
  const [sessions, setSessions] = useState<Record<string, SessionInfo>>({})
  // 開催内容のポップアップを開いている日
  const [popup, setPopup] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [partySize, setPartySize] = useState(1)
  // 訓練会: 参加する部
  const [partIds, setPartIds] = useState<string[]>([])
  // 人数分のチケットコード（人数変更で入力欄の数が変わる）
  const [couponCodes, setCouponCodes] = useState<string[]>([''])
  // 貸切のオプション（数量）と、別途見積りの相談
  const [opts, setOpts] = useState<CharterOptions>({})
  const [submitting, setSubmitting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [apiError, setApiError] = useState<string | null>(null)
  const [myRequests, setMyRequests] = useState<MyRequest[]>([])
  // 申込前の同意ポップアップ
  const [showConsent, setShowConsent] = useState(false)

  const fetchMonth = useCallback(async () => {
    const res = await fetch(`/api/ft/calendar?year=${year}&month=${month}`)
    if (!res.ok) return
    const body = await res.json()
    const act = (body.activities as ActivityInfo[]).find((a) => a.slug === slug)
    setActivity(act ?? null)
    setDays(body.days ?? {})
    setSessions(body.sessions ?? {})
  }, [year, month, slug])

  const fetchMine = useCallback(async () => {
    const userId = localStorage.getItem('ftUserId')
    if (!userId) return
    const res = await fetch(`/api/ft/mine?userId=${userId}&activitySlug=${slug}`)
    if (!res.ok) return
    const body = await res.json()
    setMyRequests(body.requests ?? [])
  }, [slug])

  useEffect(() => {
    const load = async () => {
      await fetchMonth()
      await fetchMine()
    }
    void load()
  }, [fetchMonth, fetchMine])

  const prevMonth = () => {
    if (month === 1) {
      setYear((y) => y - 1)
      setMonth(12)
    } else {
      setMonth((m) => m - 1)
    }
    setSelected(null)
  }
  const nextMonth = () => {
    if (month === 12) {
      setYear((y) => y + 1)
      setMonth(1)
    } else {
      setMonth((m) => m + 1)
    }
    setSelected(null)
  }

  // 申込ボタン: 入力チェックを通ったら同意ポップアップを表示する
  const submitRequest = () => {
    if (!selected) return
    setApiError(null)
    setMessage(null)
    const userId = localStorage.getItem('ftUserId')
    if (!userId) {
      router.push('/booking/login')
      return
    }
    if (isSession && (sessions[selected]?.parts.length ?? 0) > 0 && partIds.length === 0) {
      setApiError('参加する部を選んでください')
      return
    }
    const codes = couponCodes.map((c) => c.trim())
    if (codes.length !== partySize || codes.some((c) => !c)) {
      setApiError(
        '人数分のチケットコードをすべて入力してください（チケットはショップで購入できます）'
      )
      return
    }
    setShowConsent(true)
  }

  // 同意ポップアップの「同意して申し込む」で実際に送信する
  const doSubmit = async () => {
    if (!selected) return
    setShowConsent(false)
    const userId = localStorage.getItem('ftUserId')
    if (!userId) return
    const codes = couponCodes.map((c) => c.trim())
    setSubmitting(true)
    try {
      const res = await fetch('/api/ft/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          activitySlug: slug,
          userId,
          date: selected,
          partySize,
          couponCodes: codes,
          ...(partIds.length > 0 ? { partIds } : {}),
          ...(slug === 'charter' ? { options: opts } : {}),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setApiError(body.error ?? `エラーが発生しました (${res.status})`)
      } else {
        setMessage(
          body.state === 'confirmed'
            ? `🎉 ${selected} の利用が確定しました！`
            : `✅ ${selected} で予約申込を受け付けました（現在 ${body.count} ${unit}）。` +
                ((body.minParticipants ?? 1) > 1
                  ? `最低催行人数（${body.minParticipants}${unit}）に達し、管理者が承認すると確定します`
                  : '管理者が承認すると確定します')
        )
        setSelected(null)
        setPartIds([])
        setOpts({})
        setCouponCodes(Array.from({ length: partySize }, () => ''))
        fetchMonth()
        fetchMine()
      }
    } catch (e) {
      setApiError(`通信エラー: ${String(e)}`)
    }
    setSubmitting(false)
  }

  const cancelRequest = async (requestId: string) => {
    const userId = localStorage.getItem('ftUserId')
    if (!userId) return
    if (!confirm('この予約リクエストをキャンセルしますか？')) return
    const res = await fetch('/api/ft/requests/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, userId }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      setApiError(body.error ?? `エラーが発生しました (${res.status})`)
    } else {
      setMessage('キャンセルしました')
    }
    fetchMonth()
    fetchMine()
  }

  // カレンダーグリッド
  const first = new Date(year, month - 1, 1)
  const daysInMonth = new Date(year, month, 0).getDate()
  const leadingBlanks = first.getDay()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  // 選択中・ポップアップ中の開催日
  const selectedSession = isSession && selected ? sessions[selected] : undefined
  const popupSession = popup ? sessions[popup] : undefined
  const popupCount = popup ? (days[popup]?.[slug]?.count ?? 0) : 0
  const isFull = (session: SessionInfo, count: number) =>
    session.parts.length > 0
      ? session.parts.every((p) => p.count >= p.capacity)
      : count >= session.maxParticipants
  const popupFull = popupSession ? isFull(popupSession, popupCount) : false
  // 1日の時間が未入力で部に時間があれば、最初の開始〜最後の終了を出す
  const timeOf = (s: SessionInfo) => {
    if (s.startTime || s.endTime) return `${s.startTime ?? ''}〜${s.endTime ?? ''}`
    const starts = s.parts.map((p) => p.startTime).filter((t): t is string => !!t).sort()
    const ends = s.parts.map((p) => p.endTime).filter((t): t is string => !!t).sort()
    if (starts.length === 0 && ends.length === 0) return null
    return `${starts[0] ?? ''}〜${ends[ends.length - 1] ?? ''}`
  }
  // 人数の選択肢の上限（訓練会は残り枠まで）
  const selectedParts = selectedSession ? selectedSession.parts.filter((p) => partIds.includes(p.id)) : []
  const maxParty = selectedSession
    ? Math.max(
        1,
        selectedSession.parts.length > 0
          ? // 部がある回は、選んだ部の残り枠のうち少ないほうまで
            Math.min(30, ...selectedParts.map((p) => p.capacity - p.count))
          : selectedSession.maxParticipants - (days[selected!]?.[slug]?.count ?? 0)
      )
    : (activity?.maxParticipants ?? 10)
  // 部を選び直したとき、人数が残り枠を超えていたら残り枠に合わせる
  const togglePart = (id: string) => {
    if (!selectedSession) return
    const next = partIds.includes(id) ? partIds.filter((p) => p !== id) : [...partIds, id]
    setPartIds(next)
    const limit = Math.max(
      1,
      Math.min(30, ...selectedSession.parts.filter((p) => next.includes(p.id)).map((p) => p.capacity - p.count))
    )
    if (partySize > limit) {
      setPartySize(limit)
      setCouponCodes((prev) => prev.slice(0, limit))
    }
  }

  const cells: (Date | null)[] = [
    ...Array.from({ length: leadingBlanks }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(year, month - 1, i + 1)),
  ]

  return (
    <main className="min-h-screen bg-gradient-to-br from-sky-50 to-blue-100 px-4 py-8">
      <div className="max-w-2xl mx-auto">
        <Link href="/booking" className="text-sm text-gray-500 hover:text-sky-700">
          ← 利用区分の選択に戻る
        </Link>
        <h1 className="text-2xl font-bold text-gray-800 mt-4 mb-1">
          {activity?.name ?? '読み込み中...'}
        </h1>
        {activity && isSession && (
          <p className="text-sm text-gray-500 mb-4">
            株式会社フライトライブが日程とテーマを決めて開催します。テーマの付いた日を押すと、内容を確認して参加を申し込めます。
            お申し込み後、管理者の承認をもって参加確定となります。
          </p>
        )}
        {activity && !isSession && (
          <p className="text-sm text-gray-500 mb-4">
            {activity.minParticipants > 1
              ? `予約申込後、最低催行人数に達し、管理者の承認をもって予約確定となります（最低催行人数 ${activity.minParticipants}${unit}${activity.maxParticipants ? `・定員 ${activity.maxParticipants}${unit}` : ''}）`
              : '予約申込後、管理者の承認をもって予約確定となります'}
          </p>
        )}

        {/* 凡例 */}
        {isSession && (
          <div className="flex flex-wrap gap-3 text-xs text-gray-600 mb-3">
            <span className="flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-sky-100 border border-sky-300 inline-block" />
              開催日（申込受付中）
            </span>
            <span className="flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-yellow-200 inline-block" />
              申込あり
            </span>
            <span className="flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-green-300 inline-block" />
              開催決定
            </span>
            <span className="flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-red-200 inline-block" />
              受付停止
            </span>
            <span className="flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-gray-100 border border-gray-200 inline-block" />
              ✕ 開催なし
            </span>
          </div>
        )}
        <div className={`flex flex-wrap gap-3 text-xs text-gray-600 mb-3 ${isSession ? 'hidden' : ''}`}>
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-white border border-gray-300 inline-block" />
            空き
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-yellow-200 inline-block" />
            仮予約
          </span>
          {slug !== 'charter' && (
            <span className="flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-green-300 inline-block" />
              確定
            </span>
          )}
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-gray-300 inline-block" />
            {slug === 'charter' ? '埋まり（確定済み・他区分で確定）' : '埋まり（他区分で確定）'}
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-red-200 inline-block" />
            受付停止
          </span>
        </div>

        {/* カレンダー */}
        <div className="bg-white rounded-2xl shadow-md p-4 mb-4">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={prevMonth}
              className="text-gray-500 hover:text-sky-700 px-3 py-1 rounded hover:bg-sky-50"
            >
              ←
            </button>
            <p className="font-bold text-gray-800">
              {year}年 {month}月
            </p>
            <button
              type="button"
              onClick={nextMonth}
              className="text-gray-500 hover:text-sky-700 px-3 py-1 rounded hover:bg-sky-50"
            >
              →
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-xs text-gray-400 mb-1">
            {WEEKDAYS.map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((d, i) => {
              if (!d) return <div key={`b${i}`} />
              const key = ymd(d)
              const info = days[key]?.[slug]
              const state: FtDateState = info?.state ?? 'blank'
              // 貸切業務は1日1社のため、確定済みの日は「埋まり」と同じグレー表示にする
              const displayState: FtDateState =
                slug === 'charter' && state === 'confirmed' ? 'occupied' : state
              const isPast = d < today
              const clickable =
                !isPast && displayState !== 'rejected' && displayState !== 'occupied'
              // 訓練会: 開催日だけ押せる。押すと開催内容のポップアップが開く
              if (isSession) {
                const session = sessions[key]
                const open = !!session && clickable
                const full = !!session && isFull(session, info?.count ?? 0)
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!open}
                    onClick={() => {
                      setPopup(key)
                      setMessage(null)
                      setApiError(null)
                    }}
                    className={`aspect-square rounded-lg border text-sm flex flex-col items-center justify-center overflow-hidden px-0.5 transition-colors ${
                      !session || isPast
                        ? 'bg-gray-100 text-gray-300 border-gray-100 cursor-not-allowed'
                        : displayState === 'blank'
                          ? 'bg-sky-100 hover:bg-sky-200 text-sky-900 border-sky-300'
                          : STATE_STYLE[displayState] + ' border-gray-200'
                    } ${selected === key ? 'ring-2 ring-sky-500' : ''}`}
                  >
                    <span className="font-medium leading-tight">{d.getDate()}</span>
                    {session ? (
                      <>
                        <span className="text-[9px] leading-tight font-semibold line-clamp-2 break-all">
                          {session.theme}
                        </span>
                        {!isPast && (
                          <span className="text-[9px] leading-none mt-0.5">
                            {displayState === 'rejected'
                              ? '停止'
                              : displayState === 'occupied'
                                ? '埋'
                                : full
                                  ? '満員'
                                  : session.parts.length > 0
                                    ? `${info?.count ?? 0}名`
                                    : `${info?.count ?? 0}/${session.maxParticipants}`}
                          </span>
                        )}
                      </>
                    ) : (
                      !isPast && <span className="text-[10px] leading-none mt-0.5">✕</span>
                    )}
                  </button>
                )
              }
              return (
                <button
                  key={key}
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    setSelected(key)
                    setMessage(null)
                    setApiError(null)
                  }}
                  className={`aspect-square rounded-lg border text-sm flex flex-col items-center justify-center transition-colors ${
                    isPast
                      ? 'bg-gray-100 text-gray-300 border-gray-100 cursor-not-allowed'
                      : STATE_STYLE[displayState] + ' border-gray-200'
                  } ${selected === key ? 'ring-2 ring-sky-500' : ''}`}
                >
                  <span className="font-medium">{d.getDate()}</span>
                  {info && info.count > 0 && displayState !== 'occupied' && (
                    <span className="text-[10px] leading-none mt-0.5">
                      {info.count}
                      {activity && activity.minParticipants > 1
                        ? `/${activity.minParticipants}`
                        : unit}
                    </span>
                  )}
                  {displayState === 'occupied' && (
                    <span className="text-[10px] leading-none mt-0.5">埋</span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {message && (
          <p className="text-green-700 text-sm bg-green-50 border border-green-200 rounded-lg px-3 py-2 mb-4">
            {message}
          </p>
        )}
        {apiError && (
          <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">
            {apiError}
          </p>
        )}

        {/* 予約フォーム */}
        {selected && (
          <div className="bg-white rounded-2xl shadow-md p-5 mb-4">
            <h2 className="font-semibold text-gray-800 mb-3">
              <span className="text-sky-700">{selected}</span>{' '}
              {selectedSession ? `「${selectedSession.theme}」に参加を申し込む` : 'で予約する'}
            </h2>
            {selectedSession && selectedSession.parts.length > 0 && (
              <div className="mb-3">
                <p className="block text-sm text-gray-600 mb-1">
                  参加する部（複数選べます。いくつ選んでもチケットは1名1枚です）
                </p>
                <div className="space-y-2">
                  {selectedSession.parts.map((p) => {
                    const left = p.capacity - p.count
                    const checked = partIds.includes(p.id)
                    return (
                      <label
                        key={p.id}
                        className={`flex items-start gap-3 border rounded-lg px-3 py-2 ${
                          left <= 0
                            ? 'bg-gray-100 border-gray-200 text-gray-400 cursor-not-allowed'
                            : checked
                              ? 'bg-sky-50 border-sky-400 cursor-pointer'
                              : 'border-gray-300 cursor-pointer hover:bg-sky-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={checked}
                          disabled={left <= 0}
                          onChange={() => togglePart(p.id)}
                        />
                        <span className="text-sm">
                          <span className="font-semibold text-gray-800">{p.name}</span>
                          {(p.startTime || p.endTime) && (
                            <span className="ml-2 text-gray-600">
                              {p.startTime ?? ''}〜{p.endTime ?? ''}
                            </span>
                          )}
                          <span className="ml-2 text-xs text-gray-500">
                            {left <= 0 ? '満員' : `残り ${left}名`}
                          </span>
                          {p.target && <span className="block text-xs text-gray-600 mt-0.5">{p.target}</span>}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="mb-3">
              <label className="block text-sm text-gray-600 mb-1">
                {slug === 'charter' ? '社数' : '人数'}
              </label>
              {slug === 'charter' ? (
                // 貸切業務利用は1社のみ
                <p className="border border-gray-200 bg-gray-50 rounded-lg px-3 py-2 text-gray-700 inline-block">
                  1社（貸切）
                </p>
              ) : (
                <select
                  value={partySize}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    setPartySize(n)
                    // 入力済みのコードを保ったまま入力欄の数を人数に合わせる
                    setCouponCodes((prev) =>
                      Array.from({ length: n }, (_, i) => prev[i] ?? '')
                    )
                  }}
                  className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  {Array.from({ length: maxParty }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                      {unit}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="mb-3">
              <label className="block text-sm text-gray-600 mb-1">
                チケットコード（{slug === 'charter' ? '必須' : '人数分すべて必須'}）
              </label>
              <div className="space-y-2">
                {couponCodes.map((code, i) => (
                  <div key={i} className="flex items-center gap-2">
                    {couponCodes.length > 1 && (
                      <span className="text-xs text-gray-400 w-10 shrink-0">
                        {i + 1}
                        {unit}目
                      </span>
                    )}
                    <input
                      type="text"
                      required
                      value={code}
                      onChange={(e) => {
                        const v = e.target.value
                        setCouponCodes((prev) => prev.map((p, j) => (j === i ? v : p)))
                      }}
                      placeholder="例: ab12cd34"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </div>
                ))}
              </div>
            </div>
            {slug === 'charter' && (
              <div className="mb-4 border border-gray-200 rounded-xl p-3">
                <p className="text-sm font-semibold text-gray-700">オプション（任意・税込）</p>
                <p className="text-xs text-gray-500 mb-2">
                  貸切利用券とは別に、ご利用後に請求書でご請求します。プレハブは貸切利用に含まれます。
                </p>
                <div className="space-y-2">
                  {CHARTER_OPTIONS.map((d) => {
                    const n = opts[d.key] ?? 0
                    const set = (v: number) => setOpts((p) => ({ ...p, [d.key]: Math.max(0, Math.min(d.max, v)) }))
                    const step = (delta: number) => setOpts((p) => ({ ...p, [d.key]: Math.max(0, Math.min(d.max, (p[d.key] ?? 0) + delta)) }))
                    return (
                      <div key={d.key} className="flex items-center justify-between gap-2 text-sm">
                        <span className="text-gray-700">
                          {d.label}
                          <span className="block text-xs text-gray-500">
                            +{d.unitJpy.toLocaleString('ja-JP')}円 / {d.unitLabel}
                          </span>
                        </span>
                        {d.max === 1 ? (
                          <label className="flex items-center gap-1 shrink-0 text-gray-700">
                            <input type="checkbox" checked={n > 0} onChange={(e) => set(e.target.checked ? 1 : 0)} className="w-4 h-4" />
                            利用する
                          </label>
                        ) : (
                          <span className="flex items-center gap-1 shrink-0">
                            <button type="button" aria-label={`${d.label}を1つ減らす`} onClick={() => step(-1)} className="w-8 h-8 border border-gray-300 rounded-lg text-gray-700">
                              −
                            </button>
                            <input
                              inputMode="numeric"
                              aria-label={`${d.label}の数`}
                              value={n}
                              onChange={(e) => set(Number(e.target.value.replace(/[^0-9]/g, '')) || 0)}
                              className="w-12 h-8 border border-gray-300 rounded-lg text-center"
                            />
                            <button type="button" aria-label={`${d.label}を1つ増やす`} onClick={() => step(1)} className="w-8 h-8 border border-gray-300 rounded-lg text-gray-700">
                              ＋
                            </button>
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
                <label className="block text-sm text-gray-700 mt-3 mb-1">
                  機体レンタル・講師派遣などのご相談（別途お見積り）
                </label>
                <textarea
                  value={opts.other ?? ''}
                  onChange={(e) => setOpts((p) => ({ ...p, other: e.target.value }))}
                  maxLength={500}
                  rows={2}
                  placeholder="ご希望があればご記入ください"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                <p className="text-sm text-gray-800 mt-2">
                  オプションの合計: <span className="font-semibold">{rowsTotal(optionRows(opts)).toLocaleString('ja-JP')}円</span>
                  <span className="text-xs text-gray-500">（税込・別途見積りを除く）</span>
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={submitRequest}
              disabled={submitting}
              className="w-full bg-sky-600 text-white py-2.5 rounded-lg font-semibold hover:bg-sky-700 disabled:opacity-50"
            >
              {submitting ? '送信中...' : '予約リクエストを送る'}
            </button>
          </div>
        )}

        {/* 自分の予約 */}
        {myRequests.length > 0 && (
          <div className="bg-white rounded-2xl shadow-md p-5">
            <h2 className="font-semibold text-gray-800 mb-3">あなたの予約</h2>
            <ul className="space-y-2">
              {myRequests.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between text-sm border border-gray-200 rounded-lg px-3 py-2"
                >
                  <span className="text-gray-700">
                    {r.date}
                    {r.theme && `「${r.theme}」`}
                    {r.parts && r.parts.length > 0 && `（${r.parts.join('・')}）`} · {r.partySize}
                    {unit} ·{' '}
                    {r.confirmed
                      ? '予約確定済（キャンセル不可）'
                      : (REQUEST_STATUS_LABEL[r.status] ?? r.status)}
                    {r.couponCodes.length > 0 && (
                      <span className="font-mono text-xs text-sky-600 ml-1">
                        ({r.couponCodes.join(', ')})
                      </span>
                    )}
                  </span>
                  {r.status === 'active' && !r.confirmed && (
                    <button
                      type="button"
                      onClick={() => cancelRequest(r.id)}
                      className="text-xs text-red-500 hover:text-red-700 underline shrink-0"
                    >
                      キャンセル
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* 訓練会の開催内容のポップアップ */}
      {popup && popupSession && (
        <div
          className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center px-4"
          onClick={() => setPopup(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-md max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-sm text-gray-500">{popup}</p>
            <h2 className="text-xl font-bold text-gray-800 mt-1">{popupSession.theme}</h2>
            <dl className="text-sm border border-sky-200 rounded-xl overflow-hidden mt-4">
              {[
                ['時間', timeOf(popupSession) ?? '後日ご案内します'],
                [
                  '申込状況',
                  popupSession.parts.length > 0
                    ? `${popupCount}名`
                    : `${popupCount}名 / 定員 ${popupSession.maxParticipants}名`,
                ],
                [
                  '開催の条件',
                  popupSession.minParticipants > 1
                    ? `${popupSession.minParticipants}名以上のお申し込みで開催します`
                    : '1名から開催します',
                ],
              ].map(([k, v]) => (
                <div key={k} className="flex border-b border-sky-100 last:border-b-0">
                  <dt className="w-24 shrink-0 bg-sky-50 text-gray-600 px-3 py-2">{k}</dt>
                  <dd className="px-3 py-2 text-gray-800">{v}</dd>
                </div>
              ))}
            </dl>
            {popupSession.parts.length > 0 && (
              <div className="mt-4 space-y-2">
                <p className="text-sm font-semibold text-gray-700">
                  当日の構成（お申し込みのときに、参加する部を選べます）
                </p>
                {popupSession.parts.map((p) => (
                  <div key={p.id} className="border border-sky-200 rounded-xl px-4 py-3">
                    <p className="font-bold text-gray-800">
                      {p.name}
                      {(p.startTime || p.endTime) && (
                        <span className="ml-2 font-normal text-sky-700">
                          {p.startTime ?? ''}〜{p.endTime ?? ''}
                        </span>
                      )}
                    </p>
                    {p.target && <p className="text-sm text-gray-700 mt-1">{p.target}</p>}
                    <p className="text-xs text-gray-500 mt-1">
                      {p.count >= p.capacity
                        ? '満員'
                        : `申込 ${p.count}名 / 定員 ${p.capacity}名`}
                    </p>
                  </div>
                ))}
              </div>
            )}
            {popupSession.description && (
              <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap bg-gray-50 border border-gray-200 rounded-lg p-4 mt-4">
                {linkify(popupSession.description)}
              </p>
            )}
            {days[popup]?.[slug]?.state === 'confirmed' && (
              <p className="text-sm text-green-700 font-semibold mt-3">
                この回は開催が決定しています。
              </p>
            )}
            <div className="flex gap-3 mt-5">
              <button
                type="button"
                onClick={() => setPopup(null)}
                className="flex-1 border border-gray-300 text-gray-600 py-2.5 rounded-lg font-semibold hover:bg-gray-50"
              >
                閉じる
              </button>
              <button
                type="button"
                disabled={popupFull}
                onClick={() => {
                  setSelected(popup)
                  // 空きのある部が1つだけなら、最初から選んでおく
                  setPartIds(
                    popupSession.parts.filter((p) => p.count < p.capacity).length === 1
                      ? popupSession.parts.filter((p) => p.count < p.capacity).map((p) => p.id)
                      : []
                  )
                  setPartySize(1)
                  setCouponCodes([''])
                  setPopup(null)
                }}
                className="flex-1 bg-sky-600 text-white py-2.5 rounded-lg font-semibold hover:bg-sky-700 disabled:opacity-50"
              >
                {popupFull ? '満員です' : 'この回に申し込む'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 申込前の同意ポップアップ */}
      {showConsent && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center px-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-md">
            <h2 className="text-lg font-bold text-gray-800 mb-3">お申し込み前にご確認ください</h2>
            <p className="text-sm text-gray-700 leading-relaxed bg-gray-50 border border-gray-200 rounded-lg p-4 mb-5">
              予約は、お申し込み後、管理者の承認をもって確定します。予約確定後に利用者都合でキャンセルされた場合、チケットは返還されません。天候不良または事業者都合により利用できない場合は、使用予定のチケットを返還いたします。
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowConsent(false)}
                className="flex-1 border border-gray-300 text-gray-600 py-2.5 rounded-lg font-semibold hover:bg-gray-50"
              >
                戻る
              </button>
              <button
                type="button"
                onClick={doSubmit}
                disabled={submitting}
                className="flex-1 bg-sky-600 text-white py-2.5 rounded-lg font-semibold hover:bg-sky-700 disabled:opacity-50"
              >
                同意して申し込む
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
