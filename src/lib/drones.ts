// 機体販売ショップで、画面とサーバーの両方が使う決まり

export const POINT_RATE = 0.01 // 購入金額に対するポイントの割合
export const MAX_QUANTITY = 5 // 1回の注文で買える数
export const MAX_PENDING_ORDERS = 3 // 1人が同時に持てる振込待ちの注文

// 付与されるポイント（1円未満切り捨て）。入金確認時の計算（ft_drone_confirm）と同じ式
export const pointsFor = (totalJpy: number) => Math.floor(totalJpy * POINT_RATE)

export const SERIES_ORDER = ['Mavic', 'Air', 'Mini', 'Lito', 'Flip', 'Neo', 'Avata', 'Inspire', '共通', 'その他']

// 商品の種類（画面の切り替え）
export type DroneCategory = 'drone' | 'care' | 'accessory'
export const CATEGORY_ORDER: DroneCategory[] = ['drone', 'care', 'accessory']
export const CATEGORY_LABEL: Record<DroneCategory, string> = {
  drone: '機体',
  care: 'Care Refresh',
  accessory: 'アクセサリー',
}

export type DroneOrderStatus = 'pending' | 'paid' | 'shipped' | 'cancelled'
export const STATUS_LABEL: Record<DroneOrderStatus, string> = {
  pending: 'お振込み待ち',
  paid: 'ご入金確認済み（発送準備中）',
  shipped: '発送済み',
  cancelled: '取り消し',
}
