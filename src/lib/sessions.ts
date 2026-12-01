import 'server-only'
import { supabaseAdmin } from '@/lib/supabase'

// 訓練会の開催日（ft_sessions）。
// 訓練会（slug=meetup）は、当社が登録した開催日だけ参加申込を受け付ける。
// 開催日を登録した日は、貸切の予約を受け付けない（講座は従来どおり、確定した時点で止まる）

export const SESSION_SLUG = 'meetup'

export interface FtSession {
  id: string
  date: string
  theme: string
  startTime: string | null
  endTime: string | null
  description: string | null
  minParticipants: number
  maxParticipants: number
}

interface Row {
  id: string
  date: string
  theme: string
  start_time: string | null
  end_time: string | null
  description: string | null
  min_participants: number
  max_participants: number
}

export const toSession = (r: Row): FtSession => ({
  id: r.id,
  date: r.date,
  theme: r.theme,
  startTime: r.start_time,
  endTime: r.end_time,
  description: r.description,
  minParticipants: r.min_participants,
  maxParticipants: r.max_participants,
})

export async function sessionOn(date: string): Promise<FtSession | null> {
  const { data } = await supabaseAdmin.from('ft_sessions').select('*').eq('date', date).maybeSingle()
  return data ? toSession(data as Row) : null
}

// start 以上 end 未満の開催日
export async function sessionsBetween(start: string, end?: string): Promise<FtSession[]> {
  let q = supabaseAdmin.from('ft_sessions').select('*').gte('date', start).order('date')
  if (end) q = q.lt('date', end)
  const { data } = await q
  return ((data ?? []) as Row[]).map(toSession)
}

// 「10:00〜15:00」。片方だけのときは「10:00〜」
export function sessionTime(s: Pick<FtSession, 'startTime' | 'endTime'>): string | null {
  if (!s.startTime && !s.endTime) return null
  return `${s.startTime ?? ''}〜${s.endTime ?? ''}`
}

// メールに入れる開催内容の行
export function sessionLines(s: FtSession): string[] {
  const time = sessionTime(s)
  return [`テーマ: ${s.theme}`, ...(time ? [`時間: ${time}`] : [])]
}
