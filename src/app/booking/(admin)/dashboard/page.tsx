'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'

interface RequestDetail {
  parts?: string[] // 訓練会: 参加する部
  userName: string | null
  userEmail: string | null
  userPhone: string | null
  partySize: number
  couponCodes: string[]
  createdAt: string
  status: 'active' | 'rejected'
  optionLines?: string[] // 貸切: 選ばれたオプション
}

interface FtAdminRow {
  activityId: string
  activitySlug: string
  activityName: string
  date: string
  count: number
  minParticipants: number
  theme: string | null // 訓練会のテーマ
  sessionTime: string | null
  parts: { name: string; count: number; capacity: number }[] // 訓練会の部ごとの申込人数
  state: 'blank' | 'tentative' | 'confirmed' | 'rejected'
  requests: RequestDetail[]
}

// 訓練会の開催日を新しく登録するとき、内容の説明に最初から入れておく文面（回ごとに書き換えて使う）
const SESSION_DESCRIPTION_TEMPLATE = `■ こんな方におすすめ
・訓練：運搬の実務を想定して訓練したい方（操縦の経験がある方）
・体験：ドローンを触るのが初めての方（資格は不要です）
・訓練と体験の両方に参加することも、見学だけの参加もできます。

■ 当日の内容
・訓練：物資運搬を想定した離着陸と荷下ろしの訓練
・体験：スタッフが横について操縦を体験

■ 持ち物・機体
・訓練：機体の持ち込みを歓迎します。お持ちの場合は、予備バッテリーと、保険の加入が分かるものもご持参ください。
・体験：手ぶらで参加できます（機体は貸し出します）
・動きやすい服装と、歩きやすい靴でお越しください（屋外です）

■ 参加費
・訓練会参加券 1枚（訓練と体験の両方に出ても1枚です）

■ 撮影について
・当日の様子を撮影し、YouTube などで公開することがあります。
・映りたくない方は、当日スタッフにお知らせください。

■ 集合
・参加する部の開始15分前までに、下記の入場口からお入りください。
　https://maps.app.goo.gl/t2nexbSRFbPqVdp86
・駐車場あり（台数に限りがあります）

■ 天候・開催について
・雨や強風の場合は中止し、チケットをお返しします。
・申込人数が少ない場合は開催を見送ることがあります（その場合もチケットをお返しします）。`

// 無料チケットのキャンペーン
interface CampaignRow {
  id: string
  slug: string
  name: string
  deadline: string
  isActive: boolean
  open: boolean
  claimCount: number
  usedCount: number
  claims: {
    userName: string
    email: string | null
    phone: string | null
    code: string | null
    used: boolean
    claimedAt: string
  }[]
}
interface CampaignForm {
  id: string | null
  name: string
  slug: string
  deadline: string
  isActive: boolean
}
// 今日から n 日後の日付（日本時間・YYYY-MM-DD）
function jstDatePlus(days: number): string {
  return new Date(Date.now() + 9 * 3600 * 1000 + days * 86400000).toISOString().slice(0, 10)
}

// 訓練会の開催日
interface SessionRow {
  id: string
  date: string
  theme: string
  startTime: string | null
  endTime: string | null
  description: string | null
  minParticipants: number
  maxParticipants: number
  count: number
  parts: (PartForm & { count: number })[]
}
// 訓練会の「部」（午前の部・午後の部など）
interface PartForm {
  id?: string
  name: string
  startTime: string | null
  endTime: string | null
  target: string | null
  capacity: number
}
interface SessionForm {
  id: string | null
  date: string
  theme: string
  startTime: string
  endTime: string
  description: string
  minParticipants: number
  maxParticipants: number
  parts: PartForm[]
}

const STATE_LABEL: Record<string, { label: string; color: string }> = {
  tentative: { label: '仮予約', color: 'bg-yellow-100 text-yellow-800' },
  confirmed: { label: '確定', color: 'bg-green-100 text-green-800' },
  rejected: { label: '受付停止', color: 'bg-red-100 text-red-800' },
  occupied: { label: '埋まり', color: 'bg-gray-200 text-gray-600' },
  blank: { label: '空き', color: 'bg-gray-100 text-gray-600' },
}

interface FtCoupon {
  id: string
  code: string
  description: string | null
  activityName: string
  remainingUses: number
  isActive: boolean
  issuedAt: string | null
  expiresAt: string | null
  expired: boolean
}

interface CalActivity {
  id: string
  slug: string
  name: string
  minParticipants: number
}

type CalState = 'blank' | 'tentative' | 'confirmed' | 'rejected' | 'occupied'
interface CalDayInfo {
  count: number
  state: CalState
}

interface AdminProfile {
  id: string
  name: string
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
const CAL_DOT: Record<CalState, string> = {
  blank: 'bg-gray-200',
  tentative: 'bg-yellow-400',
  confirmed: 'bg-green-500',
  rejected: 'bg-red-500',
  occupied: 'bg-gray-400',
}

// カレンダーの「申込数/催行人数」表示の文字色（状態と同じ色分け）
const CAL_TEXT: Record<CalState, string> = {
  blank: 'text-gray-500',
  tentative: 'text-yellow-600',
  confirmed: 'text-green-600',
  rejected: 'text-red-500',
  occupied: 'text-gray-400',
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const unitOf = (slug: string) => (slug === 'charter' ? '社' : '名')

// 銀行振込の注文（振込待ち・入金確認済み・取り消し）
interface TransferRow {
  id: string
  status: 'pending' | 'paid' | 'cancelled'
  priceJpy: number
  label: string
  orderedAt: string
  deadline: string | null
  overdue: boolean
  paidAt: string | null
  userName: string
  companyName: string | null
  email: string | null
  phone: string | null
}

// 日本時間の「12/8」表記
function mdLabel(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`
}

interface AdminListRow {
  id: string
  name: string
  email: string
  isActive: boolean
  isOwner: boolean
  hasPassword: boolean
}

interface InviteRow {
  id: string
  code: string
  expiresAt: string
  usedAt: string | null
  usedByName: string | null
}

export default function DashboardPage() {
  // password = 認証クレデンシャル（管理者セッショントークン or オーナーパスワード）
  const [password, setPassword] = useState<string | null>(null)
  const [isOwner, setIsOwner] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)
  const [rows, setRows] = useState<FtAdminRow[]>([])
  const [sessionChecked, setSessionChecked] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // ログイン画面のモードと入力
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'owner'>('login')
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [ownerPasswordInput, setOwnerPasswordInput] = useState('')
  // 2段階認証（メールOTP）
  const [otpStep, setOtpStep] = useState(false)
  const [otpCode, setOtpCode] = useState('')

  // 管理者アカウント（ログイン後に保持）
  const [adminProfile, setAdminProfile] = useState<AdminProfile | null>(null)
  const [regInviteCode, setRegInviteCode] = useState('')
  const [regName, setRegName] = useState('')
  const [regBirthdate, setRegBirthdate] = useState('')
  const [regPhone, setRegPhone] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [regError, setRegError] = useState<string | null>(null)

  // オーナーパネル（招待コード・管理者一覧）
  const [invites, setInvites] = useState<InviteRow[]>([])
  const [adminList, setAdminList] = useState<AdminListRow[]>([])

  const [coupons, setCoupons] = useState<FtCoupon[]>([])
  const [transfers, setTransfers] = useState<TransferRow[]>([])
  const [transferBusy, setTransferBusy] = useState<string | null>(null)
  // 訓練会の開催日
  const [sessionRows, setSessionRows] = useState<SessionRow[]>([])
  const [sessionDefaults, setSessionDefaults] = useState({ minParticipants: 1, maxParticipants: 30 })
  const [sessionForm, setSessionForm] = useState<SessionForm | null>(null)
  const [sessionBusy, setSessionBusy] = useState(false)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [calSessions, setCalSessions] = useState<Record<string, { theme: string; minParticipants: number }>>({})
  // 無料チケットのキャンペーン
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([])
  const [campaignForm, setCampaignForm] = useState<CampaignForm | null>(null)
  const [campaignBusy, setCampaignBusy] = useState(false)
  const [campaignError, setCampaignError] = useState<string | null>(null)
  const [copiedCampaign, setCopiedCampaign] = useState<string | null>(null)
  const [couponDesc, setCouponDesc] = useState('')
  const [couponUses, setCouponUses] = useState(10)
  const [hideUsedUp, setHideUsedUp] = useState(false)

  // カレンダー管理
  const now = new Date()
  const [calYear, setCalYear] = useState(now.getFullYear())
  const [calMonth, setCalMonth] = useState(now.getMonth() + 1)
  const [calActivities, setCalActivities] = useState<CalActivity[]>([])
  const [calDays, setCalDays] = useState<Record<string, Record<string, CalDayInfo>>>({})
  const [calSelected, setCalSelected] = useState<string | null>(null)
  const [calBusy, setCalBusy] = useState(false)

  const fetchRows = useCallback(async (pw: string | null) => {
    if (!pw) return false
    const res = await fetch('/api/admin/ft', {
      headers: { Authorization: `Bearer ${pw}` },
    })
    if (res.status === 401) {
      sessionStorage.removeItem('adminPassword')
      setPassword(null)
      return false
    }
    if (res.ok) {
      setRows(await res.json())
      const cRes = await fetch('/api/admin/ft/coupons', {
        headers: { Authorization: `Bearer ${pw}` },
      })
      if (cRes.ok) setCoupons(await cRes.json())
      const tRes = await fetch('/api/admin/ft/transfers', {
        headers: { Authorization: `Bearer ${pw}` },
      })
      if (tRes.ok) setTransfers(await tRes.json())
      const sRes = await fetch('/api/admin/ft/sessions', {
        headers: { Authorization: `Bearer ${pw}` },
      })
      if (sRes.ok) {
        const body = await sRes.json()
        setSessionRows(body.sessions ?? [])
        if (body.defaults) setSessionDefaults(body.defaults)
      }
      const cpRes = await fetch('/api/admin/ft/campaigns', {
        headers: { Authorization: `Bearer ${pw}` },
      })
      if (cpRes.ok) setCampaigns(await cpRes.json())
    }
    return res.ok
  }, [])

  const fetchCalendar = useCallback(async () => {
    const res = await fetch(`/api/ft/calendar?year=${calYear}&month=${calMonth}`)
    if (!res.ok) return
    const body = await res.json()
    setCalActivities(body.activities ?? [])
    setCalDays(body.days ?? {})
    setCalSessions(body.sessions ?? {})
  }, [calYear, calMonth])

  useEffect(() => {
    const restore = async () => {
      const savedProfile = localStorage.getItem('ftAdminProfile')
      if (savedProfile) {
        try {
          setAdminProfile(JSON.parse(savedProfile))
        } catch {
          localStorage.removeItem('ftAdminProfile')
        }
      }
      const saved = sessionStorage.getItem('adminPassword')
      const ok = await fetchRows(saved)
      if (ok && saved) {
        setPassword(saved)
        setIsOwner(sessionStorage.getItem('ftIsOwner') === '1')
      }
      setSessionChecked(true)
    }
    void restore()
  }, [fetchRows])

  // オーナーパネル用データの取得
  const fetchOwnerPanel = useCallback(async (pw: string) => {
    const [iRes, aRes] = await Promise.all([
      fetch('/api/admin/ft/invites', { headers: { Authorization: `Bearer ${pw}` } }),
      fetch('/api/admin/ft/admins', { headers: { Authorization: `Bearer ${pw}` } }),
    ])
    if (iRes.ok) setInvites(await iRes.json())
    if (aRes.ok) setAdminList(await aRes.json())
  }, [])

  useEffect(() => {
    if (!password || !isOwner) return
    const load = async () => {
      await fetchOwnerPanel(password)
    }
    void load()
  }, [password, isOwner, fetchOwnerPanel])

  useEffect(() => {
    if (!password) return
    const load = async () => {
      await fetchCalendar()
    }
    void load()
  }, [password, fetchCalendar])

  // ログイン成功後の共通処理
  const startSession = async (credential: string, profile: AdminProfile, owner: boolean) => {
    sessionStorage.setItem('adminPassword', credential)
    sessionStorage.setItem('ftIsOwner', owner ? '1' : '0')
    localStorage.setItem('ftAdminProfile', JSON.stringify(profile))
    setAdminProfile(profile)
    setIsOwner(owner)
    await fetchRows(credential)
    setPassword(credential)
  }

  // 管理者ログイン 第1段階（メール+パスワード → 確認コードをメール送信）
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoginError(null)
    setSubmitting(true)
    const res = await fetch('/api/admin/ft/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: loginEmail.trim(), password: loginPassword }),
    })
    const body = await res.json().catch(() => ({}))
    if (res.ok && body.otpRequired) {
      setOtpStep(true)
      setOtpCode('')
    } else {
      setLoginError(body.error ?? 'ログインに失敗しました')
    }
    setSubmitting(false)
  }

  // 管理者ログイン 第2段階（メールの確認コード → セッショントークン）
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoginError(null)
    setSubmitting(true)
    const res = await fetch('/api/admin/ft/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: loginEmail.trim(), code: otpCode.trim() }),
    })
    const body = await res.json().catch(() => ({}))
    if (res.ok && body.token) {
      // オーナーフラグ付き管理者はそのままオーナーとして扱う
      await startSession(body.token, { id: body.id, name: body.name }, body.isOwner === true)
    } else {
      setLoginError(body.error ?? '確認コードの検証に失敗しました')
    }
    setSubmitting(false)
  }

  // オーナーログイン（環境変数のオーナーパスワード）
  const handleOwnerLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoginError(null)
    setSubmitting(true)
    const ok = await fetchRows(ownerPasswordInput)
    if (ok) {
      await startSession(ownerPasswordInput, { id: 'owner', name: 'オーナー' }, true)
    } else {
      setLoginError('オーナーパスワードが違います')
    }
    setSubmitting(false)
  }

  // 新規管理者登録（オーナー発行の招待コードが必須）
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setRegError(null)
    if (
      !regInviteCode.trim() ||
      !regName.trim() ||
      !regBirthdate ||
      !regPhone.trim() ||
      !regEmail.trim() ||
      regPassword.length < 8
    ) {
      setRegError('すべての項目を入力してください（パスワードは8文字以上）')
      return
    }
    setSubmitting(true)
    const res = await fetch('/api/admin/ft/admins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteCode: regInviteCode.trim(),
        name: regName.trim(),
        birthdate: regBirthdate,
        phone: regPhone.trim(),
        email: regEmail.trim(),
        password: regPassword,
      }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      setRegError(body.error ?? `エラーが発生しました (${res.status})`)
    } else {
      await startSession(body.token, { id: body.id, name: body.name }, body.isOwner === true)
    }
    setSubmitting(false)
  }

  // 招待コード発行（オーナー専用）
  const issueInvite = async () => {
    if (!password) return
    setActionError(null)
    const res = await fetch('/api/admin/ft/invites', {
      method: 'POST',
      headers: { Authorization: `Bearer ${password}` },
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      setActionError(body.error ?? `エラーが発生しました (${res.status})`)
    } else {
      await fetchOwnerPanel(password)
    }
  }

  // 管理者の有効化/無効化・オーナー権限の付与/解除（オーナー専用）
  const patchAdmin = async (admin: AdminListRow, change: { isActive?: boolean; isOwner?: boolean }) => {
    if (!password) return
    if (
      change.isActive === false &&
      !confirm(`${admin.name} さんを無効化します。以後ログインできなくなります。よろしいですか？`)
    ) {
      return
    }
    if (
      change.isOwner !== undefined &&
      !confirm(
        change.isOwner
          ? `${admin.name} さんにオーナー権限を付与します。招待コード発行や管理者の管理ができるようになります。よろしいですか？`
          : `${admin.name} さんのオーナー権限を解除します。よろしいですか？`
      )
    ) {
      return
    }
    setActionError(null)
    const res = await fetch('/api/admin/ft/admins', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({ adminId: admin.id, ...change }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setActionError(body.error ?? `エラーが発生しました (${res.status})`)
    }
    await fetchOwnerPanel(password)
  }

  const logout = () => {
    sessionStorage.removeItem('adminPassword')
    sessionStorage.removeItem('ftIsOwner')
    localStorage.removeItem('ftAdminProfile')
    window.location.reload()
  }

  const patchStatus = async (
    activityId: string,
    date: string,
    operatorStatus: 'approved' | 'rejected' | 'none',
    scope: 'activity' | 'date'
  ) => {
    if (!password) return false
    const res = await fetch('/api/admin/ft', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({ activityId, date, operatorStatus, scope }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setActionError(body.error ?? `エラーが発生しました (${res.status})`)
      return false
    }
    return true
  }

  // 確定・受付停止の前に最終確認のポップアップを出す
  const confirmStatusChange = (
    date: string,
    activityName: string,
    operatorStatus: 'approved' | 'rejected' | 'none',
    scope: 'activity' | 'date'
  ): boolean => {
    if (operatorStatus === 'approved') {
      return confirm(
        `${date} の「${activityName}」を予約確定にします。よろしいですか？\n（申込者全員へ確定の通知が送られます）`
      )
    }
    if (operatorStatus === 'rejected') {
      return scope === 'date'
        ? confirm(
            `${date} を受付停止にします。よろしいですか？\n（3種類すべての利用区分が受付停止になり、この日の申込はすべて取り消され、使用されたチケットは返却されます）`
          )
        : confirm(
            `${date} の「${activityName}」を受付停止にします。よろしいですか？\n（この区分の申込のみ取り消され、使用されたチケットは返却されます。他の区分には影響しません）`
          )
    }
    if (operatorStatus === 'none') {
      return scope === 'date'
        ? confirm(
            `${date} の受付停止を取り消します。よろしいですか？\n（全区分の受付停止が解除されます。取り消された申込は元に戻りません）`
          )
        : confirm(
            `${date} の「${activityName}」の受付停止を取り消します。よろしいですか？\n（取り消された申込は元に戻りません）`
          )
    }
    return true
  }

  // 予約一覧: 申し込み（区分×日付）単位で操作する。他の区分には影響しない
  const updateStatus = async (
    row: FtAdminRow,
    operatorStatus: 'approved' | 'rejected' | 'none'
  ) => {
    if (!confirmStatusChange(row.date, row.activityName, operatorStatus, 'activity')) return
    setActionError(null)
    await patchStatus(row.activityId, row.date, operatorStatus, 'activity')
    fetchRows(password)
    fetchCalendar()
  }

  const calSetStatus = async (
    activityId: string,
    operatorStatus: 'approved' | 'rejected' | 'none'
  ) => {
    if (!calSelected) return
    const activityName =
      calActivities.find((a) => a.id === activityId)?.name ?? '利用区分'
    if (!confirmStatusChange(calSelected, activityName, operatorStatus, 'activity')) return
    setActionError(null)
    setCalBusy(true)
    await patchStatus(activityId, calSelected, operatorStatus, 'activity')
    await fetchCalendar()
    fetchRows(password)
    setCalBusy(false)
  }

  // カレンダー管理: 日付単位（全区分一括）で受付停止する
  const calStopDay = async () => {
    if (!calSelected || calActivities.length === 0) return
    if (!confirmStatusChange(calSelected, '', 'rejected', 'date')) return
    setActionError(null)
    setCalBusy(true)
    await patchStatus(calActivities[0].id, calSelected, 'rejected', 'date')
    await fetchCalendar()
    fetchRows(password)
    setCalBusy(false)
  }

  const calLiftDay = async () => {
    if (!calSelected || calActivities.length === 0) return
    if (!confirmStatusChange(calSelected, '', 'none', 'date')) return
    setActionError(null)
    setCalBusy(true)
    await patchStatus(calActivities[0].id, calSelected, 'none', 'date')
    await fetchCalendar()
    fetchRows(password)
    setCalBusy(false)
  }

  const createCoupon = async () => {
    if (!password) return
    setActionError(null)
    const res = await fetch('/api/admin/ft/coupons', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({ description: couponDesc || undefined, uses: couponUses }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setActionError(body.error ?? `エラーが発生しました (${res.status})`)
    } else {
      setCouponDesc('')
    }
    fetchRows(password)
  }

  // 銀行振込の注文: 入金確認済みにする（チケット発行）／取り消す
  const handleTransfer = async (row: TransferRow, action: 'confirm' | 'cancel') => {
    if (!password) return
    const who = `${row.userName} 様${row.companyName ? `（${row.companyName}）` : ''}`
    const message =
      action === 'confirm'
        ? `${who} の「${row.label}」${row.priceJpy.toLocaleString()}円 を入金確認済みにします。よろしいですか？\n（チケットが発行され、購入者へメールが送られます。元に戻せません）`
        : `${who} の「${row.label}」の注文を取り消します。よろしいですか？\n（購入者へ取り消しのメールが送られます）`
    if (!confirm(message)) return
    setTransferBusy(row.id)
    setActionError(null)
    const res = await fetch('/api/admin/ft/transfers', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({ orderId: row.id, action }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setActionError(body.error ?? `エラーが発生しました (${res.status})`)
    }
    await fetchRows(password)
    setTransferBusy(null)
  }

  // 無料チケットのキャンペーン: 登録・変更（受付の停止・再開も同じ）
  const saveCampaign = async (form: CampaignForm) => {
    if (!password) return false
    setCampaignError(null)
    if (!form.name.trim() || !form.slug.trim() || !form.deadline) {
      setCampaignError('名前・リンクの末尾・受け取り期限を入力してください')
      return false
    }
    setCampaignBusy(true)
    const res = await fetch('/api/admin/ft/campaigns', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({
        ...(form.id ? { id: form.id } : {}),
        name: form.name,
        slug: form.slug,
        deadline: form.deadline,
        isActive: form.isActive,
      }),
    })
    let ok = true
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setCampaignError(body.error ?? `エラーが発生しました (${res.status})`)
      ok = false
    } else {
      await fetchRows(password)
    }
    setCampaignBusy(false)
    return ok
  }

  // 訓練会の開催日: 登録・変更
  const saveSession = async () => {
    if (!password || !sessionForm) return
    setSessionError(null)
    if (!sessionForm.date || !sessionForm.theme.trim()) {
      setSessionError('日付とテーマを入力してください')
      return
    }
    if (
      !sessionForm.minParticipants ||
      (sessionForm.parts.length === 0 && !sessionForm.maxParticipants) ||
      sessionForm.parts.some((p) => !p.capacity || !p.name.trim())
    ) {
      setSessionError('最低催行人数・定員（部がある場合は部ごとの名前と定員）を入力してください')
      return
    }
    setSessionBusy(true)
    const res = await fetch('/api/admin/ft/sessions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({
        ...(sessionForm.id ? { id: sessionForm.id } : {}),
        date: sessionForm.date,
        theme: sessionForm.theme,
        startTime: sessionForm.startTime || null,
        endTime: sessionForm.endTime || null,
        description: sessionForm.description || null,
        minParticipants: sessionForm.minParticipants,
        maxParticipants: sessionForm.maxParticipants,
        parts: sessionForm.parts.map((p) => ({
          ...(p.id ? { id: p.id } : {}),
          name: p.name,
          startTime: p.startTime || null,
          endTime: p.endTime || null,
          target: p.target || null,
          capacity: p.capacity,
        })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setSessionError(body.error ?? `エラーが発生しました (${res.status})`)
    } else {
      setSessionForm(null)
      await fetchRows(password)
      await fetchCalendar()
    }
    setSessionBusy(false)
  }

  // 訓練会の開催日: 削除
  const deleteSession = async (row: SessionRow) => {
    if (!password) return
    if (!confirm(`${row.date}「${row.theme}」の開催日を削除します。よろしいですか？\n（この日は訓練会の申込を受け付けなくなります）`)) return
    setSessionError(null)
    setSessionBusy(true)
    const res = await fetch(`/api/admin/ft/sessions?id=${row.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${password}` },
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setSessionError(body.error ?? `エラーが発生しました (${res.status})`)
    }
    await fetchRows(password)
    await fetchCalendar()
    setSessionBusy(false)
  }

  const toggleCoupon = async (coupon: FtCoupon) => {
    if (!password) return
    await fetch('/api/admin/ft/coupons', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({ couponId: coupon.id, isActive: !coupon.isActive }),
    })
    fetchRows(password)
  }

  const calPrevMonth = () => {
    if (calMonth === 1) {
      setCalYear((y) => y - 1)
      setCalMonth(12)
    } else {
      setCalMonth((m) => m - 1)
    }
    setCalSelected(null)
  }
  const calNextMonth = () => {
    if (calMonth === 12) {
      setCalYear((y) => y + 1)
      setCalMonth(1)
    } else {
      setCalMonth((m) => m + 1)
    }
    setCalSelected(null)
  }

  if (!sessionChecked) {
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center">
        <p className="text-gray-500">読み込み中...</p>
      </main>
    )
  }

  if (!password) {
    const inputCls =
      'w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-sky-500'
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center px-4 py-8">
        <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-sm">
          {/* モード切替タブ */}
          <div className="flex gap-1 mb-6 bg-gray-100 rounded-lg p-1 text-sm">
            {(
              [
                ['login', 'ログイン'],
                ['register', '新規登録'],
                ['owner', 'オーナー用'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setAuthMode(m)
                  setLoginError(null)
                  setRegError(null)
                }}
                className={`flex-1 py-1.5 rounded-md font-medium ${
                  authMode === m ? 'bg-white shadow text-sky-700' : 'text-gray-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {authMode === 'login' && otpStep && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <h1 className="text-xl font-bold text-gray-800">確認コードの入力</h1>
              <p className="text-sm text-gray-500">
                {loginEmail} に確認コードを送信しました（10分間有効）。メールに記載の6桁の数字を入力してください。
              </p>
              <input
                type="text"
                inputMode="numeric"
                required
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className={`${inputCls} text-center text-lg tracking-[0.5em] font-mono`}
              />
              {loginError && <p className="text-red-500 text-sm">{loginError}</p>}
              <button
                type="submit"
                disabled={submitting || otpCode.length !== 6}
                className="w-full bg-sky-600 text-white py-2 rounded-lg font-semibold hover:bg-sky-700 disabled:opacity-50"
              >
                ログイン
              </button>
              <button
                type="button"
                onClick={() => {
                  setOtpStep(false)
                  setLoginError(null)
                }}
                className="w-full text-sm text-gray-500 hover:text-sky-700"
              >
                ← メールアドレスの入力に戻る
              </button>
            </form>
          )}

          {authMode === 'login' && !otpStep && (
            <form onSubmit={handleLogin} className="space-y-4">
              <h1 className="text-xl font-bold text-gray-800">管理者ログイン</h1>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="メールアドレス"
                className={inputCls}
              />
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="パスワード"
                className={inputCls}
              />
              {loginError && <p className="text-red-500 text-sm">{loginError}</p>}
              <button
                type="submit"
                disabled={submitting || !loginEmail || !loginPassword}
                className="w-full bg-sky-600 text-white py-2 rounded-lg font-semibold hover:bg-sky-700 disabled:opacity-50"
              >
                確認コードを送信
              </button>
              <p className="text-right">
                <Link
                  href="/booking/reset-password?kind=admin"
                  className="text-sm text-sky-600 hover:underline"
                >
                  パスワードをお忘れの方はこちら
                </Link>
              </p>
            </form>
          )}

          {authMode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3">
              <h1 className="text-xl font-bold text-gray-800">管理者アカウント登録</h1>
              <p className="text-sm text-gray-500">
                オーナーから受け取った招待コードが必要です（すべて必須）。
              </p>
              <div>
                <label className="block text-sm text-gray-600 mb-1">招待コード</label>
                <input
                  type="text"
                  required
                  value={regInviteCode}
                  onChange={(e) => setRegInviteCode(e.target.value)}
                  placeholder="8桁の英数字"
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">氏名</label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="山田 太郎"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">生年月日</label>
                <input
                  type="date"
                  required
                  value={regBirthdate}
                  onChange={(e) => setRegBirthdate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">電話番号</label>
                <input
                  type="tel"
                  required
                  value={regPhone}
                  onChange={(e) => setRegPhone(e.target.value)}
                  placeholder="090-0000-0000"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">メールアドレス</label>
                <input
                  type="email"
                  required
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="admin@example.com"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">パスワード（8文字以上）</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className={inputCls}
                />
              </div>
              {regError && <p className="text-red-500 text-sm">{regError}</p>}
              <button
                type="submit"
                disabled={submitting}
                className="w-full bg-sky-600 text-white py-2 rounded-lg font-semibold hover:bg-sky-700 disabled:opacity-50"
              >
                登録して管理画面へ
              </button>
            </form>
          )}

          {authMode === 'owner' && (
            <form onSubmit={handleOwnerLogin} className="space-y-4">
              <h1 className="text-xl font-bold text-gray-800">オーナー用ログイン</h1>
              <p className="text-sm text-gray-500">
                オーナー専用のログインです。オーナーパスワードをお持ちの方のみご利用いただけます（オーナーの方も、普段はメールアドレスでのログインで構いません）。
              </p>
              <input
                type="password"
                required
                value={ownerPasswordInput}
                onChange={(e) => setOwnerPasswordInput(e.target.value)}
                placeholder="オーナーパスワード"
                className={inputCls}
              />
              {loginError && <p className="text-red-500 text-sm">{loginError}</p>}
              <button
                type="submit"
                disabled={submitting || !ownerPasswordInput}
                className="w-full bg-sky-600 text-white py-2 rounded-lg font-semibold hover:bg-sky-700 disabled:opacity-50"
              >
                ログイン
              </button>
            </form>
          )}
        </div>
      </main>
    )
  }

  // カレンダーグリッド
  const first = new Date(calYear, calMonth - 1, 1)
  const daysInMonth = new Date(calYear, calMonth, 0).getDate()
  const cells: (Date | null)[] = [
    ...Array.from({ length: first.getDay() }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(calYear, calMonth - 1, i + 1)),
  ]
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold text-gray-800">フライトライブ 予約管理</h1>
          <div className="flex items-center gap-3 text-sm text-gray-500">
            {isOwner && (
              <Link href="/booking/dashboard/strategy" className="text-sky-600 hover:underline">
                🧭 経営方針
              </Link>
            )}
            <Link href="/booking/dashboard/billing" className="text-sky-600 hover:underline">
              🧾 請求書・領収書
            </Link>
            <Link href="/booking/dashboard/drones" className="text-sky-600 hover:underline">
              🛒 機体販売
            </Link>
            <Link href="/booking/dashboard/hourly" className="text-sky-600 hover:underline">
              ⏱ 時間貸し（試作）
            </Link>
            <Link href="/booking/dashboard/posts" className="text-sky-600 hover:underline">
              📝 お知らせ管理
            </Link>
            <Link href="/booking/dashboard/spec" className="text-sky-600 hover:underline">
              📘 {isOwner ? '総合仕様書' : '運用マニュアル'}
            </Link>
            <span>
              {isOwner ? '👑 オーナー' : `管理者: ${adminProfile?.name ?? ''}`}
            </span>
            <button type="button" onClick={logout} className="underline hover:text-red-600">
              ログアウト
            </button>
          </div>
        </div>

        {actionError && (
          <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">
            {actionError}
          </p>
        )}

        {/* オーナーパネル: 招待コード発行・管理者管理 */}
        {isOwner && (
          <div className="bg-white rounded-2xl shadow p-5 mb-8 border-2 border-amber-200">
            <h2 className="text-lg font-bold text-gray-800 mb-4">👑 オーナー管理</h2>

            <div className="flex items-center justify-between mb-2">
              <h3 className="font-semibold text-gray-700 text-sm">管理者招待コード（使い捨て・7日有効）</h3>
              <button
                type="button"
                onClick={issueInvite}
                className="text-sm bg-amber-500 text-white px-3 py-1.5 rounded-lg hover:bg-amber-600"
              >
                ＋ 招待コードを発行
              </button>
            </div>
            <ul className="space-y-1 mb-6">
              {invites.map((i) => {
                const expired = !i.usedAt && new Date(i.expiresAt) < new Date()
                return (
                  <li
                    key={i.id}
                    className="flex items-center justify-between text-sm border border-gray-200 rounded-lg px-3 py-2"
                  >
                    <span className={`font-mono font-bold ${i.usedAt || expired ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
                      {i.code}
                    </span>
                    <span className="text-xs text-gray-500">
                      {i.usedAt
                        ? `使用済み（${i.usedByName ?? '不明'}）`
                        : expired
                          ? '期限切れ'
                          : `${new Date(i.expiresAt).toLocaleDateString('ja-JP')} まで有効`}
                    </span>
                  </li>
                )
              })}
              {invites.length === 0 && (
                <li className="text-sm text-gray-400">発行済みの招待コードはありません</li>
              )}
            </ul>

            <h3 className="font-semibold text-gray-700 text-sm mb-2">管理者一覧</h3>
            <ul className="space-y-1">
              {adminList.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between gap-2 text-sm border border-gray-200 rounded-lg px-3 py-2"
                >
                  <span className={a.isActive ? 'text-gray-800' : 'text-gray-400'}>
                    {a.isOwner && <span className="mr-1">👑</span>}
                    {a.name}（{a.email}）
                    {!a.hasPassword && (
                      <span className="text-xs text-amber-600 ml-1">旧方式・要再登録</span>
                    )}
                    {!a.isActive && <span className="text-xs text-red-500 ml-1">無効</span>}
                  </span>
                  <span className="flex gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => patchAdmin(a, { isOwner: !a.isOwner })}
                      className="text-xs px-2 py-1 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100"
                    >
                      {a.isOwner ? '👑解除' : '👑付与'}
                    </button>
                    <button
                      type="button"
                      onClick={() => patchAdmin(a, { isActive: !a.isActive })}
                      className={`text-xs px-2 py-1 rounded-lg ${
                        a.isActive
                          ? 'bg-red-50 text-red-600 hover:bg-red-100'
                          : 'bg-green-50 text-green-700 hover:bg-green-100'
                      }`}
                    >
                      {a.isActive ? '無効化' : '有効化'}
                    </button>
                  </span>
                </li>
              ))}
              {adminList.length === 0 && (
                <li className="text-sm text-gray-400">登録済みの管理者はいません</li>
              )}
            </ul>
          </div>
        )}

        {/* 銀行振込の注文（会社の口座への入金を確認してチケットを発行する） */}
        <h2 className="text-xl font-bold text-gray-800 mb-1">
          🏦 振込待ちの注文
          {transfers.filter((t) => t.status === 'pending').length > 0 && (
            <span className="ml-2 text-sm bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full align-middle">
              {transfers.filter((t) => t.status === 'pending').length}件
            </span>
          )}
        </h2>
        <p className="text-sm text-gray-500 mb-3">
          口座への入金（振込名義・金額）を確認したら「入金確認済み」を押してください。チケットが発行され、購入者へメールで届きます。
        </p>
        <div className="space-y-3 mb-10">
          {transfers
            .filter((t) => t.status === 'pending')
            .map((t) => (
              <div
                key={t.id}
                className={`bg-white rounded-xl border p-4 ${t.overdue ? 'border-red-300' : 'border-amber-300'}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-gray-800">
                      {t.userName} 様
                      {t.companyName && (
                        <span className="font-normal text-gray-600">（{t.companyName}）</span>
                      )}
                    </p>
                    <p className="text-sm text-gray-700 mt-1">
                      {t.label}・
                      <span className="font-bold text-sky-700">{t.priceJpy.toLocaleString()}円</span>
                    </p>
                    <p className="text-xs text-gray-500 mt-1">
                      注文日 {mdLabel(t.orderedAt)}
                      {t.deadline && <>・振込期限 {mdLabel(t.deadline)}</>}
                      {t.overdue && (
                        <span className="ml-2 text-red-600 font-semibold">期限を過ぎています</span>
                      )}
                    </p>
                    <p className="text-xs text-gray-500 break-all">
                      {t.email}
                      {t.phone && <>・{t.phone}</>}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={transferBusy !== null}
                      onClick={() => handleTransfer(t, 'confirm')}
                      className="bg-green-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-green-700 disabled:opacity-50"
                    >
                      {transferBusy === t.id ? '処理中...' : '入金確認済み（チケット発行）'}
                    </button>
                    <button
                      type="button"
                      disabled={transferBusy !== null}
                      onClick={() => handleTransfer(t, 'cancel')}
                      className="text-red-600 border border-red-200 text-sm px-4 py-1.5 rounded-lg hover:bg-red-50 disabled:opacity-50"
                    >
                      注文を取り消す
                    </button>
                  </div>
                </div>
              </div>
            ))}
          {transfers.filter((t) => t.status === 'pending').length === 0 && (
            <p className="text-center text-gray-500 py-4 bg-white rounded-xl border border-dashed border-gray-300">
              振込待ちの注文はありません
            </p>
          )}
          {transfers.some((t) => t.status !== 'pending') && (
            <details className="text-sm text-gray-600">
              <summary className="cursor-pointer hover:text-gray-800">
                直近30日に処理した振込の注文（{transfers.filter((t) => t.status !== 'pending').length}件）
              </summary>
              <ul className="mt-2 space-y-1">
                {transfers
                  .filter((t) => t.status !== 'pending')
                  .map((t) => (
                    <li key={t.id} className="bg-white border border-gray-200 rounded-lg px-3 py-2">
                      <span
                        className={`font-semibold ${t.status === 'paid' ? 'text-green-700' : 'text-red-600'}`}
                      >
                        {t.status === 'paid' ? '入金確認済み' : '取り消し'}
                      </span>
                      ・{t.userName} 様・{t.label}・{t.priceJpy.toLocaleString()}円・注文日{' '}
                      {mdLabel(t.orderedAt)}
                      {t.paidAt && <>・入金確認 {mdLabel(t.paidAt)}</>}
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </div>

        {/* 予約一覧（申込内容の詳細つき） */}
        <h2 className="text-xl font-bold text-gray-800 mb-1">予約一覧</h2>
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">
          ⚠️ 同じ日付の申し込みが複数ある場合、いずれか1件を承認した時点で、残りの申し込みは必ず受付停止にしてください。
          <br />
          受付停止にしない場合、承認されなかったお客様にチケットが返却されず、クレームにつながるおそれがあります。
        </p>
        <div className="space-y-3">
          {rows.map((row) => {
            const s = STATE_LABEL[row.state] ?? STATE_LABEL.blank
            const unit = unitOf(row.activitySlug)
            const isStopped = row.state === 'rejected'
            return (
              <div
                key={`${row.activityId}-${row.date}`}
                className={`rounded-2xl shadow p-4 ${isStopped ? 'bg-gray-100 opacity-70' : 'bg-white'}`}
              >
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${s.color}`}>
                        {s.label}
                      </span>
                      <span className="font-mono text-sm text-gray-500">{row.date}</span>
                    </div>
                    <p className="font-semibold text-gray-800">
                      {row.activityName}
                      {row.theme && (
                        <span className="ml-2 text-sky-700">
                          「{row.theme}」{row.sessionTime && ` ${row.sessionTime}`}
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-gray-600">
                      予約 {row.count}
                      {unit}
                      {row.minParticipants > 1 && ` / 確定は ${row.minParticipants}${unit}〜`}
                    </p>
                    {row.parts && row.parts.length > 0 && (
                      <p className="text-sm text-sky-800 font-semibold">
                        {row.parts.map((p) => `${p.name} ${p.count}/${p.capacity}名`).join('・')}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col gap-2 shrink-0">
                    {row.state !== 'confirmed' && row.state !== 'rejected' && (
                      <button
                        onClick={() => updateStatus(row, 'approved')}
                        className="text-sm bg-green-600 text-white px-3 py-1 rounded-lg hover:bg-green-700"
                      >
                        確定にする
                      </button>
                    )}
                    {row.state !== 'rejected' && (
                      <button
                        onClick={() => updateStatus(row, 'rejected')}
                        className="text-sm bg-red-500 text-white px-3 py-1 rounded-lg hover:bg-red-600"
                      >
                        受付停止にする
                      </button>
                    )}
                    {row.state === 'rejected' && (
                      <button
                        onClick={() => updateStatus(row, 'none')}
                        className="text-sm bg-gray-600 text-white px-3 py-1 rounded-lg hover:bg-gray-700"
                      >
                        受付停止を取り消す
                      </button>
                    )}
                  </div>
                </div>

                {/* 申込内容の詳細 */}
                {row.requests.length > 0 && (
                  <div className="mt-3 border-t border-gray-100 pt-3">
                    <p className="text-xs font-semibold text-gray-500 mb-2">
                      申込内容（{row.requests.length}件）
                    </p>
                    <ul className="space-y-1">
                      {row.requests.map((r, i) => (
                        <li
                          key={i}
                          className={`text-sm flex flex-wrap items-center gap-x-3 gap-y-0.5 ${
                            r.status === 'rejected' ? 'text-gray-400' : 'text-gray-700'
                          }`}
                        >
                          {r.status === 'rejected' && (
                            <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-gray-200 text-gray-500">
                              受付停止
                            </span>
                          )}
                          <span className="font-medium">{r.userName ?? '（不明）'}</span>
                          <span className={`text-xs ${r.status === 'rejected' ? 'text-gray-400' : 'text-gray-500'}`}>
                            {r.userEmail}
                          </span>
                          {r.userPhone && (
                            <span className={`text-xs ${r.status === 'rejected' ? 'text-gray-400' : 'text-gray-500'}`}>
                              📞 {r.userPhone}
                            </span>
                          )}
                          <span>
                            {r.partySize}
                            {unit}
                          </span>
                          {r.parts && r.parts.length > 0 && (
                            <span className="text-xs font-semibold text-sky-800">
                              {r.parts.join('・')}
                            </span>
                          )}
                          {r.couponCodes.length > 0 && (
                            <span className={`font-mono text-xs ${r.status === 'rejected' ? 'text-gray-400 line-through' : 'text-sky-600'}`}>
                              {r.couponCodes.join(', ')}
                            </span>
                          )}
                          <span className="text-xs text-gray-400">
                            申込: {new Date(r.createdAt).toLocaleString('ja-JP')}
                          </span>
                          {r.optionLines && r.optionLines.length > 0 && (
                            <span className="basis-full text-xs text-amber-800 bg-amber-50 rounded px-2 py-1 whitespace-pre-line">
                              {r.optionLines.join('\n')}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )
          })}
          {rows.length === 0 && (
            <p className="text-center text-gray-500 py-8">予約のある日はまだありません</p>
          )}
        </div>

        {/* 訓練会の開催日（登録した日だけ訓練会の申込を受け付ける） */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-10 mb-1">
          <h2 className="text-xl font-bold text-gray-800">🎓 訓練会の開催日</h2>
          <button
            type="button"
            onClick={() => {
              setSessionError(null)
              setSessionForm({
                id: null,
                date: '',
                theme: '',
                startTime: '',
                endTime: '',
                description: SESSION_DESCRIPTION_TEMPLATE,
                minParticipants: sessionDefaults.minParticipants,
                maxParticipants: sessionDefaults.maxParticipants,
                parts: [],
              })
            }}
            className="bg-sky-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-sky-700"
          >
            ＋ 開催日を登録
          </button>
        </div>
        <p className="text-sm text-gray-500 mb-3">
          訓練会は、ここに登録した日だけ参加申込を受け付けます（それ以外の日は、利用者のカレンダーで ✕ になります）。
          テーマと内容は、利用者が日付を押したときのポップアップに表示されます。
          登録した日は、<strong>貸切の予約を受け付けなくなります</strong>。
        </p>
        {sessionError && !sessionForm && (
          <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">
            {sessionError}
          </p>
        )}
        {sessionForm && (
          <div className="bg-white rounded-2xl shadow p-5 mb-4 border-2 border-sky-300">
            <h3 className="font-bold text-gray-800 mb-3">
              {sessionForm.id ? '開催日の内容を変更' : '開催日を登録'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-sm text-gray-600">
                日付{sessionForm.id && '（変更できません）'}
                <input
                  type="date"
                  value={sessionForm.date}
                  disabled={!!sessionForm.id}
                  onChange={(e) => setSessionForm({ ...sessionForm, date: e.target.value })}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 disabled:bg-gray-100"
                />
              </label>
              <label className="block text-sm text-gray-600">
                テーマ（カレンダーに出ます・短めに）
                <input
                  type="text"
                  maxLength={40}
                  value={sessionForm.theme}
                  onChange={(e) => setSessionForm({ ...sessionForm, theme: e.target.value })}
                  placeholder="例: 測量訓練＆体験"
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </label>
              <label className="block text-sm text-gray-600">
                開始時刻{sessionForm.parts.length > 0 ? '（最初の部の開始時刻になります）' : '（任意）'}
                <input
                  type="time"
                  disabled={sessionForm.parts.length > 0}
                  value={
                    sessionForm.parts.length > 0
                      ? (sessionForm.parts.map((p) => p.startTime).filter((v): v is string => !!v).sort()[0] ?? '')
                      : sessionForm.startTime
                  }
                  onChange={(e) => setSessionForm({ ...sessionForm, startTime: e.target.value })}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 disabled:bg-gray-100"
                />
              </label>
              <label className="block text-sm text-gray-600">
                終了時刻{sessionForm.parts.length > 0 ? '（最後の部の終了時刻になります）' : '（任意）'}
                <input
                  type="time"
                  disabled={sessionForm.parts.length > 0}
                  value={
                    sessionForm.parts.length > 0
                      ? (sessionForm.parts.map((p) => p.endTime).filter((v): v is string => !!v).sort().pop() ?? '')
                      : sessionForm.endTime
                  }
                  onChange={(e) => setSessionForm({ ...sessionForm, endTime: e.target.value })}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 disabled:bg-gray-100"
                />
              </label>
              <label className="block text-sm text-gray-600">
                最低催行人数（この人数に達すると確定にできます）
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={sessionForm.minParticipants || ''}
                  onChange={(e) =>
                    setSessionForm({ ...sessionForm, minParticipants: Number(e.target.value) })
                  }
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </label>
              <label className="block text-sm text-gray-600">
                定員{sessionForm.parts.length > 0 && '（部の定員の合計になります）'}
                <input
                  type="number"
                  min={1}
                  max={200}
                  disabled={sessionForm.parts.length > 0}
                  value={
                    sessionForm.parts.length > 0
                      ? sessionForm.parts.reduce((sum, p) => sum + (p.capacity || 0), 0)
                      : sessionForm.maxParticipants || ''
                  }
                  onChange={(e) =>
                    setSessionForm({ ...sessionForm, maxParticipants: Number(e.target.value) })
                  }
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 disabled:bg-gray-100"
                />
              </label>
              <div className="sm:col-span-2 border border-gray-200 rounded-xl p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-gray-700">
                    部（午前の部・午後の部など。任意・3つまで）
                  </p>
                  {sessionForm.parts.length < 3 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSessionForm({
                          ...sessionForm,
                          parts: [
                            ...sessionForm.parts,
                            {
                              name: ['午前の部', '午後の部', '夕方の部'][sessionForm.parts.length] ?? '',
                              startTime: ['10:00', '13:00'][sessionForm.parts.length] ?? null,
                              endTime: ['12:00', '15:00'][sessionForm.parts.length] ?? null,
                              target: null,
                              capacity: 10,
                            },
                          ],
                        })
                      }
                      className="text-sm text-sky-700 border border-sky-300 px-3 py-1 rounded-lg hover:bg-sky-50"
                    >
                      ＋ 部を追加
                    </button>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  部を登録すると、利用者は申込のときに参加する部を選びます（いくつ選んでもチケットは1名1枚）。定員は部ごとに数えます。登録しなければ、1日まとめての申込になります。
                </p>
                {sessionForm.parts.map((p, i) => {
                  const setPart = (patch: Partial<PartForm>) =>
                    setSessionForm({
                      ...sessionForm,
                      parts: sessionForm.parts.map((q, j) => (j === i ? { ...q, ...patch } : q)),
                    })
                  return (
                    <div key={p.id ?? `new${i}`} className="grid grid-cols-2 sm:grid-cols-12 gap-2 mt-3 items-end">
                      <label className="block text-xs text-gray-600 col-span-2 sm:col-span-3">
                        名前
                        <input
                          type="text"
                          maxLength={20}
                          value={p.name}
                          onChange={(e) => setPart({ name: e.target.value })}
                          className="mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                        />
                      </label>
                      <label className="block text-xs text-gray-600 sm:col-span-2">
                        開始
                        <input
                          type="time"
                          value={p.startTime ?? ''}
                          onChange={(e) => setPart({ startTime: e.target.value || null })}
                          className="mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                        />
                      </label>
                      <label className="block text-xs text-gray-600 sm:col-span-2">
                        終了
                        <input
                          type="time"
                          value={p.endTime ?? ''}
                          onChange={(e) => setPart({ endTime: e.target.value || null })}
                          className="mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                        />
                      </label>
                      <label className="block text-xs text-gray-600 sm:col-span-2">
                        定員
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={p.capacity || ''}
                          onChange={(e) => setPart({ capacity: Number(e.target.value) })}
                          className="mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setSessionForm({
                            ...sessionForm,
                            parts: sessionForm.parts.filter((_, j) => j !== i),
                          })
                        }
                        className="text-xs text-red-600 border border-red-200 px-2 py-1.5 rounded-lg hover:bg-red-50 sm:col-span-3"
                      >
                        この部を削除
                      </button>
                      <label className="block text-xs text-gray-600 col-span-2 sm:col-span-12">
                        対象・内容
                        <input
                          type="text"
                          maxLength={80}
                          placeholder={
                            i === 1
                              ? '例: 操縦体験（初めての方歓迎・機体は貸し出し可・資格不要）'
                              : '例: 運搬訓練（経験者向け・機体持ち込み歓迎）'
                          }
                          value={p.target ?? ''}
                          onChange={(e) => setPart({ target: e.target.value || null })}
                          className="mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                        />
                      </label>
                    </div>
                  )
                })}
              </div>
              <label className="block text-sm text-gray-600 sm:col-span-2">
                内容の説明（ポップアップに出ます。対象者・持ち物・当日の流れなど）
                <textarea
                  rows={14}
                  maxLength={1000}
                  value={sessionForm.description}
                  onChange={(e) => setSessionForm({ ...sessionForm, description: e.target.value })}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </label>
            </div>
            {sessionError && (
              <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2 mt-3">
                {sessionError}
              </p>
            )}
            <div className="flex gap-3 mt-4">
              <button
                type="button"
                onClick={() => {
                  setSessionForm(null)
                  setSessionError(null)
                }}
                className="border border-gray-300 text-gray-600 px-4 py-2 rounded-lg hover:bg-gray-50"
              >
                やめる
              </button>
              <button
                type="button"
                disabled={sessionBusy}
                onClick={saveSession}
                className="bg-sky-600 text-white font-semibold px-6 py-2 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                {sessionBusy ? '保存中...' : sessionForm.id ? '変更を保存' : '登録する'}
              </button>
            </div>
          </div>
        )}
        <div className="space-y-2">
          {sessionRows.map((row) => (
            <div
              key={row.id}
              className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-start justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="font-bold text-gray-800">
                  <span className="font-mono text-sm text-gray-500 mr-2">{row.date}</span>
                  {row.theme}
                </p>
                <p className="text-sm text-gray-600 mt-1">
                  {row.parts.length === 0 && (row.startTime || row.endTime) && (
                    <>
                      {row.startTime ?? ''}〜{row.endTime ?? ''}・
                    </>
                  )}
                  申込 {row.count}名 / 最低 {row.minParticipants}名・定員 {row.maxParticipants}名
                </p>
                {row.parts.length > 0 && (
                  <ul className="text-sm text-gray-700 mt-1 space-y-0.5">
                    {row.parts.map((p) => (
                      <li key={p.id}>
                        ・{p.name}
                        {(p.startTime || p.endTime) && `（${p.startTime ?? ''}〜${p.endTime ?? ''}）`}:{' '}
                        <span className="font-semibold">
                          {p.count}/{p.capacity}名
                        </span>
                        {p.target && <span className="text-xs text-gray-500 ml-1">{p.target}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {row.description && (
                  <p className="text-xs text-gray-500 mt-1 whitespace-pre-wrap line-clamp-3">
                    {row.description}
                  </p>
                )}
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  disabled={sessionBusy}
                  onClick={() => {
                    setSessionError(null)
                    setSessionForm({
                      id: row.id,
                      date: row.date,
                      theme: row.theme,
                      startTime: row.startTime ?? '',
                      endTime: row.endTime ?? '',
                      description: row.description ?? '',
                      minParticipants: row.minParticipants,
                      maxParticipants: row.maxParticipants,
                      parts: row.parts.map((p) => ({
                        id: p.id,
                        name: p.name,
                        startTime: p.startTime,
                        endTime: p.endTime,
                        target: p.target,
                        capacity: p.capacity,
                      })),
                    })
                  }}
                  className="text-sm text-sky-700 border border-sky-300 px-3 py-1.5 rounded-lg hover:bg-sky-50 disabled:opacity-50"
                >
                  変更
                </button>
                <button
                  type="button"
                  disabled={sessionBusy}
                  onClick={() => deleteSession(row)}
                  className="text-sm text-red-600 border border-red-200 px-3 py-1.5 rounded-lg hover:bg-red-50 disabled:opacity-50"
                >
                  削除
                </button>
              </div>
            </div>
          ))}
          {sessionRows.length === 0 && (
            <p className="text-center text-gray-500 py-4 bg-white rounded-xl border border-dashed border-gray-300">
              今後の開催日は登録されていません（訓練会はすべての日が ✕ になっています）
            </p>
          )}
        </div>

        {/* 無料チケットのキャンペーン（共通のリンクを配り、開いた会員に訓練会の無料チケットを1人1枚発行する） */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-10 mb-1">
          <h2 className="text-xl font-bold text-gray-800">🎁 無料チケットのキャンペーン</h2>
          <button
            type="button"
            onClick={() => {
              setCampaignError(null)
              setCampaignForm({ id: null, name: '', slug: '', deadline: jstDatePlus(7), isActive: true })
            }}
            className="bg-sky-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-sky-700"
          >
            ＋ キャンペーンを作る
          </button>
        </div>
        <p className="text-sm text-gray-500 mb-3">
          リンクを公式LINEなどで配ると、開いた人が会員登録（ログイン）して、訓練会に1回使える無料チケットを受け取れます。
          お一人様1枚まで（同じ電話番号の別アカウントにも出しません）・発行枚数の上限なし・チケットの有効期限は受け取りから6か月です。
        </p>
        {campaignError && !campaignForm && (
          <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">
            {campaignError}
          </p>
        )}
        {campaignForm && (
          <div className="bg-white rounded-2xl shadow p-5 mb-4 border-2 border-sky-300">
            <h3 className="font-bold text-gray-800 mb-3">
              {campaignForm.id ? 'キャンペーンを変更' : 'キャンペーンを作る'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-sm text-gray-600 sm:col-span-2">
                名前（受け取りページとチケットに出ます）
                <input
                  type="text"
                  maxLength={60}
                  value={campaignForm.name}
                  onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })}
                  placeholder="例: 公式LINE 友だち限定 2026年12月"
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </label>
              <label className="block text-sm text-gray-600">
                リンクの末尾（半角の英小文字・数字・ハイフン）
                <input
                  type="text"
                  maxLength={40}
                  value={campaignForm.slug}
                  onChange={(e) =>
                    setCampaignForm({ ...campaignForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })
                  }
                  placeholder="例: line-2026-12"
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 font-mono"
                />
              </label>
              <label className="block text-sm text-gray-600">
                受け取り期限（この日の終わりまで）
                <input
                  type="date"
                  value={campaignForm.deadline}
                  onChange={(e) => setCampaignForm({ ...campaignForm, deadline: e.target.value })}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </label>
            </div>
            <p className="text-xs text-gray-500 mt-2 break-all">
              配るリンク: {typeof window !== 'undefined' ? window.location.origin : ''}/booking/campaign/
              {campaignForm.slug || '（リンクの末尾）'}
            </p>
            {campaignError && (
              <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2 mt-3">
                {campaignError}
              </p>
            )}
            <div className="flex gap-3 mt-4">
              <button
                type="button"
                onClick={() => {
                  setCampaignForm(null)
                  setCampaignError(null)
                }}
                className="border border-gray-300 text-gray-600 px-4 py-2 rounded-lg hover:bg-gray-50"
              >
                やめる
              </button>
              <button
                type="button"
                disabled={campaignBusy}
                onClick={async () => {
                  if (await saveCampaign(campaignForm)) setCampaignForm(null)
                }}
                className="bg-sky-600 text-white font-semibold px-6 py-2 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                {campaignBusy ? '保存中...' : campaignForm.id ? '変更を保存' : '作成する'}
              </button>
            </div>
          </div>
        )}
        <div className="space-y-2">
          {campaigns.map((c) => {
            const url = `${typeof window !== 'undefined' ? window.location.origin : ''}/booking/campaign/${c.slug}`
            return (
              <div key={c.id} className="bg-white rounded-xl border border-gray-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-gray-800">
                      <span
                        className={`text-xs font-medium px-2 py-0.5 rounded-full mr-2 ${
                          c.open ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600'
                        }`}
                      >
                        {c.open ? '受付中' : c.isActive ? '期限切れ' : '停止中'}
                      </span>
                      {c.name}
                    </p>
                    <p className="text-xs font-mono text-gray-600 break-all mt-1">{url}</p>
                    <p className="text-sm text-gray-600 mt-1">
                      受け取り期限 {c.deadline}・受け取り {c.claimCount}名（うち使用済み {c.usedCount}名）
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(url).then(() => {
                          setCopiedCampaign(c.id)
                          setTimeout(() => setCopiedCampaign(null), 2000)
                        })
                      }}
                      className="text-sm bg-sky-600 text-white px-3 py-1.5 rounded-lg hover:bg-sky-700"
                    >
                      {copiedCampaign === c.id ? 'コピーしました' : 'リンクをコピー'}
                    </button>
                    <button
                      type="button"
                      disabled={campaignBusy}
                      onClick={() => {
                        setCampaignError(null)
                        setCampaignForm({ id: c.id, name: c.name, slug: c.slug, deadline: c.deadline, isActive: c.isActive })
                      }}
                      className="text-sm text-sky-700 border border-sky-300 px-3 py-1.5 rounded-lg hover:bg-sky-50 disabled:opacity-50"
                    >
                      変更
                    </button>
                    <button
                      type="button"
                      disabled={campaignBusy}
                      onClick={() => {
                        if (
                          confirm(
                            c.isActive
                              ? `「${c.name}」の受け取りを止めます。よろしいですか？\n（すでに受け取ったチケットは、そのまま使えます）`
                              : `「${c.name}」の受け取りを再開します。よろしいですか？`
                          )
                        ) {
                          void saveCampaign({ id: c.id, name: c.name, slug: c.slug, deadline: c.deadline, isActive: !c.isActive })
                        }
                      }}
                      className="text-sm text-red-600 border border-red-200 px-3 py-1.5 rounded-lg hover:bg-red-50 disabled:opacity-50"
                    >
                      {c.isActive ? '受け取りを止める' : '受け取りを再開'}
                    </button>
                  </div>
                </div>
                {c.claims.length > 0 && (
                  <details className="text-sm text-gray-600 mt-2">
                    <summary className="cursor-pointer hover:text-gray-800">受け取った人（{c.claims.length}名）</summary>
                    <ul className="mt-2 space-y-1">
                      {c.claims.map((cl, i) => (
                        <li key={i} className="border border-gray-200 rounded-lg px-3 py-2 break-all">
                          <span className="font-semibold text-gray-800">{cl.userName}</span>・{cl.email}
                          {cl.phone && <>・{cl.phone}</>}・<span className="font-mono">{cl.code}</span>・
                          <span className={cl.used ? 'text-green-700 font-semibold' : 'text-gray-500'}>
                            {cl.used ? '使用済み' : '未使用'}
                          </span>
                          ・{mdLabel(cl.claimedAt)} 受け取り
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )
          })}
          {campaigns.length === 0 && (
            <p className="text-center text-gray-500 py-4 bg-white rounded-xl border border-dashed border-gray-300">
              キャンペーンはまだありません
            </p>
          )}
        </div>

        {/* カレンダー管理（受付停止の設定） */}
        <h2 className="text-xl font-bold text-gray-800 mt-10 mb-4">
          カレンダー管理（受付停止の設定）
        </h2>
        <p className="text-sm text-gray-500 mb-3">
          日付を選ぶと利用区分ごとの状態を確認できます。
          受付停止は日付単位で、<strong>3種類すべての利用区分</strong>が一括で停止になります。
          確定済みの日付も天候不順などの際に受付停止へ変更できます。
        </p>
        <div className="bg-white rounded-2xl shadow p-4 mb-4">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={calPrevMonth}
              className="text-gray-500 hover:text-sky-700 px-3 py-1 rounded hover:bg-sky-50"
            >
              ←
            </button>
            <p className="font-bold text-gray-800">
              {calYear}年 {calMonth}月
            </p>
            <button
              type="button"
              onClick={calNextMonth}
              className="text-gray-500 hover:text-sky-700 px-3 py-1 rounded hover:bg-sky-50"
            >
              →
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs text-gray-400 mb-1">
            {WEEKDAYS.map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((d, i) => {
              if (!d) return <div key={`b${i}`} />
              const key = ymd(d)
              const isPast = d < today
              const info = calDays[key]
              return (
                <button
                  key={key}
                  type="button"
                  disabled={isPast}
                  onClick={() => setCalSelected(key)}
                  className={`aspect-square rounded-lg border text-sm flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    isPast
                      ? 'bg-gray-100 text-gray-300 border-gray-100 cursor-not-allowed'
                      : 'bg-white hover:bg-sky-50 text-gray-700 border-gray-200'
                  } ${calSelected === key ? 'ring-2 ring-sky-500' : ''}`}
                >
                  <span className="font-medium">{d.getDate()}</span>
                  {!isPast && calSessions[key] && (
                    <span className="text-[9px] leading-none font-semibold text-sky-700 line-clamp-1 break-all">
                      {calSessions[key].theme}
                    </span>
                  )}
                  {!isPast && (
                    <>
                      {/* 申込のある区分は 申込数/催行人数 を表示（色は状態） */}
                      {calActivities
                        .filter((a) => (info?.[a.slug]?.count ?? 0) > 0)
                        .map((a) => {
                          const ci = info![a.slug]
                          return (
                            <span
                              key={a.slug}
                              className={`text-[9px] leading-none font-mono font-semibold ${CAL_TEXT[ci.state]}`}
                            >
                              {ci.count}/
                              {a.slug === 'meetup' && calSessions[key]
                                ? calSessions[key].minParticipants
                                : a.minParticipants}
                            </span>
                          )
                        })}
                      {/* 申込のない区分は従来どおり状態の点 */}
                      <span className="flex gap-0.5">
                        {calActivities
                          .filter((a) => (info?.[a.slug]?.count ?? 0) === 0)
                          .map((a) => (
                            <span
                              key={a.slug}
                              className={`w-1.5 h-1.5 rounded-full ${
                                CAL_DOT[info?.[a.slug]?.state ?? 'blank']
                              }`}
                            />
                          ))}
                      </span>
                    </>
                  )}
                </button>
              )
            })}
          </div>
          <p className="text-xs text-gray-400 mt-2">
            申込のある区分は「申込数/催行人数」を表示（上から
            {calActivities.map((a) => a.name).join('・')}の順）。
            ●は申込のない区分の状態。色: 灰=空き / 黄=仮予約 / 緑=確定 / 赤=受付停止 / 濃灰=埋まり
          </p>
        </div>

        {calSelected && (
          <div className="bg-white rounded-2xl shadow p-5 mb-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-gray-800">
                <span className="text-sky-700">{calSelected}</span> の状態
              </h3>
              {calActivities.some(
                (a) => calDays[calSelected]?.[a.slug]?.state === 'rejected'
              ) ? (
                <button
                  type="button"
                  onClick={calLiftDay}
                  disabled={calBusy}
                  className="text-sm bg-gray-500 text-white px-3 py-1.5 rounded-lg hover:bg-gray-600 disabled:opacity-50"
                >
                  受付停止を取り消す
                </button>
              ) : (
                <button
                  type="button"
                  onClick={calStopDay}
                  disabled={calBusy}
                  className="text-sm bg-red-600 text-white px-3 py-1.5 rounded-lg hover:bg-red-700 disabled:opacity-50"
                >
                  この日を受付停止にする（全区分）
                </button>
              )}
            </div>
            <div className="space-y-2">
              {calActivities.map((a) => {
                const info = calDays[calSelected]?.[a.slug]
                const state: CalState = info?.state ?? 'blank'
                const s = STATE_LABEL[state] ?? STATE_LABEL.blank
                const unit = unitOf(a.slug)
                return (
                  <div
                    key={a.slug}
                    className="flex items-center justify-between gap-3 border border-gray-200 rounded-lg px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`text-xs font-medium px-2 py-0.5 rounded-full shrink-0 ${s.color}`}
                      >
                        {s.label}
                      </span>
                      <span className="text-sm text-gray-700 truncate">{a.name}</span>
                      {(info?.count ?? 0) > 0 && (
                        <span className="text-xs text-gray-500 shrink-0">
                          {info!.count}
                          {unit}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2 shrink-0">
                      {state === 'tentative' && (
                        <button
                          type="button"
                          onClick={() => calSetStatus(a.id, 'approved')}
                          disabled={calBusy}
                          className="text-xs bg-green-600 text-white px-2.5 py-1 rounded-lg hover:bg-green-700 disabled:opacity-50"
                        >
                          確定にする
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* チケット管理 */}
        <div className="flex items-center justify-between mt-10 mb-4">
          <h2 className="text-xl font-bold text-gray-800">チケット管理</h2>
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={hideUsedUp}
              onChange={(e) => setHideUsedUp(e.target.checked)}
              className="w-4 h-4 accent-sky-600"
            />
            残り0回のチケットを非表示
          </label>
        </div>
        <div className="bg-white rounded-2xl shadow p-4 mb-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-40">
              <label className="block text-sm text-gray-600 mb-1">説明（任意）</label>
              <input
                type="text"
                value={couponDesc}
                onChange={(e) => setCouponDesc(e.target.value)}
                placeholder="例: オープン記念 10%オフ"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="block text-sm text-gray-600 mb-1">使用可能回数</label>
              <input
                type="number"
                min={1}
                max={1000}
                value={couponUses || ''}
                onChange={(e) => setCouponUses(Number(e.target.value))}
                className="w-24 border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <button
              onClick={createCoupon}
              className="bg-sky-600 text-white px-4 py-2 rounded-lg font-semibold hover:bg-sky-700"
            >
              チケットを発行
            </button>
          </div>
        </div>
        <div className="space-y-2">
          {coupons
            .filter((c) => !hideUsedUp || c.remainingUses > 0)
            .map((c) => (
            <div
              key={c.id}
              className="bg-white rounded-2xl shadow px-4 py-3 flex items-center justify-between gap-4"
            >
              <div>
                <p className="font-mono font-bold text-gray-800">
                  {c.code}
                  {!c.isActive && (
                    <span className="text-xs font-sans font-medium bg-gray-200 text-gray-600 px-2 py-0.5 rounded-full ml-2">
                      無効
                    </span>
                  )}
                  {c.expired && (
                    <span className="text-xs font-sans font-medium bg-red-100 text-red-600 px-2 py-0.5 rounded-full ml-2">
                      期限切れ
                    </span>
                  )}
                </p>
                <p className="text-xs text-gray-500 mt-0.5">
                  {c.description ?? '（説明なし）'} · 対象: {c.activityName} · 残り{' '}
                  {c.remainingUses}回
                </p>
                <p className="text-xs text-gray-400 mt-0.5">
                  発行: {c.issuedAt ? new Date(c.issuedAt).toLocaleDateString('ja-JP') : '-'}
                  {' ・ '}
                  有効期限:{' '}
                  <span className={c.expired ? 'text-red-500 font-semibold' : ''}>
                    {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString('ja-JP') : '-'}
                  </span>
                </p>
              </div>
              <button
                onClick={() => toggleCoupon(c)}
                className="text-xs text-gray-500 hover:text-sky-700 underline shrink-0"
              >
                {c.isActive ? '無効にする' : '有効に戻す'}
              </button>
            </div>
          ))}
          {coupons.length === 0 && (
            <p className="text-center text-gray-500 py-4 text-sm">チケットはまだありません</p>
          )}
        </div>
      </div>
    </main>
  )
}
