import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/admin-auth'
import { computeOwnState } from '@/lib/ft'
import { MAX_PARTS, partCounts, SESSION_SLUG, sessionsBetween } from '@/lib/sessions'

// 訓練会の開催日の管理（管理者用）。
// 登録した日だけ訓練会の参加申込を受け付け、その日は貸切の予約を受け付けない

const todayJst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)

// その日の、区分ごとの有効な申込人数と管理者判断
async function dayStatus(date: string) {
  const [{ data: activities }, { data: requests }, { data: dates }] = await Promise.all([
    supabaseAdmin.from('ft_activities').select('id, slug, name, min_participants').eq('is_active', true),
    supabaseAdmin.from('ft_requests').select('activity_id, party_size').eq('date', date).eq('status', 'active'),
    supabaseAdmin.from('ft_dates').select('activity_id, operator_status').eq('date', date),
  ])
  return (activities ?? []).map((a) => {
    const count = (requests ?? [])
      .filter((r) => r.activity_id === a.id)
      .reduce((s, r) => s + r.party_size, 0)
    const op = (dates ?? []).find((d) => d.activity_id === a.id)?.operator_status ?? 'none'
    return {
      slug: a.slug as string,
      name: a.name as string,
      count,
      state: computeOwnState(count, a.min_participants, op),
    }
  })
}

// 今日以降の開催日（申込人数つき）
export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  const sessions = await sessionsBetween(todayJst())
  const { data: activity } = await supabaseAdmin
    .from('ft_activities')
    .select('id, min_participants, max_participants')
    .eq('slug', SESSION_SLUG)
    .single()
  const { data: requests } = sessions.length
    ? await supabaseAdmin
        .from('ft_requests')
        .select('date, party_size')
        .eq('activity_id', activity?.id ?? '')
        .eq('status', 'active')
        .in('date', sessions.map((s) => s.date))
    : { data: [] }
  const counts = new Map<string, number>()
  for (const r of requests ?? []) counts.set(r.date, (counts.get(r.date) ?? 0) + r.party_size)

  const perPart = await partCounts(sessions.filter((s) => s.parts.length > 0).map((s) => s.date))

  return NextResponse.json({
    sessions: sessions.map((s) => ({
      ...s,
      count: counts.get(s.date) ?? 0,
      parts: s.parts.map((p) => ({ ...p, count: perPart.get(p.id) ?? 0 })),
    })),
    // 新しく登録するときの初期値
    defaults: {
      minParticipants: activity?.min_participants ?? 1,
      maxParticipants: activity?.max_participants ?? 30,
    },
  })
}

const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable()
  .optional()
const partSchema = z
  .object({
    id: z.uuid().optional(), // 指定すると既存の部を変更
    name: z.string().trim().min(1).max(20),
    startTime: time,
    endTime: time,
    target: z.string().trim().max(80).nullable().optional(),
    capacity: z.number().int().min(1).max(200),
  })
  .refine((v) => !v.startTime || !v.endTime || v.startTime < v.endTime, {
    message: '部の終了時刻は開始時刻より後にしてください',
  })
const saveSchema = z
  .object({
    id: z.uuid().optional(), // 指定すると更新
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    theme: z.string().trim().min(1).max(40),
    startTime: time,
    endTime: time,
    description: z.string().trim().max(1000).nullable().optional(),
    minParticipants: z.number().int().min(1).max(200),
    maxParticipants: z.number().int().min(1).max(600),
    // 部（午前の部・午後の部など）。省略・空なら部なし
    parts: z.array(partSchema).max(MAX_PARTS).optional().default([]),
  })
  .transform((v) =>
    // 部がある開催日は、定員を部の定員の合計にし、1日の時間は持たない（部の時間から自動で出す）
    v.parts.length > 0
      ? {
          ...v,
          maxParticipants: v.parts.reduce((sum, p) => sum + p.capacity, 0),
          startTime: null,
          endTime: null,
        }
      : v
  )
  .refine((v) => v.maxParticipants >= v.minParticipants, {
    message: '定員（部がある場合は部の定員の合計）は最低催行人数以上にしてください',
  })
  .refine((v) => !v.startTime || !v.endTime || v.startTime < v.endTime, {
    message: '終了時刻は開始時刻より後にしてください',
  })

// 開催日の登録・変更
export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  const parsed = saveSchema.safeParse(await req.json())
  if (!parsed.success) {
    const custom = parsed.error.issues.find((i) => i.code === 'custom')?.message
    return NextResponse.json({ error: custom ?? '入力内容を確認してください' }, { status: 400 })
  }
  const v = parsed.data
  if (v.date < todayJst()) {
    return NextResponse.json({ error: '過去の日付は登録できません' }, { status: 400 })
  }

  const status = await dayStatus(v.date)
  const meetup = status.find((s) => s.slug === SESSION_SLUG)

  if (v.id) {
    // 変更: 日付は変えられない（申込が日付に結びついているため。変える場合は削除して登録し直す）
    const { data: current } = await supabaseAdmin
      .from('ft_sessions')
      .select('date')
      .eq('id', v.id)
      .maybeSingle()
    if (!current) return NextResponse.json({ error: '開催日が見つかりません' }, { status: 404 })
    if (current.date !== v.date) {
      return NextResponse.json(
        { error: '日付は変更できません。開催日を削除してから、新しい日付で登録してください' },
        { status: 400 }
      )
    }
    if (meetup && v.parts.length === 0 && v.maxParticipants < meetup.count) {
      return NextResponse.json(
        { error: `すでに ${meetup.count}名 の申込があるため、定員をそれより少なくできません` },
        { status: 400 }
      )
    }
    // 部の変更: 申込のある部は消せない・定員を申込数より少なくできない
    const { data: currentParts } = await supabaseAdmin
      .from('ft_session_parts')
      .select('id, name')
      .eq('session_id', v.id)
    const perPart = await partCounts([v.date])
    for (const p of currentParts ?? []) {
      const next = v.parts.find((n) => n.id === p.id)
      const used = perPart.get(p.id) ?? 0
      if (!next && used > 0) {
        return NextResponse.json(
          { error: `「${p.name}」には ${used}名 の申込があるため、削除できません` },
          { status: 400 }
        )
      }
      if (next && next.capacity < used) {
        return NextResponse.json(
          { error: `「${p.name}」には ${used}名 の申込があるため、定員をそれより少なくできません` },
          { status: 400 }
        )
      }
    }
    if (v.parts.some((n) => n.id && !(currentParts ?? []).some((p) => p.id === n.id))) {
      return NextResponse.json({ error: '部の情報が古くなっています。画面を更新してください' }, { status: 400 })
    }
    // 部のない開催日に申込が入ったあとは、部を追加できない（どの部の申込か分からなくなるため）
    if ((currentParts ?? []).length === 0 && v.parts.length > 0 && meetup && meetup.count > 0) {
      return NextResponse.json(
        {
          error: `すでに ${meetup.count}名 の申込があるため、あとから部を追加できません。予約一覧で受付停止にしてから登録し直してください`,
        },
        { status: 400 }
      )
    }
  } else {
    // 新規: ほかの区分の確定・貸切の申込がある日は登録できない
    const confirmed = status.find((s) => s.slug !== SESSION_SLUG && s.state === 'confirmed')
    if (confirmed) {
      return NextResponse.json(
        { error: `この日は「${confirmed.name}」が確定済みのため、訓練会を開催できません` },
        { status: 400 }
      )
    }
    const charter = status.find((s) => s.slug === 'charter')
    if (charter && charter.count > 0) {
      return NextResponse.json(
        {
          error:
            'この日は貸切の申込が入っています。予約一覧で貸切を受付停止にしてから登録してください（開催日は貸切の予約を受け付けなくなります）',
        },
        { status: 400 }
      )
    }
  }

  const row = {
    date: v.date,
    theme: v.theme,
    start_time: v.startTime || null,
    end_time: v.endTime || null,
    description: v.description || null,
    min_participants: v.minParticipants,
    max_participants: v.maxParticipants,
  }
  const { data: saved, error } = v.id
    ? await supabaseAdmin.from('ft_sessions').update(row).eq('id', v.id).select('id').single()
    : await supabaseAdmin.from('ft_sessions').insert(row).select('id').single()
  if (error || !saved) {
    return NextResponse.json(
      {
        error:
          error?.code === '23505'
            ? 'この日はすでに開催日として登録されています'
            : (error?.message ?? '保存に失敗しました'),
      },
      { status: 400 }
    )
  }

  // 部を保存する: 無くなった部を消し、既存の部を更新し、新しい部を足す
  const keepIds = v.parts.filter((p) => p.id).map((p) => p.id as string)
  const { data: existing } = await supabaseAdmin
    .from('ft_session_parts')
    .select('id')
    .eq('session_id', saved.id)
  const removeIds = (existing ?? []).map((p) => p.id as string).filter((id) => !keepIds.includes(id))
  if (removeIds.length > 0) {
    await supabaseAdmin.from('ft_session_parts').delete().in('id', removeIds)
  }
  for (const [i, p] of v.parts.entries()) {
    const partRow = {
      session_id: saved.id,
      sort: i,
      name: p.name,
      start_time: p.startTime || null,
      end_time: p.endTime || null,
      target: p.target || null,
      capacity: p.capacity,
    }
    const { error: partError } = p.id
      ? await supabaseAdmin.from('ft_session_parts').update(partRow).eq('id', p.id)
      : await supabaseAdmin.from('ft_session_parts').insert(partRow)
    if (partError) {
      return NextResponse.json(
        { error: `開催日は保存しましたが、「${p.name}」の保存に失敗しました。もう一度保存してください（${partError.message}）` },
        { status: 500 }
      )
    }
  }
  return NextResponse.json({ ok: true }, { status: v.id ? 200 : 201 })
}

// 開催日の削除。申込が残っている日は消せない（先に予約一覧で受付停止にしてチケットを返す）
export async function DELETE(req: NextRequest) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  const id = z.uuid().safeParse(req.nextUrl.searchParams.get('id'))
  if (!id.success) return NextResponse.json({ error: '入力内容を確認してください' }, { status: 400 })
  const { data: session } = await supabaseAdmin
    .from('ft_sessions')
    .select('date')
    .eq('id', id.data)
    .maybeSingle()
  if (!session) return NextResponse.json({ error: '開催日が見つかりません' }, { status: 404 })

  const meetup = (await dayStatus(session.date)).find((s) => s.slug === SESSION_SLUG)
  if (meetup && meetup.count > 0) {
    return NextResponse.json(
      {
        error: `この日は ${meetup.count}名 の申込があります。予約一覧で訓練会を受付停止にして（チケットが返却されます）から削除してください`,
      },
      { status: 400 }
    )
  }
  const { error } = await supabaseAdmin.from('ft_sessions').delete().eq('id', id.data)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}
