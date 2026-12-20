'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { dateLabel, DEFAULT_CAPACITY, DEFAULT_END, DEFAULT_START, hourLabel } from '@/lib/hourly'

// 時間貸し利用の管理（管理者用・試作）。
// 認証はダッシュボードと同じ sessionStorage のセッショントークンを使う

interface AdminHour {
  hour: number
  closed: boolean
  names: string[]
  sales: number
}
interface AdminDay {
  date: string
  startHour: number
  endHour: number
  capacity: number
  theme: string | null
  hours: AdminHour[]
}
interface AdminUser {
  id: string
  name: string
  email: string
  nickname: string | null
  isGraduate: boolean
  tester: boolean
  blocked: boolean
  points: number
}
interface Report {
  id: string
  body: string
  handled: boolean
  at: string
  from: string
}
interface Weather {
  date: string
  hour: number
  checked_at: string
  pop: number | null
  precip: number | null
  wind: number | null
  would_close: boolean
  reasons: string | null
}
interface Data {
  today: string
  days: AdminDay[]
  users: AdminUser[]
  reports: Report[]
  weather: Weather[]
}

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`
const input = 'border border-gray-300 rounded-lg px-3 py-2 text-gray-900 bg-white'

export default function HourlyAdminPage() {
  const [token, setToken] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const [data, setData] = useState<Data | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ date: '', startHour: String(DEFAULT_START), endHour: String(DEFAULT_END), capacity: String(DEFAULT_CAPACITY), theme: '' })
  const [closing, setClosing] = useState<{ date: string; hours: number[]; reason: string } | null>(null)

  const fetchData = useCallback(async (t: string): Promise<Data | 'denied' | null> => {
    const res = await fetch('/api/admin/ft/hourly', { headers: { Authorization: `Bearer ${t}` }, cache: 'no-store' })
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
    if (!token) return false
    setBusy(true)
    setMessage(null)
    const res = await fetch('/api/admin/ft/hourly', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => ({}))) as { error?: string; refunded?: number; people?: number }
    setBusy(false)
    if (!res.ok) {
      setMessage({ ok: false, text: json.error ?? '保存できませんでした' })
      return false
    }
    setMessage({ ok: true, text: json.refunded !== undefined ? `${done}（返金 ${json.refunded}枠・${json.people}人に通知）` : done })
    const d = await fetchData(token)
    if (d && d !== 'denied') setData(d)
    return true
  }

  const saveDay = async () => {
    if (!form.date) {
      setMessage({ ok: false, text: '日付を入れてください' })
      return
    }
    const ok = await act(
      {
        action: 'saveDay',
        date: form.date,
        startHour: Number(form.startHour),
        endHour: Number(form.endHour),
        capacity: Number(form.capacity),
        theme: form.theme,
      },
      `${dateLabel(form.date)} を営業日として保存しました`
    )
    if (ok) setForm((f) => ({ ...f, date: '', theme: '' }))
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

  return (
    <main className="min-h-screen bg-gray-50 text-gray-800">
      <div className="max-w-4xl mx-auto px-4 py-6 space-y-5">
        <header>
          <Link href="/booking/dashboard" className="text-sm text-sky-700 hover:underline">
            ← 管理画面へ
          </Link>
          <h1 className="text-2xl font-bold mt-2">時間貸し利用の管理（試作）</h1>
          <p className="text-sm text-gray-600 mt-1">
            利用者の画面:{' '}
            <Link href="/booking/hourly" className="text-sky-700 underline">
              /booking/hourly
            </Link>
            （どこからもリンクしていません。予約できるのは「試作の利用」を許可した会員だけです）
          </p>
        </header>

        {message && (
          <p role="status" className={`text-sm rounded-xl px-4 py-3 border ${message.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-800'}`}>
            {message.text}
          </p>
        )}

        {/* 営業日の登録 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-lg font-bold">営業日の登録・変更</h2>
          <p className="text-xs text-gray-500 mt-1">同じ日付で保存し直すと、時間・定員・催しを変更できます。</p>
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2 text-sm">
            <label className="col-span-2 sm:col-span-1">
              <span className="block text-xs text-gray-500">日付</span>
              <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={`${input} w-full`} />
            </label>
            <label>
              <span className="block text-xs text-gray-500">開始（時）</span>
              <input type="number" min={0} max={23} value={form.startHour} onChange={(e) => setForm({ ...form, startHour: e.target.value })} className={`${input} w-full`} />
            </label>
            <label>
              <span className="block text-xs text-gray-500">終了（時）</span>
              <input type="number" min={1} max={24} value={form.endHour} onChange={(e) => setForm({ ...form, endHour: e.target.value })} className={`${input} w-full`} />
            </label>
            <label>
              <span className="block text-xs text-gray-500">1枠の定員</span>
              <input type="number" min={1} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} className={`${input} w-full`} />
            </label>
            <label className="col-span-2 sm:col-span-1">
              <span className="block text-xs text-gray-500">催し（任意）</span>
              <input value={form.theme} maxLength={40} onChange={(e) => setForm({ ...form, theme: e.target.value })} placeholder="例: 精密着陸チャレンジ" className={`${input} w-full`} />
            </label>
          </div>
          <button type="button" disabled={busy} onClick={saveDay} className="mt-3 bg-sky-700 text-white font-semibold rounded-lg px-4 py-2 disabled:opacity-50">
            保存する
          </button>
        </section>

        {/* 営業日の一覧 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-lg font-bold">営業日と予約</h2>
          {!data || data.days.length === 0 ? (
            <p className="text-sm text-gray-500 mt-2">登録された営業日はありません。</p>
          ) : (
            <div className="mt-3 space-y-4">
              {data.days.map((d) => {
                const past = d.date < data.today
                const total = d.hours.reduce((s, h) => s + h.sales, 0)
                return (
                  <div key={d.date} className={`border border-gray-200 rounded-xl p-4 ${past ? 'opacity-70' : ''}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">
                        {dateLabel(d.date)} {d.startHour}:00〜{d.endHour}:00（定員 {d.capacity}人）
                        {d.theme && <span className="ml-2 text-sm text-amber-800">🎯 {d.theme}</span>}
                      </p>
                      <p className="text-sm text-gray-600">料金の合計 {yen(total)}（税込・還元前）</p>
                    </div>
                    <table className="mt-2 w-full text-sm">
                      <tbody>
                        {d.hours.map((h) => (
                          <tr key={h.hour} className="border-t border-gray-100">
                            <td className="py-1.5 pr-3 whitespace-nowrap">{hourLabel(h.hour)}</td>
                            <td className="py-1.5 pr-3 whitespace-nowrap">{h.closed ? <span className="text-red-700 font-semibold">中止</span> : `${h.names.length}人`}</td>
                            <td className="py-1.5 text-gray-600">{h.names.join('、')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!past && (
                      <div className="mt-3 flex flex-wrap gap-2 text-sm">
                        <button
                          type="button"
                          onClick={() =>
                            setForm({ date: d.date, startHour: String(d.startHour), endHour: String(d.endHour), capacity: String(d.capacity), theme: d.theme ?? '' })
                          }
                          className="border border-gray-300 rounded-lg px-3 py-1.5 hover:bg-gray-50"
                        >
                          変更する
                        </button>
                        <button
                          type="button"
                          onClick={() => setClosing({ date: d.date, hours: d.hours.filter((h) => !h.closed).map((h) => h.hour), reason: '' })}
                          className="border border-red-300 text-red-700 rounded-lg px-3 py-1.5 hover:bg-red-50"
                        >
                          営業を中止（全額返金）
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => act({ action: 'deleteDay', date: d.date }, `${dateLabel(d.date)} を削除しました`)}
                          className="border border-gray-300 rounded-lg px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50"
                        >
                          営業日を削除
                        </button>
                      </div>
                    )}
                    {closing?.date === d.date && (
                      <div className="mt-3 bg-red-50 border border-red-200 rounded-xl p-3 text-sm">
                        <p className="font-semibold text-red-800">中止にする時間帯を選んでください</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {d.hours
                            .filter((h) => !h.closed)
                            .map((h) => {
                              const on = closing.hours.includes(h.hour)
                              return (
                                <label key={h.hour} className={`cursor-pointer border rounded-lg px-2 py-1 ${on ? 'bg-red-600 border-red-600 text-white' : 'bg-white border-gray-300'}`}>
                                  <input
                                    type="checkbox"
                                    className="sr-only"
                                    checked={on}
                                    onChange={() =>
                                      setClosing({ ...closing, hours: on ? closing.hours.filter((x) => x !== h.hour) : [...closing.hours, h.hour] })
                                    }
                                  />
                                  {hourLabel(h.hour)}
                                </label>
                              )
                            })}
                        </div>
                        <input
                          value={closing.reason}
                          maxLength={200}
                          onChange={(e) => setClosing({ ...closing, reason: e.target.value })}
                          placeholder="理由（メールに載せます。例: 雨の予報のため）"
                          className={`${input} w-full mt-2`}
                        />
                        <p className="mt-2 text-red-800">選んだ時間帯の予約者全員に全額を返し、メールで知らせます。元に戻せません。</p>
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            disabled={busy || closing.hours.length === 0}
                            onClick={async () => {
                              const ok = await act({ action: 'close', date: closing.date, hours: closing.hours, reason: closing.reason }, '営業を中止しました')
                              if (ok) setClosing(null)
                            }}
                            className="bg-red-600 text-white font-semibold rounded-lg px-3 py-1.5 disabled:opacity-50"
                          >
                            中止を実行する
                          </button>
                          <button type="button" onClick={() => setClosing(null)} className="border border-gray-300 bg-white rounded-lg px-3 py-1.5">
                            やめる
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* 会員 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-lg font-bold">会員</h2>
          <p className="text-xs text-gray-500 mt-1">卒業生は1時間550円引きになります。「試作の利用」を許可した会員だけが予約できます。「利用停止」にすると予約できなくなります。</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1 pr-3">氏名</th>
                  <th className="py-1 pr-3 text-right">ポイント</th>
                  <th className="py-1 pr-3">卒業生</th>
                  <th className="py-1 pr-3">試作の利用</th>
                  <th className="py-1">利用停止</th>
                </tr>
              </thead>
              <tbody>
                {(data?.users ?? []).map((u) => (
                  <tr key={u.id} className="border-t border-gray-100">
                    <td className="py-2 pr-3">
                      {u.name}
                      {u.nickname && <span className="text-xs text-gray-500 ml-1">（{u.nickname}）</span>}
                      <span className="block text-xs text-gray-500">{u.email}</span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{u.points.toLocaleString('ja-JP')}pt</td>
                    {(
                      [
                        ['isGraduate', u.isGraduate],
                        ['tester', u.tester],
                        ['blocked', u.blocked],
                      ] as const
                    ).map(([key, on]) => (
                      <td key={key} className="py-2 pr-3">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={busy}
                            onChange={() => act({ action: 'userFlags', userId: u.id, [key]: !on }, `${u.name} 様の設定を変更しました`)}
                          />
                          <span className="text-xs text-gray-600">{on ? 'はい' : 'いいえ'}</span>
                        </label>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 報告 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-lg font-bold">会員からの報告</h2>
          {(data?.reports ?? []).length === 0 ? (
            <p className="text-sm text-gray-500 mt-2">報告はありません。</p>
          ) : (
            <ul className="mt-2 divide-y divide-gray-100 text-sm">
              {data!.reports.map((r) => (
                <li key={r.id} className={`py-3 ${r.handled ? 'opacity-60' : ''}`}>
                  <p className="text-xs text-gray-500">
                    {new Date(r.at).toLocaleString('ja-JP')}　{r.from}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap">{r.body}</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act({ action: 'reportHandled', id: r.id, handled: !r.handled }, r.handled ? '未対応に戻しました' : '対応済みにしました')}
                    className="mt-2 text-xs border border-gray-300 rounded-lg px-2 py-1 hover:bg-gray-50"
                  >
                    {r.handled ? '未対応に戻す' : '対応済みにする'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 天気の判定 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-lg font-bold">天気の判定の記録（試運転）</h2>
          <p className="text-xs text-gray-500 mt-1">
            営業日の前日17時に、枠ごとに予報を記録します。基準: 降水確率50%以上／降水量1mm以上／雨・雪・雷雨／風速5m/s以上。試運転中は自動では中止しません。
          </p>
          {(data?.weather ?? []).length === 0 ? (
            <p className="text-sm text-gray-500 mt-2">まだ記録はありません。</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-gray-500">
                    <th className="py-1 pr-3">日付</th>
                    <th className="py-1 pr-3">時間帯</th>
                    <th className="py-1 pr-3 text-right">降水確率</th>
                    <th className="py-1 pr-3 text-right">降水量</th>
                    <th className="py-1 pr-3 text-right">風速</th>
                    <th className="py-1">判定</th>
                  </tr>
                </thead>
                <tbody>
                  {data!.weather.map((w) => (
                    <tr key={`${w.date}-${w.hour}`} className="border-t border-gray-100">
                      <td className="py-1.5 pr-3 whitespace-nowrap">{dateLabel(w.date)}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{hourLabel(w.hour)}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{w.pop ?? '-'}%</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{w.precip ?? '-'}mm</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{w.wind ?? '-'}m/s</td>
                      <td className={`py-1.5 ${w.would_close ? 'text-red-700 font-semibold' : ''}`}>{w.would_close ? `中止の基準（${w.reasons}）` : (w.reasons ?? '営業')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
