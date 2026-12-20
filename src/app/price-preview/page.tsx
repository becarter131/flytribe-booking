import type { Metadata } from 'next'

// 時間貸しの料金紹介ページの下書き。どこからもリンクせず、検索にも出さない。
// 内容が固まったら /price へ移す
export const metadata: Metadata = {
  title: 'ドローン飛行場 利用料金（下書き）｜AICHI AIR BASE',
  robots: { index: false, follow: false },
}

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`

const GENERAL = 2750 // 一般・1時間（税込）
const GRADUATE = 2200 // スクール卒業生・1時間（税込）
const POINT_PER_PERSON = 220 // 1人増えるごとの還元
const MAX_STEPS = 5 // 還元の上限（6人以上は同じ）

// 予約人数ごとの還元と実質料金
const TIERS = [1, 2, 3, 4, 5, 6].map((n) => {
  const pt = Math.min(n - 1, MAX_STEPS) * POINT_PER_PERSON
  return { n, pt, general: GENERAL - pt, graduate: GRADUATE - pt }
})
const BEST = TIERS[TIERS.length - 1]
const FIRST_BONUS = 330 // 各時間帯で最初に予約した人への追加還元
const CANCEL_FEE = 220 // キャンセル手数料（1時間あたり）
const CANCEL_DAYS = 3 // 何日前までキャンセルできるか

const POINT_NOTES = [
  ['1ポイント＝1円', 'として次回以降の飛行場利用に使えます。'],
  ['', 'お友達同士はもちろん、別々に予約した方も人数に含まれます。'],
  ['', '予約後に他の方の予約が増えた場合も還元対象です。'],
  ['', 'ポイントでのお支払いでも同様にポイントが貯まります。'],
  ['', '一番乗りボーナスは、人数に応じた還元に上乗せして付与されます。'],
  ['', 'ポイントはご利用日の翌朝に付与されます。'],
  ['', '有効期限は最後のポイント付与・利用から12か月です。'],
] as const

// 天候による営業中止の基準（前日17時に、1時間の枠ごとに判定）
const WEATHER_RULES = [
  ['降水確率', '50%以上'],
  ['予想降水量', '1時間に1mm以上'],
  ['天気', '雨・雪・雷雨'],
  ['予想風速', '5m/s以上'],
] as const

const STEPS = [
  ['日時を選択', 'カレンダーで空き状況・予約人数を確認'],
  ['予約・決済', '1時間単位で予約し、クレジットカードで事前決済'],
  ['フライト', 'ご予約の時間内で自由に飛行練習'],
  ['ポイント獲得', '翌朝、各時間帯の確定予約人数に応じて還元'],
] as const

export default function PricePreviewPage() {
  return (
    <main className="min-h-screen bg-sky-50 text-gray-800">
      <p className="bg-amber-100 border-b border-amber-300 text-amber-900 text-sm text-center px-4 py-2">
        ⚠️ このページは準備中の下書きです。料金・内容は予定であり、変更になる場合があります。
      </p>

      {/* 最上部のキャッチコピー */}
      <header className="bg-gradient-to-br from-sky-700 to-blue-900 text-white">
        <div className="max-w-3xl mx-auto px-4 py-10 text-center">
          <p className="text-xs tracking-widest text-sky-200 font-semibold">AICHI AIR BASE</p>
          <h1 className="text-2xl sm:text-3xl font-bold mt-2">ドローン飛行場 利用料金</h1>

          <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white/10 border border-white/25 px-4 py-5">
              <p className="text-sm text-sky-100">一般</p>
              <p className="mt-1 font-bold">
                <span className="text-base">実質</span>
                <span className="text-4xl sm:text-5xl mx-1">{(BEST.general - FIRST_BONUS).toLocaleString('ja-JP')}</span>
                <span className="text-base">円〜／時間</span>
              </p>
            </div>
            <div className="rounded-2xl bg-amber-400 text-sky-950 px-4 py-5 shadow-lg">
              <p className="text-sm font-semibold">スクール卒業生</p>
              <p className="mt-1 font-bold">
                <span className="text-base">実質</span>
                <span className="text-4xl sm:text-5xl mx-1">{(BEST.graduate - FIRST_BONUS).toLocaleString('ja-JP')}</span>
                <span className="text-base">円〜／時間</span>
              </p>
            </div>
          </div>

          <p className="text-xl sm:text-2xl font-bold mt-7">仲間が増えるほど、もっとお得に。</p>
          <p className="text-sm text-sky-100 leading-relaxed mt-2">
            おひとりでのご予約でも、同じ時間帯に仲間が集まれば
            <br className="hidden sm:block" />
            全員がポイント還元の対象に。
          </p>
          <p className="text-xs text-sky-200 leading-relaxed mt-4">
            ※最安の金額は、その時間帯に最初に予約し、6人以上が集まった場合の実質料金です（税込・1時間あたり）。
          </p>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        {/* 基本料金 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-xl font-bold text-sky-900">基本料金</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-sky-100 text-sky-900">
                  <th className="text-left font-semibold px-3 py-2 rounded-l-lg">区分</th>
                  <th className="text-right font-semibold px-3 py-2">1時間</th>
                  <th className="text-right font-semibold px-3 py-2">2時間</th>
                  <th className="text-right font-semibold px-3 py-2 rounded-r-lg">3時間</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-gray-200">
                  <td className="px-3 py-3">一般</td>
                  {[1, 2, 3].map((h) => (
                    <td key={h} className="px-3 py-3 text-right tabular-nums">
                      {yen(GENERAL * h)}
                    </td>
                  ))}
                </tr>
                <tr className="bg-amber-50">
                  <td className="px-3 py-3 font-semibold">スクール卒業生</td>
                  {[1, 2, 3].map((h) => (
                    <td key={h} className="px-3 py-3 text-right font-bold text-amber-700 tabular-nums">
                      {yen(GRADUATE * h)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5">
            🎓 スクール卒業生は、何度でも1時間あたり{yen(GENERAL - GRADUATE)}引き！
          </p>
        </section>

        {/* 人数に応じたポイント還元 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-xl font-bold text-sky-900">人数に応じたポイント還元</h2>
          <p className="text-sm leading-relaxed mt-2">
            <strong>一緒に飛ばす人が増えるほど、みんながお得に！</strong>
            <br />
            同じ時間帯の予約が1人増えるごとに、全員に{POINT_PER_PERSON}ポイントを追加還元します（最大
            {BEST.pt.toLocaleString('ja-JP')}ポイント）。
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-sky-100 text-sky-900">
                  <th className="font-semibold px-2 py-2 rounded-l-lg">予約人数</th>
                  <th className="text-right font-semibold px-2 py-2">ポイント還元</th>
                  <th className="text-right font-semibold px-2 py-2">
                    一般
                    <br />
                    実質料金
                  </th>
                  <th className="text-right font-semibold px-2 py-2 rounded-r-lg">
                    卒業生
                    <br />
                    実質料金
                  </th>
                </tr>
              </thead>
              <tbody>
                {TIERS.map((t) => {
                  const best = t.n === BEST.n
                  return (
                    <tr key={t.n} className={best ? 'bg-amber-50 font-bold' : 'border-b border-gray-200'}>
                      <td className="px-2 py-3 text-center">
                        {t.n}人{best && '以上'}
                      </td>
                      <td className="px-2 py-3 text-right text-sky-700 tabular-nums">
                        {t.pt === 0 ? '―' : `${t.pt.toLocaleString('ja-JP')}pt`}
                      </td>
                      <td className="px-2 py-3 text-right tabular-nums">{yen(t.general)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{yen(t.graduate)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500 leading-relaxed mt-3">
            ※すべて税込・1人1時間あたりの料金です。
            <br />
            ※実質料金は還元ポイントを全額利用した場合の金額です。
          </p>
        </section>

        {/* 一番乗りボーナス */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-xl font-bold text-sky-900">🥇 一番乗りボーナス</h2>
          <p className="text-sm leading-relaxed mt-2">
            <strong>誰もいない時間帯でも、最初の1人になるとお得！</strong>
            <br />
            各時間帯で最初に予約した方に、{FIRST_BONUS}ポイントを追加で還元します。後から予約が増えれば、人数に応じた還元もそのまま受け取れます。
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-sky-100 text-sky-900">
                  <th className="font-semibold px-2 py-2 rounded-l-lg">
                    最終的な
                    <br />
                    予約人数
                  </th>
                  <th className="text-right font-semibold px-2 py-2">
                    還元
                    <br />
                    合計
                  </th>
                  <th className="text-right font-semibold px-2 py-2">
                    一般
                    <br />
                    実質料金
                  </th>
                  <th className="text-right font-semibold px-2 py-2 rounded-r-lg">
                    卒業生
                    <br />
                    実質料金
                  </th>
                </tr>
              </thead>
              <tbody>
                {TIERS.map((t) => {
                  const best = t.n === BEST.n
                  return (
                    <tr key={t.n} className={best ? 'bg-amber-50 font-bold' : 'border-b border-gray-200'}>
                      <td className="px-2 py-3 text-center">
                        {t.n}人{best && '以上'}
                      </td>
                      <td className="px-2 py-3 text-right text-sky-700 tabular-nums">
                        {(t.pt + FIRST_BONUS).toLocaleString('ja-JP')}pt
                      </td>
                      <td className="px-2 py-3 text-right tabular-nums">{yen(t.general - FIRST_BONUS)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{yen(t.graduate - FIRST_BONUS)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500 leading-relaxed mt-3">
            ※各時間帯で最初に予約した方の、1時間あたりの金額です（税込）。
            <br />
            ※最初に予約した方がキャンセルした場合は、次に早く予約した方が対象になります。
          </p>
        </section>

        {/* ポイントについて */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-xl font-bold text-sky-900">ポイントについて</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed list-disc pl-5 marker:text-sky-600">
            {POINT_NOTES.map(([bold, text]) => (
              <li key={text}>
                {bold && <strong>{bold}</strong>}
                {text}
              </li>
            ))}
          </ul>
        </section>

        {/* ご利用方法 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-xl font-bold text-sky-900">ご利用方法</h2>
          <ol className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {STEPS.map(([title, body], i) => (
              <li key={title} className="flex gap-3 rounded-xl border border-sky-100 bg-sky-50 px-3 py-3">
                <span className="shrink-0 w-9 h-9 rounded-full bg-sky-700 text-white font-bold flex items-center justify-center">
                  {i + 1}
                </span>
                <div>
                  <p className="font-semibold text-sky-900">{title}</p>
                  <p className="text-sm text-gray-600 leading-relaxed mt-0.5">{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* キャンセルについて */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-xl font-bold text-sky-900">キャンセルについて</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <tbody>
                <tr className="border-b border-gray-200">
                  <th className="text-left font-semibold px-3 py-3 bg-sky-50 w-2/5">ご利用日の{CANCEL_DAYS}日前の23:59まで</th>
                  <td className="px-3 py-3">
                    キャンセルできます。1時間あたり{yen(CANCEL_FEE)}の手数料を差し引いて返金します。
                  </td>
                </tr>
                <tr className="border-b border-gray-200">
                  <th className="text-left font-semibold px-3 py-3 bg-sky-50">それ以降（{CANCEL_DAYS - 1}日前の0:00から当日）</th>
                  <td className="px-3 py-3">キャンセル・返金はできません。</td>
                </tr>
                <tr>
                  <th className="text-left font-semibold px-3 py-3 bg-sky-50">悪天候などで当飛行場が営業を中止した場合</th>
                  <td className="px-3 py-3">全額を返金します（手数料はかかりません）。</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500 leading-relaxed mt-3">
            ※例：土曜日のご利用なら、水曜日の23:59までキャンセルできます。
            <br />
            ※直前のキャンセルをなくすことで、カレンダーに表示される予約人数を確かなものにしています。
          </p>
        </section>

        {/* 天候による営業中止 */}
        <section className="bg-white rounded-2xl shadow-sm p-5">
          <h2 className="text-xl font-bold text-sky-900">☔ 天候による営業中止</h2>
          <p className="text-sm leading-relaxed mt-2">
            <strong>雨や強風の予報なら、自動で中止・全額返金。</strong>
            <br />
            ご利用日の前日17時に、1時間の時間帯ごとに天気予報を確認します。下の基準にひとつでも当てはまる時間帯は営業を中止し、その時間帯の料金を全額返金します。
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-sky-100 text-sky-900">
                  <th className="text-left font-semibold px-3 py-2 rounded-l-lg">項目</th>
                  <th className="text-left font-semibold px-3 py-2 rounded-r-lg">中止になる基準</th>
                </tr>
              </thead>
              <tbody>
                {WEATHER_RULES.map(([item, rule]) => (
                  <tr key={item} className="border-b border-gray-200 last:border-0">
                    <td className="px-3 py-3">{item}</td>
                    <td className="px-3 py-3 font-semibold">{rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-4 space-y-2 text-sm leading-relaxed list-disc pl-5 marker:text-sky-600">
            <li>中止は時間帯ごとに決まります。午前が中止でも、午後は営業する場合があります。</li>
            <li>中止になった時間帯は、判定に使った予報の数値とあわせてメールでお知らせします。</li>
            <li>当日に天候が急変した場合は、当飛行場の判断で残りの時間帯を中止し、全額返金します。</li>
          </ul>
          <p className="text-xs text-gray-500 leading-relaxed mt-3">
            ※判定は、前日17時時点の当社指定の気象データ（気象庁の予報データに基づくもの）で行います。その後の予報の変化や、ほかの天気予報サービスの内容とは異なる場合があります。
          </p>
        </section>

        <p className="text-center text-xs text-gray-400 pb-6">株式会社フライトライブ｜AICHI AIR BASE</p>
      </div>
    </main>
  )
}
