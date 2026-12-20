'use client'

import { Fragment, useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'

// 経営方針（オーナー専用）。本文はデータベースから読む。
// 見出し・箇条書き・表・太字だけの簡単な記法（Markdown の一部）で書かれている

interface Data {
  body: string
  updatedAt: string | null
  history: { at: string; note: string }[]
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' })

function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <strong key={i} className="font-semibold text-gray-900">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    )
  )
}

interface Item {
  text: string
  children: string[]
}

function render(body: string): ReactNode[] {
  const lines = body.split('\n')
  const out: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const key = out.length
    if (!line.trim()) {
      i++
    } else if (line.startsWith('# ')) {
      out.push(
        <h2 key={key} className="text-xl font-bold text-gray-900 mt-10 mb-3 pb-2 border-b border-gray-200">
          {line.slice(2)}
        </h2>
      )
      i++
    } else if (line.startsWith('## ')) {
      out.push(
        <h3 key={key} className="text-lg font-bold text-gray-800 mt-7 mb-2">
          {line.slice(3)}
        </h3>
      )
      i++
    } else if (line.startsWith('### ')) {
      out.push(
        <h4 key={key} className="font-bold text-sky-800 mt-5 mb-1">
          {line.slice(4)}
        </h4>
      )
      i++
    } else if (line.startsWith('|')) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].startsWith('|')) {
        const cells = lines[i].split('|').slice(1, -1).map((c) => c.trim())
        if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells)
        i++
      }
      out.push(
        <div key={key} className="overflow-x-auto my-3">
          <table className="text-sm border-collapse w-full">
            <thead>
              <tr>
                {rows[0].map((c, j) => (
                  <th key={j} className="border border-gray-200 bg-gray-50 px-3 py-1.5 text-left font-semibold text-gray-700">
                    {inline(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(1).map((r, k) => (
                <tr key={k}>
                  {r.map((c, j) => (
                    <td key={j} className="border border-gray-200 px-3 py-1.5 align-top">
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    } else if (/^(- |\d+\. )/.test(line)) {
      const ordered = /^\d+\. /.test(line)
      const items: Item[] = []
      while (i < lines.length && /^(- |\d+\. |\s+- )/.test(lines[i])) {
        const l = lines[i]
        if (/^\s+- /.test(l)) items[items.length - 1]?.children.push(l.replace(/^\s+- /, ''))
        else items.push({ text: l.replace(/^(- |\d+\. )/, ''), children: [] })
        i++
      }
      const lis = items.map((it, j) => (
        <li key={j}>
          {inline(it.text)}
          {it.children.length > 0 && (
            <ul className="list-disc pl-5 mt-1 space-y-1 text-gray-600">
              {it.children.map((c, k) => (
                <li key={k}>{inline(c)}</li>
              ))}
            </ul>
          )}
        </li>
      ))
      out.push(
        ordered ? (
          <ol key={key} className="list-decimal pl-6 my-2 space-y-1.5">
            {lis}
          </ol>
        ) : (
          <ul key={key} className="list-disc pl-6 my-2 space-y-1.5">
            {lis}
          </ul>
        )
      )
    } else {
      out.push(
        <p key={key} className="my-2">
          {inline(line)}
        </p>
      )
      i++
    }
  }
  return out
}

export default function StrategyPage() {
  const [state, setState] = useState<'loading' | 'denied' | 'error' | 'ready'>('loading')
  const [data, setData] = useState<Data | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let active = true
    const run = async () => {
      const token = sessionStorage.getItem('adminPassword')
      if (!token) {
        if (active) setState('denied')
        return
      }
      const res = await fetch('/api/admin/ft/strategy', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      if (!active) return
      if (res.status === 401) setState('denied')
      else if (!res.ok) setState('error')
      else {
        setData((await res.json()) as Data)
        setState('ready')
      }
    }
    void run()
    return () => {
      active = false
    }
  }, [])

  const copy = async () => {
    if (!data) return
    const head = `以下は、株式会社フライトライブと ComeToKnow の経営方針（${data.updatedAt ? day(data.updatedAt) : ''}版）です。この内容を前提に相談に乗ってください。\n\n`
    try {
      await navigator.clipboard.writeText(head + data.body)
      setCopied(true)
      setTimeout(() => setCopied(false), 3000)
    } catch {
      setCopied(false)
    }
  }

  if (state === 'loading') return <main className="p-6 text-sm text-gray-500">読み込み中です…</main>
  if (state === 'denied') {
    return (
      <main className="p-6 text-sm text-gray-700">
        <p>このページはオーナーだけが見られます。</p>
        <Link href="/booking/dashboard" className="text-sky-600 underline">
          管理画面でログインする
        </Link>
      </main>
    )
  }
  if (state === 'error' || !data) return <main className="p-6 text-sm text-red-700">読み込めませんでした。時間をおいて開き直してください。</main>

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="max-w-3xl mx-auto">
        <Link href="/booking/dashboard" className="text-sm text-sky-600 hover:underline">
          ← 管理画面へ
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3 mt-2 mb-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">経営方針</h1>
            <p className="text-xs text-gray-500 mt-1">
              オーナー専用・最終更新 {data.updatedAt ? day(data.updatedAt) : 'なし'}
            </p>
          </div>
          <button
            type="button"
            onClick={copy}
            className="bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold rounded-lg px-4 py-2"
          >
            {copied ? 'コピーしました' : 'ChatGPT用にコピー'}
          </button>
        </div>
        <article className="bg-white rounded-2xl shadow-sm px-5 py-4 text-[15px] leading-relaxed text-gray-700">
          {data.body ? render(data.body) : <p>まだ内容がありません。</p>}
        </article>
        <section className="bg-white rounded-2xl shadow-sm px-5 py-4 mt-5 text-sm text-gray-700">
          <h2 className="font-bold text-gray-900 mb-2">更新の記録</h2>
          <ul className="space-y-1">
            {data.history.map((h, i) => (
              <li key={i}>
                <span className="text-gray-500 mr-2">{day(h.at)}</span>
                {h.note}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  )
}
