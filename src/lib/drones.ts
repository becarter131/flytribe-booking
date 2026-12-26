// 機体販売ショップで、画面とサーバーの両方が使う決まり

export const POINT_RATE = 0.01 // 購入金額に対するポイントの割合
export const MAX_QUANTITY = 5 // 1回の注文で、1つの商品を買える数
export const MAX_CART_LINES = 20 // 1回の注文に入れられる商品の種類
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

// 注文の明細（1注文に複数の商品。ft_drone_orders.items に入れる）
export interface DroneOrderItem {
  productId?: string | null
  name: string
  unitPriceJpy: number | null
  quantity: number
}
// メール用の商品の行
export const itemMailLines = (items: DroneOrderItem[]): string[] =>
  items.length === 1
    ? [`商品: ${items[0].name} × ${items[0].quantity}`]
    : ['商品:', ...items.map((i) => `  ・${i.name} × ${i.quantity}`)]
// 件名や一覧用の短い呼び名
export const itemsLabel = (items: DroneOrderItem[]): string =>
  items.length === 0 ? '' : items.length === 1 ? `${items[0].name} × ${items[0].quantity}` : `${items[0].name} ほか${items.length - 1}点`

// 送料。送る物がない注文（Care Refresh だけ）は0円、商品の合計が基準額以上なら無料
export const shippingFor = (subtotalJpy: number, hasPhysical: boolean, feeJpy: number, freeMinJpy: number) =>
  hasPhysical && subtotalJpy < freeMinJpy ? feeJpy : 0

// 受け取り方。飛行場受け取りは送料なしで、機体1台につき時間貸し1時間の無料チケットを付ける（入金確認時に発行）
export type DroneDelivery = 'ship' | 'pickup'
export const DELIVERY_LABEL: Record<DroneDelivery, string> = { ship: '宅配', pickup: '飛行場で受け取り' }
export const PASS_MONTHS = 6 // 無料チケットの有効期限（発行から）
