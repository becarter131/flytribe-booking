'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import StrategyView, { type StrategyData } from '@/components/StrategyView'

// 経営方針（オーナー専用）。本文はデータベースから読む

export default function StrategyPage() {
  const [state, setState] = useState<'loading' | 'denied' | 'error' | 'ready'>('loading')
  const [data, setData] = useState<StrategyData | null>(null)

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
        setData((await res.json()) as StrategyData)
        setState('ready')
      }
    }
    void run()
    return () => {
      active = false
    }
  }, [])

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

  return <StrategyView data={data} back />
}
