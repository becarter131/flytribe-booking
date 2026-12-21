import 'server-only'
import { supabaseAdmin } from '@/lib/supabase'

// 経営方針の本文と更新の記録（最新が先頭）。本文はデータベースにだけ置く
export async function loadStrategy() {
  const { data, error } = await supabaseAdmin
    .from('ft_strategy_docs')
    .select('body, note, created_at')
    .order('created_at', { ascending: false })
    .limit(30)
  if (error) return null
  const rows = data ?? []
  return {
    body: (rows[0]?.body as string | undefined) ?? '',
    updatedAt: (rows[0]?.created_at as string | undefined) ?? null,
    history: rows.map((r) => ({ at: r.created_at as string, note: (r.note as string | null) ?? '' })),
  }
}
