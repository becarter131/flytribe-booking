'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  CANCEL_FEE,
  dateLabel,
  estimate,
  FIRST_BONUS,
  hourLabel,
  POINT_STEP,
  PURPOSES,
  rebateFor,
} from '@/lib/hourly'

// 時間貸し利用の予約ページ（試作）。
// 営業日を選び、1時間の枠ごとに予約する。枠ごとの人数と、今予約したときの見込みを見せる。
// 決済は試作のため行わない（料金とポイントの計算だけ実際に動く）

interface Person {
  first: boolean
  me: boolean
  name: string
  aircraft: string | null
  purpose: string | null
  comment: string | null
}
interface Hour {
  hour: number
  count: number
  closed: boolean
  started: boolean
  full: boolean
  mine: boolean
  people: Person[]
}
interface Day {
  date: string
  theme: string | null
  capacity: number
  watching: boolean
  hours: Hour[]
}
interface MySlot {
  id: string
  date: string
  hour: number
  status: 'active' | 'cancelled' | 'closed'
  price: number
  pointsUsed: number
  fee: number
  refundCash: number
  refundPoints: number
  settled: boolean
  headcount: number | null
  granted: number
  cancellable: boolean
}
interface Ledger {
  amount: number
  kind: string
  note: string | null
  at: string
}
interface Me {
  name: string
  isGraduate: boolean
  tester: boolean
  blocked: boolean
  showProfile: boolean
  nickname: string | null
  aircraft: string | null
  purpose: string | null
  points: number
}
interface Data {
  me: Me | null
  unitPrice: number
  days: Day[]
  mine: MySlot[]
  ledger: Ledger[]
}

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`
const pt = (n: number) => `${n.toLocaleString('ja-JP')}pt`

const LEDGER_LABEL: Record<string, string> = {
  headcount: '人数に応じた還元',
  first: '一番乗りボーナス',
  use: 'ご利用',
  refund: '返還',
  expire: '期限切れ',
  admin: '調整',
}

// 利用規則（仮の文面。確定前に差し替える）
const RULES = [
  '航空法その他の法令と、当飛行場の案内・指示を守って飛行してください。',
  '飲酒したとき、体調がすぐれないときは飛行しないでください。',
  'ほかの方の飛行や練習に対して、求められていない助言や指示はしないでください。',
  'ほかの方の機体・操縦者の近くを飛ばすとき、離着陸するときは、声をかけ合って安全を確かめてください。',
  '機体の故障・墜落・事故による損害は、原因となった方の責任で対応してください。賠償責任保険への加入をお願いします。',
  'ごみはお持ち帰りください。火気の使用は、当飛行場が認めた場所と方法に限ります。',
  '問題となる行動が複数回報告された場合は、以後のご利用をお断りすることがあります。',
]

export default function HourlyPage() {
  const [userId, setUserId] = useState<string | null>(null)
  const [data, setData] = useState<Data | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [date, setDate] = useState<string | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [openHour, setOpenHour] = useState<number | null>(null)
  const [points, setPoints] = useState('0')
  const [show, setShow] = useState(false)
  const [nickname, setNickname] = useState('')
  const [aircraft, setAircraft] = useState('')
  const [purpose, setPurpose] = useState('')
  const [comment, setComment] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null)
  const [ledgerOpen, setLedgerOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [report, setReport] = useState('')
  const [copied, setCopied] = useState(false)

  const fetchData = useCallback(async (uid: string | null): Promise<Data | null> => {
    const res = await fetch(`/api/ft/hourly${uid ? `?userId=${uid}` : ''}`, { cache: 'no-store' })
    return res.ok ? ((await res.json()) as Data) : null
  }, [])

  // 最初の読み込み。リンクの ?date= で日付が指定されていれば、その日を開く
  useEffect(() => {
    let active = true
    const run = async () => {
      const uid = localStorage.getItem('ftUserId')
      const d = await fetchData(uid)
      if (!active) return
      setUserId(uid)
      if (!d) {
        setLoadError(true)
        return
      }
      setData(d)
      const wanted = new URLSearchParams(window.location.search).get('date')
      setDate(d.days.find((x) => x.date === wanted)?.date ?? d.days[0]?.date ?? null)
      if (d.me) {
        setShow(d.me.showProfile)
        setNickname(d.me.nickname ?? '')
        setAircraft(d.me.aircraft ?? '')
        setPurpose(d.me.purpose ?? '')
      }
    }
    void run()
    return () => {
      active = false
    }
  }, [fetchData])

  const reload = async () => {
    const d = await fetchData(userId)
    if (d) setData(d)
  }

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/ft/hourly', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, userId }),
    })
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: res.ok, json }
  }

  const day = useMemo(() => data?.days.find((d) => d.date === date) ?? null, [data, date])
  const unit = data?.unitPrice ?? 0
  const me = data?.me ?? null
  const total = unit * selected.length
  const usePoints = Math.max(0, Math.min(Number(points) || 0, me?.points ?? 0, total))
  const pay = total - usePoints
  const canBook = !!me && me.tester && !me.blocked

  const pickDate = (d: string) => {
    setDate(d)
    setSelected([])
    setOpenHour(null)
    setMessage(null)
  }

  const toggleHour = (h: number) => {
    setMessage(null)
    setSelected((cur) => (cur.includes(h) ? cur.filter((x) => x !== h) : [...cur, h].sort((a, b) => a - b)))
  }

  const book = async () => {
    if (!date || selected.length === 0) return
    if (!agreed) {
      setMessage({ ok: false, text: '利用規則をお読みのうえ、同意にチェックを入れてください' })
      return
    }
    if (pay >= 1 && pay <= 49) {
      setMessage({ ok: false, text: 'お支払いの残りが1〜49円になるポイント数は指定できません' })
      return
    }
    setBusy(true)
    setMessage(null)
    const { ok, json } = await post({
      action: 'book',
      date,
      hours: selected,
      points: usePoints,
      agreed: true,
      showProfile: show,
      nickname,
      aircraft,
      purpose,
      comment,
    })
    setBusy(false)
    if (!ok) {
      setMessage({ ok: false, text: (json.error as string) ?? '予約できませんでした' })
      await reload()
      return
    }
    setSelected([])
    setPoints('0')
    setComment('')
    setMessage({ ok: true, text: `${dateLabel(date)} の ${selected.length}時間を予約しました。確認のメールをお送りしました。` })
    await reload()
  }

  const cancel = async (slot: MySlot) => {
    setBusy(true)
    const { ok, json } = await post({ action: 'cancel', slotIds: [slot.id] })
    setBusy(false)
    setConfirmCancel(null)
    setMessage(
      ok
        ? { ok: true, text: `${dateLabel(slot.date)} ${hourLabel(slot.hour)} をキャンセルしました。` }
        : { ok: false, text: (json.error as string) ?? 'キャンセルできませんでした' }
    )
    await reload()
  }

  const toggleWatch = async () => {
    if (!day) return
    await post({ action: 'watch', date: day.date, on: !day.watching })
    await reload()
  }

  const share = async () => {
    if (!day) return
    const url = `${window.location.origin}/booking/hourly?date=${day.date}`
    const text = `${dateLabel(day.date)} に AICHI AIR BASE で一緒に飛ばしませんか？同じ時間帯の予約が増えるほど、全員にポイントが還元されます。`
    if (navigator.share) {
      try {
        await navigator.share({ title: 'AICHI AIR BASE 時間貸し利用', text, url })
        return
      } catch {
        // 共有をやめたときは、リンクのコピーに切り替える
      }
    }
    await navigator.clipboard.writeText(`${text}\n${url}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  const sendReport = async () => {
    if (report.trim().length < 5) return
    setBusy(true)
    const { ok } = await post({ action: 'report', body: report })
    setBusy(false)
    if (ok) {
      setReport('')
      setReportOpen(false)
      setMessage({ ok: true, text: '報告を受け付けました。内容は管理者だけが確認します。' })
    } else {
      setMessage({ ok: false, text: '送信できませんでした。時間をおいてお試しください' })
    }
  }

  const upcoming = (data?.mine ?? []).filter((s) => s.status === 'active' && !s.settled)
  const past = (data?.mine ?? []).filter((s) => s.status !== 'active' || s.settled).reverse()

  return (
    <main className="min-h-screen bg-sky-50 text-gray-800">
      <p className="bg-amber-100 border-b border-amber-300 text-amber-900 text-sm text-center px-4 py-2">
        ⚠️ この画面は準備中の試作です。予約とポイントは実際に動きますが、ご請求・ご返金は行われません。
      </p>
      <div className="max-w-2xl mx-auto px-4 py-6 space-y-5">
        <header>
          <Link href="/booking" className="text-sm text-sky-700 hover:underline">
            ← 予約システムのトップへ
          </Link>
          <h1 className="text-2xl font-bold text-sky-900 mt-2">時間貸し利用</h1>
          <p className="text-sm text-gray-600 leading-relaxed mt-1">
            1時間単位で予約できます。同じ時間帯の予約が1人増えるごとに、全員に{POINT_STEP}ポイントを還元します。
            <Link href="/price-preview" className="text-sky-700 underline underline-offset-2 ml-1">
              料金のくわしい説明
            </Link>
          </p>
        </header>

        {loadError && <p className="bg-white rounded-2xl shadow-sm p-5 text-sm text-red-700">読み込めませんでした。時間をおいて開き直してください。</p>}
        {!data && !loadError && <p className="text-sm text-gray-500">読み込み中です…</p>}

        {data && (
          <>
            {/* ログイン・ポイント */}
            {me ? (
              <section className="bg-white rounded-2xl shadow-sm p-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm text-gray-600">
                      {me.name} 様{me.isGraduate && <span className="ml-2 text-xs font-semibold text-amber-800 bg-amber-100 rounded-full px-2 py-0.5">🎓 卒業生</span>}
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">1時間 {yen(unit)}（税込）</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-gray-500">保有ポイント</p>
                    <p className="text-2xl font-bold text-sky-800 tabular-nums">{pt(me.points)}</p>
                  </div>
                </div>
                <button type="button" onClick={() => setLedgerOpen((v) => !v)} className="mt-2 text-sm text-sky-700 underline underline-offset-2">
                  {ledgerOpen ? 'ポイントの履歴を閉じる' : 'ポイントの履歴を見る'}
                </button>
                {ledgerOpen && (
                  <ul className="mt-2 divide-y divide-gray-100 text-sm">
                    {data.ledger.length === 0 && <li className="py-2 text-gray-500">まだ履歴はありません。</li>}
                    {data.ledger.map((l, i) => (
                      <li key={i} className="py-2 flex items-center justify-between gap-3">
                        <span>
                          <span className="text-gray-500 text-xs mr-2">{new Date(l.at).toLocaleDateString('ja-JP')}</span>
                          {LEDGER_LABEL[l.kind] ?? l.kind}
                          {l.note && <span className="text-gray-500 text-xs ml-1">（{l.note}）</span>}
                        </span>
                        <span className={`font-semibold tabular-nums ${l.amount < 0 ? 'text-gray-600' : 'text-sky-700'}`}>
                          {l.amount > 0 ? '+' : ''}
                          {pt(l.amount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {!me.tester && (
                  <p className="mt-3 text-sm bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5">
                    時間貸し利用は準備中です。予約の受付開始までお待ちください（予約状況はご覧いただけます）。
                  </p>
                )}
                {me.blocked && (
                  <p className="mt-3 text-sm bg-red-50 border border-red-200 text-red-800 rounded-xl px-3 py-2.5">
                    現在、ご予約を受け付けておりません。お問い合わせください。
                  </p>
                )}
              </section>
            ) : (
              <section className="bg-white rounded-2xl shadow-sm p-5 text-sm">
                <p>予約するには、ログインが必要です。ログインすると、同じ時間帯を予約している方の公開情報も見られます。</p>
                <Link
                  href="/booking/login"
                  onClick={() => sessionStorage.setItem('ftReturnTo', '/booking/hourly')}
                  className="inline-block mt-3 font-semibold text-white bg-sky-600 px-4 py-2 rounded-lg hover:bg-sky-700"
                >
                  ログイン / 新規会員登録
                </Link>
              </section>
            )}

            {message && (
              <p
                role="status"
                className={`text-sm rounded-xl px-4 py-3 border ${
                  message.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {message.text}
              </p>
            )}

            {/* 営業日 */}
            <section className="bg-white rounded-2xl shadow-sm p-5">
              <h2 className="text-lg font-bold text-sky-900">営業日を選ぶ</h2>
              {data.days.length === 0 ? (
                <p className="text-sm text-gray-500 mt-2">現在、予約できる営業日はありません。</p>
              ) : (
                <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {data.days.map((d) => {
                    const people = Math.max(...d.hours.map((h) => h.count), 0)
                    const on = d.date === date
                    return (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => pickDate(d.date)}
                        className={`shrink-0 rounded-xl border px-3 py-2 text-left ${
                          on ? 'bg-sky-700 border-sky-700 text-white' : 'bg-white border-gray-300 hover:border-sky-500'
                        }`}
                      >
                        <span className="block text-sm font-semibold">{dateLabel(d.date)}</span>
                        <span className={`block text-xs ${on ? 'text-sky-100' : 'text-gray-500'}`}>
                          {people > 0 ? `最大 ${people}人` : 'まだ予約なし'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </section>

            {/* 選んだ日の枠 */}
            {day && (
              <section className="bg-white rounded-2xl shadow-sm p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-sky-900">{dateLabel(day.date)}</h2>
                  <div className="flex gap-2">
                    <button type="button" onClick={share} className="text-sm border border-sky-300 text-sky-800 rounded-lg px-3 py-1.5 hover:bg-sky-50">
                      {copied ? '✅ コピーしました' : '📣 この日に誘う'}
                    </button>
                    {me && (
                      <button
                        type="button"
                        onClick={toggleWatch}
                        className={`text-sm rounded-lg px-3 py-1.5 border ${
                          day.watching ? 'bg-amber-100 border-amber-300 text-amber-900' : 'border-gray-300 text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        {day.watching ? '🔔 お知らせ登録中' : '🔔 予約が入ったら知らせる'}
                      </button>
                    )}
                  </div>
                </div>
                {day.theme && <p className="mt-2 text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">🎯 {day.theme}</p>}
                <p className="text-xs text-gray-500 mt-2">時間帯を押して選びます。「実質」は、今の人数のまま確定した場合の、ポイント還元後の金額です。</p>

                <ul className="mt-3 space-y-2">
                  {day.hours.map((h) => {
                    const est = estimate(h.count, unit)
                    const disabled = h.closed || h.started || h.full || h.mine || !canBook
                    const on = selected.includes(h.hour)
                    const state = h.closed ? '中止' : h.started ? '受付終了' : h.mine ? '予約済み' : h.full ? '満員' : null
                    return (
                      <li key={h.hour} className={`rounded-xl border ${on ? 'border-sky-600 bg-sky-50' : 'border-gray-200'} ${h.closed || h.started ? 'opacity-60' : ''}`}>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleHour(h.hour)}
                          aria-pressed={on}
                          className="w-full text-left px-3 py-3 flex items-center gap-3 disabled:cursor-default"
                        >
                          <span
                            aria-hidden
                            className={`shrink-0 w-6 h-6 rounded-md border flex items-center justify-center text-sm ${
                              on ? 'bg-sky-600 border-sky-600 text-white' : disabled ? 'border-gray-200 bg-gray-100' : 'border-gray-400 bg-white'
                            }`}
                          >
                            {on ? '✓' : ''}
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="font-semibold">{hourLabel(h.hour)}</span>
                            <span className="ml-2 text-sm text-gray-600">
                              {h.count > 0 ? `現在 ${h.count}人` : 'まだ予約なし'}
                              {state && <span className="ml-2 text-xs font-semibold bg-gray-200 rounded-full px-2 py-0.5">{state}</span>}
                            </span>
                            {!h.closed && !h.started && !h.mine && (
                              <span className="block text-xs text-gray-600 mt-0.5">
                                {h.count === 0
                                  ? `一番乗りボーナス ${pt(FIRST_BONUS)} → 実質 ${yen(est.net)}`
                                  : `今予約すると ${h.count + 1}人 → 還元 ${pt(est.rebate)}・実質 ${yen(est.net)}`}
                              </span>
                            )}
                            {h.mine && (
                              <span className="block text-xs text-sky-800 mt-0.5">
                                還元の見込み {pt(rebateFor(h.count) + (h.people.find((p) => p.me)?.first ? FIRST_BONUS : 0))}
                              </span>
                            )}
                          </span>
                        </button>
                        {h.count > 0 && me && (
                          <div className="px-3 pb-3">
                            <button
                              type="button"
                              onClick={() => setOpenHour(openHour === h.hour ? null : h.hour)}
                              className="text-xs text-sky-700 underline underline-offset-2"
                            >
                              {openHour === h.hour ? '閉じる' : `予約している ${h.count}人 を見る`}
                            </button>
                            {openHour === h.hour && (
                              <ul className="mt-2 space-y-1.5 text-sm">
                                {h.people.map((p, i) => (
                                  <li key={i} className="bg-gray-50 rounded-lg px-3 py-2">
                                    <span className="font-semibold">{p.me ? `${p.name}（あなた）` : p.name}</span>
                                    {p.first && <span className="ml-2 text-xs">🥇 一番乗り</span>}
                                    {(p.aircraft || p.purpose) && (
                                      <span className="block text-xs text-gray-600 mt-0.5">{[p.aircraft, p.purpose].filter(Boolean).join('／')}</span>
                                    )}
                                    {p.comment && <span className="block text-xs text-gray-700 mt-0.5">💬 {p.comment}</span>}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>

                {/* 予約の入力 */}
                {selected.length > 0 && canBook && (
                  <div className="mt-5 border-t border-gray-200 pt-4 space-y-4">
                    <div className="bg-sky-50 rounded-xl px-4 py-3 text-sm">
                      <p className="font-semibold text-sky-900">
                        {selected.map(hourLabel).join('、')}（{selected.length}時間）
                      </p>
                      <p className="mt-1 tabular-nums">
                        料金 {yen(total)} − ポイント {pt(usePoints)} ＝ <strong>お支払い {yen(pay)}</strong>
                      </p>
                    </div>

                    <label className="block text-sm">
                      <span className="font-semibold">使うポイント</span>
                      <span className="text-gray-500 ml-2">（保有 {pt(me?.points ?? 0)}）</span>
                      <span className="mt-1 flex gap-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={Math.min(me?.points ?? 0, total)}
                          value={points}
                          onChange={(e) => setPoints(e.target.value)}
                          className="w-32 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setPoints(String(Math.min(me?.points ?? 0, total)))}
                          className="text-sm border border-gray-300 rounded-lg px-3 py-2 hover:bg-gray-50"
                        >
                          すべて使う
                        </button>
                      </span>
                    </label>

                    <fieldset className="text-sm space-y-2">
                      <legend className="font-semibold">ほかの会員への表示（任意）</legend>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="mt-1" />
                        <span>ニックネームなどを、ログインしている会員に見せる（見せない場合は「非公開の方」と表示されます）</span>
                      </label>
                      {show && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            value={nickname}
                            onChange={(e) => setNickname(e.target.value)}
                            maxLength={20}
                            placeholder="ニックネーム"
                            className="border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white"
                          />
                          <input
                            value={aircraft}
                            onChange={(e) => setAircraft(e.target.value)}
                            maxLength={40}
                            placeholder="使う機体（例: Mini 4 Pro）"
                            className="border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white"
                          />
                          <select
                            value={purpose}
                            onChange={(e) => setPurpose(e.target.value)}
                            className="border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white"
                          >
                            <option value="">目的（選ばない）</option>
                            {PURPOSES.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                          <input
                            value={comment}
                            onChange={(e) => setComment(e.target.value)}
                            maxLength={80}
                            placeholder="ひとこと（例: ATTI練習の仲間募集）"
                            className="border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white"
                          />
                        </div>
                      )}
                    </fieldset>

                    <div className="text-sm">
                      <button type="button" onClick={() => setRulesOpen((v) => !v)} className="text-sky-700 underline underline-offset-2">
                        {rulesOpen ? '利用規則を閉じる' : '利用規則を読む'}
                      </button>
                      {rulesOpen && (
                        <ol className="mt-2 list-decimal pl-5 space-y-1 text-gray-700 bg-gray-50 rounded-xl px-4 py-3">
                          {RULES.map((r) => (
                            <li key={r}>{r}</li>
                          ))}
                        </ol>
                      )}
                      <label className="flex items-start gap-2 mt-2">
                        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
                        <span>利用規則に同意します</span>
                      </label>
                    </div>

                    <p className="text-xs text-gray-500 leading-relaxed">
                      キャンセルは、ご利用日の3日前の23:59まで承ります（1時間あたり{yen(CANCEL_FEE)}の手数料がかかります）。それ以降のキャンセル・返金はできません。
                    </p>
                    <button
                      type="button"
                      onClick={book}
                      disabled={busy}
                      className="w-full bg-sky-700 text-white font-bold rounded-xl px-4 py-3 hover:bg-sky-800 disabled:opacity-50"
                    >
                      {busy ? '処理中…' : `予約する（${yen(pay)}・試作のため請求なし）`}
                    </button>
                  </div>
                )}
              </section>
            )}

            {/* 自分の予約 */}
            {me && (
              <section className="bg-white rounded-2xl shadow-sm p-5">
                <h2 className="text-lg font-bold text-sky-900">ご予約</h2>
                {upcoming.length === 0 ? (
                  <p className="text-sm text-gray-500 mt-2">これからの予約はありません。</p>
                ) : (
                  <ul className="mt-2 divide-y divide-gray-100">
                    {upcoming.map((s) => (
                      <li key={s.id} className="py-3 text-sm">
                        <div className="flex items-center justify-between gap-3">
                          <span>
                            <span className="font-semibold">
                              {dateLabel(s.date)} {hourLabel(s.hour)}
                            </span>
                            <span className="block text-xs text-gray-500">
                              {yen(s.price)}
                              {s.pointsUsed > 0 && `（うちポイント ${pt(s.pointsUsed)}）`}
                            </span>
                          </span>
                          {s.cancellable ? (
                            <button
                              type="button"
                              onClick={() => setConfirmCancel(confirmCancel === s.id ? null : s.id)}
                              className="shrink-0 text-sm border border-gray-300 rounded-lg px-3 py-1.5 hover:bg-gray-50"
                            >
                              キャンセル
                            </button>
                          ) : (
                            <span className="shrink-0 text-xs text-gray-500">キャンセル期限を過ぎました</span>
                          )}
                        </div>
                        {confirmCancel === s.id && (
                          <div className="mt-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-3">
                            <p>
                              この時間帯をキャンセルします。手数料 {yen(CANCEL_FEE)} を差し引いて、{yen(s.price - CANCEL_FEE)}
                              分を返します。
                            </p>
                            <div className="mt-2 flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => cancel(s)}
                                className="bg-red-600 text-white font-semibold rounded-lg px-3 py-1.5 disabled:opacity-50"
                              >
                                キャンセルする
                              </button>
                              <button type="button" onClick={() => setConfirmCancel(null)} className="border border-gray-300 rounded-lg px-3 py-1.5 bg-white">
                                やめる
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {past.length > 0 && (
                  <>
                    <h3 className="font-semibold text-gray-700 mt-4 text-sm">最近の履歴</h3>
                    <ul className="mt-1 divide-y divide-gray-100 text-sm">
                      {past.map((s) => (
                        <li key={s.id} className="py-2 flex items-center justify-between gap-3">
                          <span>
                            {dateLabel(s.date)} {hourLabel(s.hour)}
                          </span>
                          <span className="text-xs text-gray-600 text-right">
                            {s.status === 'cancelled' && `キャンセル（手数料 ${yen(s.fee)}）`}
                            {s.status === 'closed' && '営業中止（全額返金）'}
                            {s.status === 'active' && s.settled && `${s.headcount}人 → ${pt(s.granted)} 付与`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            )}

            {/* 報告 */}
            {me && (
              <section className="text-sm text-center pb-4">
                <button type="button" onClick={() => setReportOpen((v) => !v)} className="text-gray-500 underline underline-offset-2">
                  困ったこと・気になる行動を報告する
                </button>
                {reportOpen && (
                  <div className="mt-3 bg-white rounded-2xl shadow-sm p-5 text-left">
                    <p className="text-gray-600">内容は管理者だけが確認します。ほかの会員には表示されません。</p>
                    <textarea
                      value={report}
                      onChange={(e) => setReport(e.target.value)}
                      maxLength={1000}
                      rows={4}
                      placeholder="いつ、どのようなことがあったかをお書きください"
                      className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white"
                    />
                    <button
                      type="button"
                      onClick={sendReport}
                      disabled={busy || report.trim().length < 5}
                      className="mt-2 bg-sky-700 text-white font-semibold rounded-lg px-4 py-2 disabled:opacity-50"
                    >
                      送信する
                    </button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </main>
  )
}
