import 'server-only'
import { supabaseAdmin } from '@/lib/supabase'

// 訓練会の開催日（ft_sessions）と、その中の「部」（ft_session_parts・午前の部／午後の部など）。
// 訓練会（slug=meetup）は、登録した開催日だけ参加申込を受け付ける。
// 開催日を登録した日は、貸切の予約を受け付けない（講座は従来どおり、確定した時点で止まる）。
// 部がある開催日は、申込のときに参加する部を選ぶ（複数の部に出てもチケットは1人1枚）

export const SESSION_SLUG = 'meetup'
export const MAX_PARTS = 3

export interface FtPart {
  id: string
  name: string
  startTime: string | null
  endTime: string | null
  target: string | null // 対象・内容
  capacity: number
}

export interface FtSession {
  id: string
  date: string
  theme: string
  startTime: string | null
  endTime: string | null
  description: string | null
  minParticipants: number
  maxParticipants: number
  parts: FtPart[]
}

interface PartRow {
  id: string
  sort: number
  name: string
  start_time: string | null
  end_time: string | null
  target: string | null
  capacity: number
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
  parts?: PartRow[] | null
}

const SELECT = '*, parts:ft_session_parts(id, sort, name, start_time, end_time, target, capacity)'

export const toSession = (r: Row): FtSession => ({
  id: r.id,
  date: r.date,
  theme: r.theme,
  startTime: r.start_time,
  endTime: r.end_time,
  description: r.description,
  minParticipants: r.min_participants,
  maxParticipants: r.max_participants,
  parts: [...(r.parts ?? [])]
    .sort((a, b) => a.sort - b.sort)
    .map((p) => ({
      id: p.id,
      name: p.name,
      startTime: p.start_time,
      endTime: p.end_time,
      target: p.target,
      capacity: p.capacity,
    })),
})

export async function sessionOn(date: string): Promise<FtSession | null> {
  const { data } = await supabaseAdmin.from('ft_sessions').select(SELECT).eq('date', date).maybeSingle()
  return data ? toSession(data as unknown as Row) : null
}

// start 以上 end 未満の開催日
export async function sessionsBetween(start: string, end?: string): Promise<FtSession[]> {
  let q = supabaseAdmin.from('ft_sessions').select(SELECT).gte('date', start).order('date')
  if (end) q = q.lt('date', end)
  const { data } = await q
  return ((data ?? []) as unknown as Row[]).map(toSession)
}

// 部ごとの申込人数（有効な申込のみ）。キーは部のID
export async function partCounts(dates: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (dates.length === 0) return counts
  const { data } = await supabaseAdmin
    .from('ft_requests')
    .select('party_size, part_ids')
    .in('date', dates)
    .eq('status', 'active')
  for (const r of data ?? []) {
    for (const id of (r.part_ids ?? []) as string[]) {
      counts.set(id, (counts.get(id) ?? 0) + r.party_size)
    }
  }
  return counts
}

// 「10:00〜15:00」。片方だけのときは「10:00〜」
export function sessionTime(s: { startTime: string | null; endTime: string | null }): string | null {
  if (!s.startTime && !s.endTime) return null
  return `${s.startTime ?? ''}〜${s.endTime ?? ''}`
}

// 開催日全体の時間。1日の時間が未入力で部に時間があれば、最初の開始〜最後の終了を使う
export function sessionSpan(s: FtSession): string | null {
  const own = sessionTime(s)
  if (own) return own
  const starts = s.parts.map((p) => p.startTime).filter((t): t is string => !!t).sort()
  const ends = s.parts.map((p) => p.endTime).filter((t): t is string => !!t).sort()
  if (starts.length === 0 && ends.length === 0) return null
  return `${starts[0] ?? ''}〜${ends[ends.length - 1] ?? ''}`
}

// 「午前の部（10:00〜12:00）」
export function partLabel(p: FtPart): string {
  const time = sessionTime(p)
  return time ? `${p.name}（${time}）` : p.name
}

// 選んだ部の名前（登録順）。部のない開催日は空
export function partNames(s: FtSession | null | undefined, partIds: string[] | null | undefined): string[] {
  if (!s || !partIds?.length) return []
  return s.parts.filter((p) => partIds.includes(p.id)).map(partLabel)
}

// メールに入れる開催内容の行。partIds を渡すと「参加する部」も入れる
export function sessionLines(s: FtSession, partIds?: string[] | null): string[] {
  const time = sessionSpan(s)
  const names = partNames(s, partIds)
  return [
    `テーマ: ${s.theme}`,
    ...(time ? [`時間: ${time}`] : []),
    ...(names.length ? [`参加する部: ${names.join('、')}`] : []),
  ]
}
