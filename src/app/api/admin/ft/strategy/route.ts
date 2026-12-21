import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/admin-auth'
import { loadStrategy } from '@/lib/strategy'

// 経営方針（オーナー専用）。本文はデータベースにだけ置く（このリポジトリは公開のため、コードに書かない）。
// 更新のたびに1行足し、最新の行を表示する
export async function GET(req: NextRequest) {
  const denied = await requireOwner(req)
  if (denied) return denied
  const data = await loadStrategy()
  if (!data) return NextResponse.json({ error: '読み込めませんでした' }, { status: 500 })
  return NextResponse.json(data)
}
