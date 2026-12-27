'use client'

// AICHI AIR BASE 予約システム 総合仕様書
// （システム仕様書・要件定義書・基本設計書・機能仕様書・運用マニュアル）
// 実装に変更を加えた際は、このページも合わせて更新すること

import { useEffect, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

// 管理画面ログイン状態（sessionStorage）を購読する。SSR中は未ログイン扱い
function subscribeNoop() {
  return () => {}
}
function authedSnapshot(): boolean {
  return !!sessionStorage.getItem('adminPassword')
}
function ownerSnapshot(): boolean {
  return sessionStorage.getItem('ftIsOwner') === '1'
}

const UPDATED = '2026-12-27'

// ownerOnly: true の章はオーナーのみ表示（技術情報）。
// 管理者には業務に必要な章（要件定義・機能仕様・運用マニュアル）だけを表示する
const SECTIONS: { id: string; label: string; ownerOnly: boolean }[] = [
  { id: 'overview', label: '本書について', ownerOnly: false },
  { id: 'requirements', label: '要件定義（予約ルール）', ownerOnly: false },
  { id: 'architecture', label: 'システム構成', ownerOnly: true },
  { id: 'features', label: '機能仕様', ownerOnly: false },
  { id: 'database', label: 'データベース設計', ownerOnly: true },
  { id: 'api', label: 'API一覧', ownerOnly: true },
  { id: 'operations', label: '運用マニュアル', ownerOnly: false },
  { id: 'history', label: '主要な変更履歴', ownerOnly: true },
]

const ACTIVITIES = [
  ['貸切業務利用（charter）', '1社', '1社', '¥55,000/枚（5枚¥180,000・10枚¥300,000）', '会社単位の貸切。確定日は他区分の予約不可（埋まり表示）'],
  ['国家資格講座利用（course）', '3名', '10名', '講座料金に含む（講座申込時にチケット発行）', '国家資格取得講座の実技利用'],
  ['訓練会参加（meetup）', '回ごとに設定', '回ごとに設定', '¥3,000/枚', '当社が登録した開催日だけ申込可（テーマ・時間・内容つき）。相乗り可。開催日は貸切を受け付けない'],
]

const DB_TABLES: { name: string; desc: string; cols: [string, string][] }[] = [
  {
    name: 'ft_users',
    desc: '利用者アカウント',
    cols: [
      ['id', 'UUID / 主キー'],
      ['name', '氏名（必須）'],
      ['company_name', '法人名（任意）'],
      ['email', 'メールアドレス（一意・ログインID）'],
      ['phone / birthdate', '電話番号・生年月日'],
      ['password_hash', 'scrypt形式 "salt:hash"（null=旧アカウント未設定）'],
    ],
  },
  {
    name: 'ft_activities',
    desc: '利用区分マスタ（貸切・講座・訓練会）',
    cols: [
      ['slug', 'charter / course / meetup'],
      ['min_participants', '最低催行人数（確定の条件）'],
      ['max_participants', '定員'],
      ['sort / is_active', '表示順・有効フラグ'],
    ],
  },
  {
    name: 'ft_requests',
    desc: '予約申込',
    cols: [
      ['activity_id / date / user_id', '区分・日付・申込者'],
      ['party_size', '人数（貸切は社数）'],
      ['status', 'active（有効）/ cancelled（利用者キャンセル）/ rejected（受付停止・不成立）'],
    ],
  },
  {
    name: 'ft_dates',
    desc: '日付×区分ごとの管理者判断',
    cols: [
      ['activity_id / date', '区分・日付（複合一意）'],
      ['operator_status', 'none（未判断）/ approved（確定）/ rejected（受付停止）'],
    ],
  },
  {
    name: 'ft_coupons',
    desc: 'チケット（利用券）',
    cols: [
      ['code', 'チケットコード（8桁小文字英数字・i/l/o/0/1除外・大小文字区別なし照合）'],
      ['activity_id', '使用可能区分（null=全区分）'],
      ['remaining_uses', '残回数（予約で消費・返却で復元）'],
      ['ticket_order_id', '発行元の注文'],
      ['expires_at', '有効期限（発行から6ヶ月）'],
    ],
  },
  {
    name: 'ft_request_coupons',
    desc: '予約×チケットの紐付け（1予約=複数チケット可）',
    cols: [['request_id / coupon_id / uses', '予約・チケット・消費回数']],
  },
  {
    name: 'ft_sessions',
    desc: '訓練会の開催日（1日1回）。登録した日だけ訓練会の申込を受け付ける',
    cols: [
      ['date / theme', '開催日（重複不可）・テーマ（カレンダーに表示）'],
      ['start_time / end_time / description', '時間・内容の説明（利用者のポップアップに表示）'],
      ['min_participants / max_participants', '回ごとの最低催行人数・定員（部がある回の定員は部の定員の合計）'],
    ],
  },
  {
    name: 'ft_session_parts',
    desc: '訓練会の「部」（午前の部・午後の部など。1つの開催日に0〜3個）。部がある回は申込で参加する部を選ぶ',
    cols: [
      ['session_id / sort / name', '開催日・並び順・名前'],
      ['start_time / end_time / target / capacity', '時間・対象と内容・部ごとの定員'],
    ],
  },
  {
    name: 'ft_campaigns / ft_campaign_claims',
    desc: '無料チケットのキャンペーンと、受け取りの記録（1キャンペーンにつき1人1枚）',
    cols: [
      ['slug / name / deadline / is_active', 'リンクの末尾・名前・受け取り期限（その日の終わりまで）・受付中か'],
      ['claims: user_id / coupon_id / phone_digits', '受け取った人・発行したチケット・電話番号（数字のみ。同じ番号の別アカウントには出さない）'],
    ],
  },
  {
    name: 'ft_ticket_orders / ft_ticket_order_items',
    desc: 'ショップ注文（チケット・講座）',
    cols: [
      ['price_jpy / status', '金額・pending（支払い待ち・振込待ち）/ paid / cancelled（振込の注文の取り消し）'],
      ['payment_method', 'card（Stripe）/ bank_transfer（会社の口座へ直接振込・Stripe は通さない）'],
      ['transfer_deadline / paid_at', '振込期限（注文から7日）・支払い済みになった日時'],
      ['shop_product_id / course_item_id', '購入対象（利用券 or 講座）'],
    ],
  },
  {
    name: 'ft_course_items',
    desc: '国家資格講座の料金マスタ（機体×資格×経験の組み合わせ約20項目+限定解除）',
    cols: [['machine / license / experience / days / price_jpy', '機体・資格・経験・日数・料金']],
  },
  {
    name: 'ft_shop_products',
    desc: '利用券マスタ（4種）',
    cols: [['name / activity_slug / uses / price_jpy', '商品名・対象区分・発行枚数・価格']],
  },
  {
    name: 'ft_admins',
    desc: '管理者アカウント',
    cols: [
      ['name / birthdate / phone / email', '登録情報（メールはログインID・一意）'],
      ['password_hash', 'scrypt（null=旧方式・要招待コード再登録）'],
      ['is_active', '無効化フラグ（無効=ログイン不可・通知対象外）'],
      ['is_owner', 'オーナー権限フラグ'],
    ],
  },
  {
    name: 'ft_admin_invites',
    desc: '管理者招待コード（使い捨て・7日有効）',
    cols: [['code / expires_at / used_by_admin_id / used_at', 'コード・期限・使用者・使用日時']],
  },
  {
    name: 'ft_admin_sessions',
    desc: '管理者ログインセッション（30日有効）',
    cols: [['token / admin_id / expires_at', 'Bearerトークン・管理者・期限']],
  },
  {
    name: 'ft_password_resets',
    desc: 'パスワード再設定トークン（利用者・管理者共用、1時間有効・使い捨て）',
    cols: [['token / kind / target_id / expires_at / used_at', 'トークン・user|admin・対象・期限・使用済']],
  },
  {
    name: 'ft_code_failures',
    desc: 'チケットコード誤入力の記録（10分間に10回で一時ブロック）',
    cols: [['user_id / ip / created_at', '試行者の記録']],
  },
]

const APIS: [string, string, string, string][] = [
  ['POST', '/api/ft/users', '不要', '利用者登録（旧アカウントは同メール再登録で引き継ぎ）'],
  ['POST', '/api/ft/login', '不要', '利用者ログイン'],
  ['POST', '/api/ft/password-reset/request', '不要', 'パスワード再設定リンクの申請（利用者・管理者共用）'],
  ['POST', '/api/ft/password-reset/confirm', '不要', '新パスワードの設定（管理者は全セッション失効）'],
  ['GET', '/api/ft/calendar', '不要', '月別カレンダー（区分ごとの申込数・状態）'],
  ['POST', '/api/ft/requests', '不要', '予約申込（人数分のチケットコード必須・過去日不可・当日可）'],
  ['POST', '/api/ft/requests/cancel', '不要', '申込キャンセル（確定後は不可・チケット自動返却・管理者へ通知）'],
  ['GET', '/api/ft/mine', '不要', '自分の申込一覧'],
  ['GET', '/api/ft/my-tickets', '不要', '自分のチケット一覧'],
  ['GET', '/api/ft/course-items', '不要', '講座料金マスタ'],
  ['GET', '/api/ft/shop/products', '不要', '利用券マスタ'],
  ['POST', '/api/ft/contact', '不要', 'お問い合わせ受付（info@ へ転送・受付メール自動返信・ハニーポット付き）'],
  ['POST', '/api/ft/shop/checkout', '不要', 'ショップ購入（カード=Stripe Checkout / 銀行振込=振込先を案内して振込待ち）'],
  ['GET/POST', '/api/ft/campaigns/[slug]', '不要', '無料チケットのキャンペーンの内容・受け取り（会員1人1枚）'],
  ['GET/POST', '/api/admin/ft/campaigns', '管理者', 'キャンペーンの一覧（受け取った人つき）・登録・変更'],
  ['GET/POST/DELETE', '/api/admin/ft/sessions', '管理者', '訓練会の開催日の一覧・登録・変更・削除（申込のある日は削除不可）'],
  ['GET/POST', '/api/admin/ft/transfers', '管理者', '銀行振込の注文の一覧・入金確認済み（チケット発行）・取り消し'],
  ['GET', '/api/ft/shop/orders/[id]', '不要', '注文状況（購入完了画面用）'],
  ['POST', '/api/webhooks/stripe', 'Stripe署名', '決済完了→チケット発行（銀行振込は async_payment_succeeded）'],
  ['GET', '/api/ft/cron/reminders', 'CRON_SECRET', '毎朝9時JST: 前日リマインダー+期限切れ仮予約の整理'],
  ['GET/PATCH', '/api/admin/ft', '管理者', '予約一覧の取得 / 承認・受付停止・取り消し（scope=activity|date）'],
  ['GET/POST/PATCH', '/api/admin/ft/coupons', '管理者', 'チケット一覧・発行・無効化'],
  ['POST', '/api/admin/ft/admins', '招待コード', '管理者登録（登録後そのままログイン状態）'],
  ['GET', '/api/admin/ft/admins', '管理者', '管理者一覧'],
  ['PATCH', '/api/admin/ft/admins', 'オーナー', '管理者の有効化/無効化・オーナー権限の付与/解除'],
  ['POST', '/api/admin/ft/login', '不要', '管理者ログイン第1段階（PW検証→確認コードをメール送信・アカウントロック付き）'],
  ['POST', '/api/admin/ft/login/verify', '不要', '管理者ログイン第2段階（確認コード検証→セッション発行）'],
  ['GET/POST', '/api/admin/ft/invites', 'オーナー', '招待コードの一覧・発行'],
]

const MAILS: [string, string, string][] = [
  ['予約申込時', '申込者・管理者全員', '申込内容の受付確認 / 新規申込の通知（合計人数付き）'],
  ['予約確定時', '申込者全員・管理者全員', '確定のお知らせ / 確定サマリー+受付停止の注意'],
  ['受付停止時', '対象の申込者・管理者全員', '取り消しとチケット返却の案内 / 停止範囲と取消件数の共有'],
  ['利用者キャンセル時（確定前）', '管理者全員', '誰が・いつ・何人分をキャンセルしたか'],
  ['利用の前日 朝9時', '確定予約の申込者・管理者全員', '明日のご利用案内 / 確定予約サマリー'],
  ['予約不成立時（翌朝9時）', '対象の申込者', '催行人数未達で不成立・チケット返却の案内'],
  ['パスワード再設定申請時', '申請者', '再設定リンク（1時間有効・1回のみ）'],
  ['お問い合わせ送信時', 'info@flytribe.co.jp・問い合わせ者', '内容の転送（返信先=問い合わせ者）/ 受付確認の自動返信'],
]

const SECTION_CLS = 'bg-white rounded-2xl shadow p-6 mb-6 scroll-mt-20'
const H2_CLS = 'text-xl font-bold text-gray-800 mb-4 border-l-4 border-sky-500 pl-3'
const H3_CLS = 'font-bold text-gray-700 mt-5 mb-2'
const P_CLS = 'text-sm text-gray-700 leading-relaxed mb-2'
const TABLE_CLS = 'w-full text-sm border-collapse mb-3'
const TH_CLS = 'bg-sky-50 text-left text-gray-600 font-medium px-3 py-2 border border-gray-200'
const TD_CLS = 'px-3 py-2 border border-gray-200 text-gray-700 align-top'

export default function SpecPage() {
  const router = useRouter()
  // 管理画面にログイン済みの場合のみ表示する（未ログインはダッシュボードへ）
  const authed = useSyncExternalStore(subscribeNoop, authedSnapshot, () => false)
  const isOwner = useSyncExternalStore(subscribeNoop, ownerSnapshot, () => false)

  useEffect(() => {
    if (!authed) router.replace('/booking/dashboard')
  }, [authed, router])

  // 表示する章と番号（管理者はオーナー専用章を除いて連番になる）
  const visible = SECTIONS.filter((s) => isOwner || !s.ownerOnly)
  const numOf = (id: string) => visible.findIndex((s) => s.id === id) + 1
  const heading = (id: string) => {
    const s = SECTIONS.find((x) => x.id === id)
    return `${numOf(id)}. ${s?.label ?? ''}`
  }

  if (!authed) {
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center">
        <p className="text-gray-500">確認中...</p>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="max-w-4xl mx-auto">
        <Link href="/booking/dashboard" className="text-sm text-gray-500 hover:text-sky-700">
          ← 管理画面に戻る
        </Link>
        <h1 className="text-2xl font-bold text-gray-800 mt-3 mb-1">
          AICHI AIR BASE 予約システム {isOwner ? '総合仕様書' : '運用マニュアル'}
        </h1>
        <p className="text-sm text-gray-500 mb-6">
          最終更新: {UPDATED} ／ 対象: AICHI AIR BASE ドローン飛行場予約システム（flytribe.co.jp 移行準備中）
        </p>

        {/* 目次 */}
        <div className={SECTION_CLS}>
          <h2 className={H2_CLS}>目次</h2>
          <ul className="grid sm:grid-cols-2 gap-1 text-sm">
            {visible.map((s, i) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-sky-600 hover:underline">
                  {i + 1}. {s.label}
                </a>
              </li>
            ))}
          </ul>
        </div>

        {/* 1. 本書について */}
        <section id="overview" className={SECTION_CLS}>
          <h2 className={H2_CLS}>{heading('overview')}</h2>
          <p className={P_CLS}>
            本書はAICHI AIR BASE 予約システムの要件定義・システム仕様・基本設計・機能仕様・運用手順をまとめた総合仕様書です。
            対象読者は運営管理者（オーナー・管理者）および保守開発者です。
          </p>
          <p className={P_CLS}>
            本システムはドローン飛行場「AICHI AIR BASE」の予約受付・チケット販売・予約管理を行う Web アプリケーションです。
            利用者は日本語話者を想定し、UI・通知はすべて日本語です。
          </p>
        </section>

        {/* 2. 要件定義 */}
        <section id="requirements" className={SECTION_CLS}>
          <h2 className={H2_CLS}>{heading('requirements')}</h2>

          <h3 className={H3_CLS}>■ 業務要件</h3>
          <p className={P_CLS}>
            飛行場は1日1組（1区分）のみが利用できる単一資源である。利用形態は以下の3区分で、
            いずれも「事前にチケット（利用券）を購入 → カレンダーから日付を選んで申込 → 管理者の承認で確定」という流れをとる。
          </p>
          <table className={TABLE_CLS}>
            <thead>
              <tr>
                {['利用区分', '最低催行', '定員', 'チケット価格', '備考'].map((h) => (
                  <th key={h} className={TH_CLS}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ACTIVITIES.map((row) => (
                <tr key={row[0]}>
                  {row.map((c, i) => (
                    <td key={i} className={TD_CLS}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className={H3_CLS}>■ 予約確定の要件</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1 mb-2">
            <li>人数が最低催行人数に達しても<strong>自動確定はしない</strong>。管理者の承認操作によってのみ確定する</li>
            <li>承認は最低催行人数到達が条件。同日に他区分が確定済みの場合は承認できない（二重確定の防止）</li>
            <li>いずれかの区分で確定した日は、他の区分では「埋まり」として予約不可になる</li>
            <li>当日の申込・当日の承認は可能</li>
          </ul>

          <h3 className={H3_CLS}>■ キャンセルポリシー</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1 mb-2">
            <li>確定前: 利用者は申込をキャンセルできる（チケット自動返却）</li>
            <li>確定後: 利用者都合のキャンセルは不可（システム上も操作をブロック）。キャンセルされた場合チケットは返還されない</li>
            <li>天候不良・事業者都合で利用できない場合: 管理者が受付停止にすることでチケットを返還する</li>
            <li>申込時に上記ポリシーの同意ポップアップを表示し、同意した場合のみ申込できる</li>
          </ul>

          <h3 className={H3_CLS}>■ 非機能要件</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1">
            <li>日本語のみ対応（多言語不要）。スマートフォン・PC 両対応のレスポンシブUI</li>
            <li>個人情報（氏名・連絡先）は管理者のみ閲覧可。パスワードは scrypt でハッシュ化保存</li>
            <li>カード情報は Stripe が保持し、本システムでは保存しない</li>
          </ul>
        </section>

        {/* 3. システム構成 */}
        {isOwner && (
        <section id="architecture" className={SECTION_CLS}>
          <h2 className={H2_CLS}>{heading('architecture')}</h2>

          <h3 className={H3_CLS}>■ 技術スタック</h3>
          <table className={TABLE_CLS}>
            <tbody>
              {[
                ['フレームワーク', 'Next.js（App Router）+ React + TypeScript + Tailwind CSS'],
                ['ホスティング', 'Vercel（GitHub の main ブランチへの push で自動デプロイ）'],
                ['データベース', 'Supabase（PostgreSQL）。テーブルはすべて ft_ プレフィックス'],
                ['決済', 'カード: Stripe（Webhook でチケット発行）／銀行振込: 会社の口座（瀬戸信用金庫）へ直接振込・管理者が入金確認して発行（振込先は src/lib/bank.ts）'],
                ['メール送信', 'Resend（送信元 noreply@flytribe.co.jp・DNS は GMO サーバー側で認証済み）'],
                ['定時処理', 'Vercel Cron（毎朝9時JST → /api/ft/cron/reminders）'],
                ['リポジトリ', 'github.com/becarter131/flytribe-booking'],
                ['本番URL', 'https://flytribe-booking.vercel.app（flytribe.co.jp へ移行予定）'],
              ].map(([k, v]) => (
                <tr key={k}>
                  <th className={`${TH_CLS} w-36`}>{k}</th>
                  <td className={TD_CLS}>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className={H3_CLS}>■ 環境変数（Vercel に設定・値は本書に記載しない）</h3>
          <table className={TABLE_CLS}>
            <tbody>
              {[
                ['NEXT_PUBLIC_SUPABASE_URL / ANON_KEY', 'Supabase 接続情報（公開可）'],
                ['SUPABASE_SERVICE_ROLE_KEY', 'サーバー側DB操作用（秘匿）'],
                ['ADMIN_PASSWORD', 'オーナー用（非常用）ログインパスワード'],
                ['STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET', 'Stripe 決済・Webhook 署名検証'],
                ['RESEND_API_KEY / MAIL_FROM', 'メール送信'],
                ['CRON_SECRET', '定時処理エンドポイントの認証'],
                ['DASHBOARD_BASIC_USER / DASHBOARD_BASIC_PASS', '管理画面のベーシック認証（共通ゲート）'],
              ].map(([k, v]) => (
                <tr key={k}>
                  <th className={`${TH_CLS} w-80 font-mono text-xs`}>{k}</th>
                  <td className={TD_CLS}>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        )}

        {/* 4. 機能仕様 */}
        <section id="features" className={SECTION_CLS}>
          <h2 className={H2_CLS}>{heading('features')}</h2>

          <h3 className={H3_CLS}>■ 画面一覧</h3>
          <table className={TABLE_CLS}>
            <thead>
              <tr>
                {['URL', '画面', '主な機能'].map((h) => (
                  <th key={h} className={TH_CLS}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ['/booking', 'トップ', '3区分の入口・ログイン状態表示'],
                ['/booking/services/[区分]', 'サービス詳細', '各区分の料金・利用の流れ・施設案内（敷地範囲/入場方法/電気・建物 ※一部【仮】）'],
                ['/booking/contact', 'お問い合わせ', '氏名・メール・電話(任意)・内容 → info@flytribe.co.jp へ転送+受付メール自動返信'],
                ['/booking/legal/*', '法務3ページ', '特商法表記（株式会社フライトライブ）・利用規約・プライバシーポリシー（全ページフッターからリンク）'],
                ['/booking/register', '会員登録', '氏名・法人名(任意)・メール・電話・生年月日・パスワード(8+)'],
                ['/booking/login', 'ログイン', 'メール+パスワード。パスワード再設定への導線あり'],
                ['/booking/reset-password', 'パスワード再設定', '利用者・管理者共用（?kind=admin で管理者向け）'],
                ['/booking/reserve/[区分]', '予約カレンダー', '月間カレンダー・申込（人数分のチケットコード入力・同意ポップアップ）・自分の申込一覧・キャンセル'],
                ['/booking/shop', 'ショップ', '利用券4種・国家資格講座の購入（カード/銀行振込）。貸切セットは自主管理規則の同意モーダル必須'],
                ['/booking/tickets', 'マイチケット', '保有チケットの残回数・有効期限'],
                ['/booking/dashboard', '管理画面', '予約一覧・承認/受付停止・カレンダー管理・チケット管理・オーナー管理'],
                ['/booking/dashboard/spec', '総合仕様書', '本ページ'],
              ].map(([u, n, f]) => (
                <tr key={u}>
                  <td className={`${TD_CLS} font-mono text-xs whitespace-nowrap`}>{u}</td>
                  <td className={`${TD_CLS} whitespace-nowrap`}>{n}</td>
                  <td className={TD_CLS}>{f}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className={H3_CLS}>■ 予約の状態遷移</h3>
          <p className={P_CLS}>日付×区分ごとの状態は以下の5種類。カレンダー・管理画面で色分け表示される。</p>
          <table className={TABLE_CLS}>
            <thead>
              <tr>
                {['状態', '色', '条件'].map((h) => (
                  <th key={h} className={TH_CLS}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ['空き（blank）', '灰', '有効な申込がない'],
                ['仮予約（tentative）', '黄', '1名以上の申込があるが未確定'],
                ['確定（confirmed）', '緑', '管理者が承認した（人数だけでは確定しない）'],
                ['受付停止（rejected）', '赤', '管理者が停止した（申込は取り消し・チケット返却）'],
                ['埋まり（occupied）', '濃灰', '同日に他区分が確定している（予約不可）'],
              ].map(([s, c, cond]) => (
                <tr key={s}>
                  <td className={`${TD_CLS} whitespace-nowrap`}>{s}</td>
                  <td className={TD_CLS}>{c}</td>
                  <td className={TD_CLS}>{cond}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className={H3_CLS}>■ 受付停止の2つの範囲</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1 mb-2">
            <li><strong>予約一覧から（区分単位）</strong>: その申し込み（区分×日付）だけを停止。承認済みの他区分には影響しない</li>
            <li><strong>カレンダー管理から（日付単位）</strong>: その日の全3区分を一括停止（悪天候などで丸1日止める場合）</li>
            <li>いずれも対象申込のチケットを自動返却し、申込者へメール通知する。停止した申込は一覧にグレーで残り「受付停止を取り消す」で解除できる（取り消された申込自体は復活しない）</li>
          </ul>

          <h3 className={H3_CLS}>■ チケット（利用券）仕様</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1 mb-2">
            <li>コードは8桁の小文字英数字（紛らわしい i/l/o/0/1 を除外）。照合は大小文字を区別しない</li>
            <li>有効期限は発行から6ヶ月。予約申込には人数分のコードが必要（同一コードの複数入力で残回数をまとめて消費可）</li>
            <li>セット券（5枚・10枚）は1回券コードを枚数分発行する</li>
            <li>誤入力対策: 10分間に10回失敗でそのユーザー/IPを一時ブロック</li>
            <li>返却条件: 確定前キャンセル・受付停止・予約不成立（催行人数未達で日付超過）で自動返却</li>
          </ul>

          <h3 className={H3_CLS}>■ 認証・権限</h3>
          <table className={TABLE_CLS}>
            <thead>
              <tr>
                {['役割', 'ログイン方法', 'できること'].map((h) => (
                  <th key={h} className={TH_CLS}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ['利用者', 'メール+パスワード（scrypt）', '予約申込・キャンセル（確定前）・ショップ購入・マイチケット'],
                ['管理者', 'メール+パスワード（30日セッション）。登録にはオーナー発行の招待コードが必須', '予約の承認・受付停止・カレンダー管理・チケット発行/無効化・管理者一覧の閲覧'],
                ['オーナー', '管理者と同じ（is_owner フラグで自動判定）', '管理者の権限すべて+招待コード発行・管理者の無効化/有効化・オーナー権限の付与/解除'],
                ['非常用', 'ログイン画面「オーナー用」タブ+環境変数のパスワード', 'オーナーと同等（全オーナーがログイン不能時の復旧用）'],
              ].map(([r, l, c]) => (
                <tr key={r}>
                  <td className={`${TD_CLS} whitespace-nowrap`}>{r}</td>
                  <td className={TD_CLS}>{l}</td>
                  <td className={TD_CLS}>{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={P_CLS}>
            補足: 最後の有効なオーナーの降格・無効化はシステムがブロックする。管理者を無効化すると既存セッションは即失効し、通知メールの対象からも外れる。
            パスワード再設定はメールで1時間有効の使い捨てリンクを送付（管理者の再設定時は全セッション失効）。
          </p>

          <h3 className={H3_CLS}>■ セキュリティ対策（クレジット決済のための多層防御）</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1">
            <li><strong>カード情報を保持しない</strong>: 決済は Stripe のホスト型画面で完結し、カード番号等は当システムに保存されない</li>
            <li><strong>管理画面へのアクセス制限</strong>: /booking/dashboard 配下に HTTP ベーシック認証（middleware・環境変数 DASHBOARD_BASIC_USER/PASS）</li>
            <li><strong>管理者ログインの2段階認証</strong>: パスワード認証後、メールで6桁の確認コード（10分有効・使い捨て）を送信し、検証後にセッション発行</li>
            <li><strong>アカウントロック</strong>: 管理者ログインは直近10分に10回失敗で一時ロック（ft_admin_login_failures）</li>
            <li><strong>チケットコードの誤入力対策</strong>: 10分に10回失敗で一時ブロック（ft_code_failures）</li>
            <li><strong>脆弱性診断</strong>: GitHub Actions で毎週 npm audit（依存パッケージの脆弱性を自動検査）</li>
            <li><strong>入力検証・XSS/SQLi対策</strong>: 全API入力を Zod で検証、Supabase のパラメータ化クエリ・React の自動エスケープ</li>
            <li><strong>カードテスティング対策</strong>: Stripe が有効性確認の回数を自動制限（Stripe Checkout 利用）</li>
            <li>公開ディレクトリに機密ファイルを置かない構成（Next.js/Vercel）。ファイルアップロード機能なし</li>
          </ul>

          <h3 className={H3_CLS}>■ メール通知一覧</h3>
          <table className={TABLE_CLS}>
            <thead>
              <tr>
                {['タイミング', '宛先', '内容'].map((h) => (
                  <th key={h} className={TH_CLS}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MAILS.map(([t, to, body]) => (
                <tr key={t}>
                  <td className={`${TD_CLS} whitespace-nowrap`}>{t}</td>
                  <td className={TD_CLS}>{to}</td>
                  <td className={TD_CLS}>{body}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className={H3_CLS}>■ 定時処理（毎朝9時 日本時間）</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1">
            <li><strong>前日リマインダー</strong>: 明日が確定済みの予約の申込者へ案内メール、管理者へ確定予約サマリー</li>
            <li><strong>期限切れ仮予約の整理</strong>: 確定しないまま日付が過ぎた申込を受付停止にし、チケットを自動返却して申込者へ不成立メールを送信（確定済みの過去予約は対象外）</li>
          </ul>
        </section>

        {/* 5. データベース設計 */}
        {isOwner && (
        <section id="database" className={SECTION_CLS}>
          <h2 className={H2_CLS}>{heading('database')}</h2>
          <p className={P_CLS}>
            Supabase（PostgreSQL）。全テーブルに ft_ プレフィックス。新テーブル作成時は
            service_role への権限付与（grant）を忘れないこと（自動付与が効かない環境のため）。
          </p>
          {DB_TABLES.map((t) => (
            <div key={t.name} className="mb-4">
              <p className="text-sm font-bold text-gray-800 font-mono">{t.name}</p>
              <p className="text-xs text-gray-500 mb-1">{t.desc}</p>
              <table className={TABLE_CLS}>
                <tbody>
                  {t.cols.map(([c, d]) => (
                    <tr key={c}>
                      <th className={`${TH_CLS} w-72 font-mono text-xs`}>{c}</th>
                      <td className={TD_CLS}>{d}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
        )}

        {/* 6. API一覧 */}
        {isOwner && (
        <section id="api" className={SECTION_CLS}>
          <h2 className={H2_CLS}>{heading('api')}</h2>
          <div className="overflow-x-auto">
            <table className={TABLE_CLS}>
              <thead>
                <tr>
                  {['メソッド', 'パス', '認証', '概要'].map((h) => (
                    <th key={h} className={TH_CLS}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {APIS.map(([m, p, a, d]) => (
                  <tr key={`${m}${p}`}>
                    <td className={`${TD_CLS} font-mono text-xs whitespace-nowrap`}>{m}</td>
                    <td className={`${TD_CLS} font-mono text-xs whitespace-nowrap`}>{p}</td>
                    <td className={`${TD_CLS} whitespace-nowrap`}>{a}</td>
                    <td className={TD_CLS}>{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={P_CLS}>
            管理者認証は Authorization: Bearer ヘッダー（セッショントークン or 非常用パスワード）。
            「オーナー」はオーナー権限のあるセッションのみ許可。
          </p>
        </section>
        )}

        {/* 7. 運用マニュアル */}
        <section id="operations" className={SECTION_CLS}>
          <h2 className={H2_CLS}>{heading('operations')}</h2>

          <h3 className={H3_CLS}>■ 日常の予約管理（最重要）</h3>
          <ol className="list-decimal pl-5 text-sm text-gray-700 space-y-1 mb-2">
            <li>新規申込のメール通知を受けたら管理画面の予約一覧を確認する</li>
            <li>最低催行人数に達した申込を「確定にする」で承認（申込者全員と管理者へ自動通知）</li>
            <li>
              <strong className="text-red-600">
                同じ日付に他の申し込みが残っている場合は、必ずそれぞれ「受付停止にする」を実行する
              </strong>
              （停止しないと承認されなかった利用者のチケットが返却されず、クレームの原因になる）
            </li>
            <li>悪天候などで丸1日止める場合はカレンダー管理から「この日を受付停止にする（全区分）」を使う</li>
          </ol>

          <h3 className={H3_CLS}>■ チケットの発行・管理</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1 mb-2">
            <li>通常はショップでの購入時に自動発行される（カード=即時、銀行振込=管理画面で「入金確認済み」を押したとき）</li>
            <li>発行と同時に、購入者へチケットコードのメール、管理者へ購入の通知が送られる</li>
            <li>手動発行（特典・補償など）は管理画面のチケット管理から。用途をメモ欄に必ず記載する</li>
            <li>不要になったチケットは無効化できる。残回数0のチケットは表示切替で非表示にできる</li>
          </ul>

          <h3 className={H3_CLS}>■ 管理者アカウントの管理（オーナーのみ）</h3>
          <ol className="list-decimal pl-5 text-sm text-gray-700 space-y-1 mb-2">
            <li>オーナーパネルで「＋招待コードを発行」（7日有効・1回のみ使用可）</li>
            <li>コードを新しい管理者に渡し、ログイン画面の「新規登録」タブから登録してもらう</li>
            <li>退職などの際は管理者一覧から「無効化」（即座にログイン不可・通知対象外になる）</li>
            <li>オーナー権限の追加は「👑付与」から。最後のオーナーは降格・無効化できない</li>
          </ol>

          <h3 className={H3_CLS}>■ トラブル対応</h3>
          <table className={TABLE_CLS}>
            <thead>
              <tr>
                {['症状', '対応'].map((h) => (
                  <th key={h} className={TH_CLS}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ['サイト全体が 500 エラー', 'Supabase の無料枠自動ポーズの可能性。Supabase ダッシュボードでプロジェクトを再開（Restore）する。復旧まで数分かかり、その間 521 エラーが出ることがある'],
                ['パスワードを忘れた（利用者・管理者）', 'ログイン画面の「パスワードをお忘れの方はこちら」から再設定メールを送信'],
                ['オーナー全員がログイン不能', 'ログイン画面「オーナー用」タブから非常用パスワードでログインし、招待コードで再登録する'],
                ['メールが届かない', 'Resend の送信ログを確認。迷惑メールフォルダの案内も行う。DNS は GMO サーバー側（お名前.com の画面ではない）で設定されている点に注意'],
                ['決済したのにチケットが発行されない', 'Stripe ダッシュボードで Webhook の配信状況を確認（失敗時は Stripe が自動リトライする）。銀行振込は入金確認後の発行'],
                ['誤って受付停止にした', '「受付停止を取り消す」で解除。ただし取り消された申込は復活しないため、利用者に再申込を依頼する（チケットは返却済み）'],
              ].map(([s, a]) => (
                <tr key={s}>
                  <td className={`${TD_CLS} w-52`}>{s}</td>
                  <td className={TD_CLS}>{a}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className={H3_CLS}>■ 正式ローンチ前の残タスク</h3>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1">
            <li>Stripe 本番アカウントの審査・本番キーへの切り替え（現在テストモード）＋本番 Webhook の再作成</li>
            <li>Vercel Pro プランへの切り替え（商用利用）</li>
            <li>Supabase 有料プラン化（無料枠は放置で自動停止するため）</li>
            <li>サービス詳細ページの【仮】項目（敷地・入場方法・設備）の正式文面への差し替え</li>
            <li>貸切セット券の自主管理規則の正式文面への差し替え（現在は仮文面）</li>
            <li>銀行振込は会社の口座への直接振込（2026-12-01〜）。入金は口座で確認し、管理画面の「振込待ちの注文」で入金確認済みにする</li>
            <li>テスト用チケット（01〜99）とテスト用アカウント・テスト予約の削除</li>
          </ul>
          <p className={P_CLS}>
            対応済み: 特商法表記・利用規約・プライバシーポリシー（/booking/legal/*・2026-07-19）
          </p>
        </section>

        {/* 8. 変更履歴 */}
        {isOwner && (
        <section id="history" className={SECTION_CLS}>
          <h2 className={H2_CLS}>{heading('history')}</h2>
          <table className={TABLE_CLS}>
            <tbody>
              {[
                ['2026-12-27', '請求書・領収書・発注書から「免税事業者のため適格請求書を発行できません」の備考をやめた（インボイス登録を行う方針のため。ft_drone_shop.doc_issuer.note を空にした）。登録番号は doc_issuer.invoiceNo に入れると領収書にだけ「登録番号：T…」と出る。請求書と発注書には出さない。番号は取得後に入れる'],
                ['2026-12-27', '貸切業務利用にオプションを追加（税込: テニスコート隣接の土地(B) 4,000円/日、椅子・机 100円/1点、プロジェクター 1,000円/日、機体レンタル・講師派遣は別途見積りの相談欄。プレハブは貸切に含む）。申込時に選び ft_requests.options に保存、申込メールと管理画面の申込内容に表示。定義は src/lib/charter.ts。管理画面に「🧾 請求書・領収書」（/booking/dashboard/billing）を追加。貸切の予約から、または予約なしで作り、行の追加（控除はマイナスの単価）と数量の増減をして保存し、請求書または領収書として印刷（PDF保存）する。保存先は ft_billing_docs、入金済みの印あり。予約から作ると基本料金は「貸切利用券で支払い済み」の0円の行になり、卸価格で請求する相手は単価を直す（docs/db/ft_billing.sql）'],
                ['2026-12-27', '貸切利用券（1枚）の価格を54,000円から55,000円（税込）に変更（ft_shop_products.price_jpy と貸切業務利用の案内ページ）。関連会社が税別50,000円（税込55,000円）で案内している同条件の価格に合わせた。5枚・10枚セットは変更なし'],
                ['2026-12-26', '機体販売の管理画面に領収書と発注書を追加（/booking/dashboard/drones/doc/[注文ID]/receipt と /po）。注文の内容から下書きを作り、画面上で宛名・但し書き・単価などを直してから印刷（PDFに保存）する。直した内容は保存しない。発注書は仕入先あてで、単価は定価×掛率（初期値90%、端末に記憶）。発行者の情報と社印は ft_drone_shop.doc_issuer / doc_seal に置き、管理者用のAPIだけが返す（リポジトリには置かない）'],
                ['2026-12-26', '機体販売ショップの注文で受け取り方を選べるようにした（宅配／飛行場で受け取り。ft_drone_orders.delivery）。飛行場受け取りは送料0円・住所の入力なしで、機体（category = drone）1台につき時間貸し1時間の無料チケットを1枚付ける。枚数は注文時に pass_count に入れ、入金確認（ft_drone_confirm）で ft_hourly_passes に発行する（有効期限は発行から6か月）。会員のショップ画面に枚数と期限を表示。時間貸しの予約でチケットを使う処理は未実装'],
                ['2026-12-26', '特定商取引法に基づく表記に機体販売ショップの内容を追加（送料・支払方法は銀行振込のみ・引き渡し時期・返品と交換）。送料の金額は ft_drone_shop の設定を読んで表示するので、管理画面で変えると表記も変わる。返品の方針は「初期不良は到着後7日以内の連絡で交換、お客様都合の返品・交換は不可」。ショップの画面の下にも同じ方針と表記へのリンクを置いた'],
                ['2026-12-26', '機体販売ショップに送料を追加。全国一律800円、商品の合計が11,000円以上は無料、Care Refresh だけの注文は0円（金額は ft_drone_shop.shipping_fee_jpy / free_shipping_min_jpy に置き、管理画面「🛒 機体販売」の「送料」で変えられる）。注文の送料は ft_drone_orders.shipping_jpy、total_jpy は送料込みの振込金額。ポイントは送料を除いた金額の1%（ft_drone_confirm も同じ式）。沖縄・離島は別途連絡と画面に記載'],
                ['2026-12-26', '機体販売ショップにかごを追加。複数の商品をまとめて1回で注文でき、振込も1回になる。かごの中身は端末の localStorage（ftDroneCart）に置く。注文の明細は ft_drone_orders.items（jsonb: productId / name / unitPriceJpy / quantity）に入れ、価格と商品名は注文時にデータベースの値で確定する。1商品は5個まで、1注文は20種類まで。ポイントは合計金額の1%'],
                ['2026-12-26', '機体販売ショップに DJI Care Refresh（26点）とアクセサリー（76点）、機体セット3点を追加。商品の種類 ft_drone_products.category（drone / care / accessory）を追加し、利用者画面と管理画面で種類を切り替えて表示する。お届け先はお名前・電話を会員情報から、郵便番号と住所は前回の注文（ft_users.ship_zip / ship_address）から自動で入れる'],
                ['2026-12-25', '機体販売ショップに案内用リンクを追加（/booking/drones?k=<鍵>）。公開前でも、このリンクを開いた人は商品を見られ、会員登録かログインをすれば注文できる（管理者による許可の操作は不要）。ログインした会員が正しい鍵で開くと drone_buyer が自動で付き、次からは鍵なしで開ける。鍵は ft_drone_shop.invite_key に置き、管理画面「🛒 機体販売」に表示・コピー・作り直しのボタンがある。作り直すと前のリンクは無効になる。鍵は端末の localStorage（ftDroneKey）に覚え、ログイン後は ftReturnTo でこのページへ戻す'],
                ['2026-12-25', '機体販売ショップを、公開前でも指定した会員にだけ見せられるようにした。会員ごとの印 ft_users.drone_buyer を追加（時間貸しの試作の印 hourly_tester とは別）。管理画面「🛒 機体販売」の「見せる会員」で切り替える。非公開の間は、この印のある会員がログインしたときだけ商品が見え、注文できる'],
                ['2026-12-21', '機体販売ショップを追加（/booking/drones・公開前は非公開）。DJI 公式ストアの定価をもとにドローン本体とセット51点を ft_drone_products に登録。支払いは銀行振込のみ（クレジットカードなし）、1注文＝1商品×数量（最大5）、お届け先を入力。注文は ft_drone_orders、振込待ち→入金確認済み→発送済み（または取り消し）。管理画面「🛒 機体販売」（/booking/dashboard/drones）で入金確認を押すと、購入金額の1%（1円未満切り捨て）を ft_point_ledger に kind=purchase で付与する（ft_drone_confirm が状態の変更と付与を1つの処理で行い、同じ注文には2回付かない）。商品の価格と掲載、ショップの公開もこの画面で切り替える。非公開の間は hourly_tester の会員にだけ商品が見える'],
                ['2026-12-21', '経営方針にログイン不要の直リンクを追加（/hoshin/<鍵>）。URL の末尾の鍵を知っている人だけが読め、鍵が違えば「ページがありません」になる。鍵そのものは保存せず、ハッシュだけを ft_strategy_keys に置く（is_active を false にすればそのリンクを止められる）。検索に出さない設定。表示は管理画面のページと共通の部品 StrategyView'],
                ['2026-12-21', '経営方針のページを追加（/booking/dashboard/strategy・オーナー専用。管理画面の上部に「🧭 経営方針」のリンク、オーナーにだけ表示）。本文はデータベースの ft_strategy_docs にだけ置き、コードには書かない（このリポジトリは公開のため）。更新のたびに1行足し、最新の行を表示する。読み出しは /api/admin/ft/strategy（オーナーの認証が必要）。「ChatGPT用にコピー」で全文をコピーできる'],
                ['2026-12-20', '時間貸し利用の試作を追加（どこからもリンクしていない。利用者 /booking/hourly・管理 /booking/dashboard/hourly・料金の説明 /price-preview）。管理者が営業日（既定 9〜16時・1枠の定員15人）を登録し、会員が1時間の枠ごとに予約する。料金は税込で一般2,750円・卒業生2,200円（会員ごとの卒業生の印で決まる）。同じ枠の人数が1人増えるごとに全員へ220ポイント（上限1,100）、各枠で最初に予約した人へ330ポイントを、利用日の翌朝の定時処理で付与（人数は取り消されていない予約の数）。ポイントは1ポイント1円で時間貸しの料金に使え、最後の出入りから12か月で失効。キャンセルは利用日の3日前の23:59まで・1時間あたり220円の手数料。管理者の「営業を中止」は全額返金。試作のため決済は行わず（payment_mode=test）、予約できるのは管理画面で「試作の利用」を許可した会員だけ。通知メール: 予約・キャンセル・同じ枠に人が増えたとき・気になる日に予約が入ったとき・ポイント付与・前日の案内・営業中止。天気の判定（前日17時の定時処理 /api/ft/cron/weather）は記録と管理者への知らせだけで、自動では中止しない（予報は Open-Meteo。本番で使う前に有料プランへ切り替える）。表は ft_hourly_days / ft_hourly_bookings / ft_hourly_slots / ft_point_ledger / ft_hourly_watches / ft_hourly_weather / ft_hourly_reports、処理はデータベースの関数 ft_hourly_book / cancel / close / settle（docs/db/ft_hourly.sql）。金額の定数は src/lib/hourly.ts とデータベースの関数の両方にある'],
                ['2026-12-02', '無料チケットのキャンペーンを追加: 管理画面「無料チケットのキャンペーン」で名前・リンクの末尾・受け取り期限を登録し、共通のリンク /booking/campaign/<末尾> を公式LINEなどで配る。開いた会員に訓練会1回分のチケット（有効6か月）を1人1枚発行（同じ電話番号の別アカウントには出さない・枚数の上限なし）。未ログインの人は会員登録・ログイン後に受け取りページへ戻る。受け取ったチケットはマイチケットに表示。前日のお知らせメールに、来られなくなった場合の連絡先を追記'],
                ['2026-12-02', '訓練会に「部」を追加（午前の部・午後の部など。開催日ごとに0〜3個、名前・時間・対象と内容・定員）。部がある回は、申込欄で参加する部にチェックを入れる（複数選んでもチケットは1名1枚）。定員は部ごと、確定は1日まとめて。予約一覧と開催日の一覧に部ごとの人数、申込者ごとに選んだ部を表示。メールに「参加する部」を記載。申込が参加する部は ft_requests.part_ids'],
                ['2026-12-02', 'システムの名前を「フライトライブ予約システム」から「AICHI AIR BASE 予約システム」に変更（予約トップの見出し・タブの題名・メールの署名・パスワード再設定の件名・お問い合わせの差出人名）。予約や購入のメールの差出人名は Vercel の環境変数 MAIL_FROM で決まる。訓練会の主催者表記を「当社」から「株式会社フライトライブ」に変更'],
                ['2026-12-02', '「飛行会利用」を「訓練会参加」に変更（商品名は訓練会参加券）。訓練会は当社が登録した開催日だけ申込できる方式に変更: 管理画面「訓練会の開催日」で日付・テーマ・時間・内容・最低催行人数・定員を登録（ft_sessions）。利用者のカレンダーは開催日以外 ✕、開催日にテーマを表示し、押すと内容のポップアップから申込。開催日は貸切の予約を受け付けない（講座は従来どおり確定時に止まる）。申込・確定・前日のメールにテーマと時間を記載'],
                ['2026-12-01', '銀行振込を Stripe 経由から会社の口座への直接振込に変更（Stripe の銀行振込は顧客登録なしでは使えず、一度も動いていなかった）。注文時に振込先・金額・期限（7日）を画面とメールで案内し、管理画面の「振込待ちの注文」で入金確認済みにするとチケットを発行。購入完了メール（購入者へチケットコード・管理者へ購入通知）を追加（カード決済にも適用）。注文の状態に cancelled を追加'],
                ['2026-07-12', '大幅拡張: ログイン認証・ショップ（利用券/講座・銀行振込）・チケット制予約・管理者承認確定・8桁コード・受付停止の一括化'],
                ['2026-07-13', 'メール通知の本稼働（Resend・noreply@flytribe.co.jp）'],
                ['2026-07-18', '管理者アカウントを招待コード制の個別ログインへ刷新'],
                ['2026-07-19', 'オーナーのフラグ制移行・パスワード再設定・受付停止の2スコープ化（区分単位/日付単位）・停止申込のグレーアウト表示・申込時の同意ポップアップ・カレンダーの申込数表示・通知拡充（確定時管理者通知・前日リマインダー・キャンセル/停止の管理者通知）・期限切れ仮予約の自動整理・本仕様書の作成'],
                ['2026-08-26', 'flytribe.co.jp 移行準備: 予約システムを /ja/... から /booking/... へ移設（旧URLは301リダイレクト）・ルート / に公式サイトを新設・お知らせ/ブログ機能（ft_posts・公開側 /news・管理は「お知らせ管理」ページ）'],
              ].map(([d, c]) => (
                <tr key={d}>
                  <th className={`${TH_CLS} w-28 whitespace-nowrap`}>{d}</th>
                  <td className={TD_CLS}>{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-gray-400 mt-4">
            本仕様書は実装と同じリポジトリで管理されています（src/app/booking/(admin)/dashboard/spec/page.tsx）。
            機能を変更した際は本書も更新してください。
          </p>
        </section>
        )}
      </div>
    </main>
  )
}
