// 銀行振込の振込先（会社の口座へ直接振り込んでもらう）。
// 口座を変えるときはここだけ直せば、画面とメールの両方に反映される
export const BANK_ACCOUNT = {
  bank: '瀬戸信用金庫',
  branch: '本店営業部',
  type: '普通',
  number: '0926333',
  holder: 'カ）フライトライブ',
} as const

// 振込期限（注文からの日数）
export const TRANSFER_DEADLINE_DAYS = 7

// メール・画面に出す振込先の行
export function bankLines(): string[] {
  return [
    `金融機関: ${BANK_ACCOUNT.bank}`,
    `支店: ${BANK_ACCOUNT.branch}`,
    `口座種別: ${BANK_ACCOUNT.type}`,
    `口座番号: ${BANK_ACCOUNT.number}`,
    `口座名義: ${BANK_ACCOUNT.holder}`,
  ]
}

// 日本時間の「2026年12月8日」表記
export function jstDateLabel(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`
}
