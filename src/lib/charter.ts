// 貸切業務利用のオプション（金額はすべて税込）。
// 申込時に選んでもらい、利用後に請求書で精算する。数量は請求書の画面で直せる

export interface CharterOptionDef {
  key: 'landB' | 'chair' | 'desk' | 'projector'
  label: string
  unitJpy: number
  unitLabel: string
  max: number // 1 のものは「使う／使わない」
}

export const CHARTER_OPTIONS: CharterOptionDef[] = [
  { key: 'landB', label: 'テニスコート隣接の土地（B）', unitJpy: 4000, unitLabel: '1日', max: 1 },
  { key: 'chair', label: '椅子', unitJpy: 100, unitLabel: '1脚', max: 100 },
  { key: 'desk', label: '机', unitJpy: 100, unitLabel: '1台', max: 50 },
  { key: 'projector', label: 'プロジェクター', unitJpy: 1000, unitLabel: '1日', max: 1 },
]

// 予約に保存する形（ft_requests.options）。other は機体レンタル・講師派遣など、別途見積りの相談
export interface CharterOptions {
  landB?: number
  chair?: number
  desk?: number
  projector?: number
  other?: string
}

export interface BillingRow {
  name: string
  quantity: number
  unitJpy: number
}

// 選ばれたオプションを、請求書の行にする
export function optionRows(o: CharterOptions | null | undefined): BillingRow[] {
  if (!o) return []
  return CHARTER_OPTIONS.filter((d) => (o[d.key] ?? 0) > 0).map((d) => ({
    name: d.label,
    quantity: Math.min(d.max, o[d.key] ?? 0),
    unitJpy: d.unitJpy,
  }))
}

export const rowsTotal = (rows: BillingRow[]) => rows.reduce((s, r) => s + r.quantity * r.unitJpy, 0)

// メール・一覧に出す行
export function optionLines(o: CharterOptions | null | undefined): string[] {
  const rows = optionRows(o)
  const lines = rows.map((r) => `・${r.name} × ${r.quantity}（${(r.quantity * r.unitJpy).toLocaleString('ja-JP')}円）`)
  if (o?.other) lines.push(`・その他のご相談（別途お見積り）: ${o.other}`)
  if (lines.length === 0) return []
  return [`オプション（税込・ご利用後にご請求）: 合計 ${rowsTotal(rows).toLocaleString('ja-JP')}円`, ...lines]
}

// 請求書の画面で1回押すと足せる行（追加と控除）
export const BILLING_PRESETS: BillingRow[] = [
  { name: '貸切利用（1日）', quantity: 1, unitJpy: 30000 },
  ...CHARTER_OPTIONS.map((d) => ({ name: d.label, quantity: 1, unitJpy: d.unitJpy })),
  { name: 'プレハブ不使用（控除）', quantity: 1, unitJpy: -4000 },
]
