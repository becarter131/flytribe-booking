import { createHash } from 'node:crypto'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { supabaseAdmin } from '@/lib/supabase'
import { loadStrategy } from '@/lib/strategy'
import StrategyView from '@/components/StrategyView'

// 経営方針の直リンク。ログインは要らず、URL の末尾の鍵を知っている人だけが読める。
// 鍵そのものは保存せず、ハッシュだけをデータベース（ft_strategy_keys）に置く。
// 鍵が違えば「ページがありません」を返す。検索に出さず、リンク先へ URL を送らない
export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: '経営方針',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(key)) notFound()
  const hash = createHash('sha256').update(key).digest('hex')
  const { data: row } = await supabaseAdmin.from('ft_strategy_keys').select('id').eq('key_hash', hash).eq('is_active', true).maybeSingle()
  if (!row) notFound()
  const data = await loadStrategy()
  if (!data) notFound()
  return <StrategyView data={data} back={false} />
}
