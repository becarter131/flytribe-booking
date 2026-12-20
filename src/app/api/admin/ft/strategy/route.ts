import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireOwner } from '@/lib/admin-auth'

// 経営方針（オーナー専用）。本文はデータベースにだけ置く（このリポジトリは公開のため、コードに書かない）。
// 更新のたびに1行足し、最新の行を表示する
export async function GET(req: NextRequest) {
  const denied = await requireOwner(req)
  if (denied) return denied
  const { data, error } = await supabaseAdmin
    .from('ft_strategy_docs')
    .select('body, note, created_at')
    .order('created_at', { ascending: false })
    .limit(30)
  if (error) return NextResponse.json({ error: '読み込めませんでした' }, { status: 500 })
  const rows = data ?? []
  return NextResponse.json({
    body: rows[0]?.body ?? '',
    updatedAt: rows[0]?.created_at ?? null,
    history: rows.map((r) => ({ at: r.created_at as string, note: (r.note as string | null) ?? '' })),
  })
}
