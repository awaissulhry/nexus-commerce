'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, ChevronRight, CircleHelp, Download, FileText, List, Plus, RotateCcw, Ruler, Send, Shield, Shirt } from 'lucide-react'
import { Card, Field, KeyValue, SummaryTable, Tabs } from '@nexus/ui/components'
import { Button, Input, Pill, Skeleton } from '@nexus/ui/primitives'
import { formatDayTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { AnswerLine, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { StoreImage } from '../../../../../lib/store-address/StoreImage'
import { SHEET_NAMESPACES, sheetPartWords, useSheetSay } from '../../../../../lib/product-sheet/sheet-words'
import { Place } from '../../../../../lib/stand-still/Place'
import { TabLink } from '../../../../../lib/tab-link/TabLink'
import { FootWaits } from '../../../../shell/FootWaits'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import { Loading, ReadFailed } from '../../../neworder/view/parts'
import { useOrderingWords } from '../../../neworder/words'
import { agreedPriceText, NS } from '../../model'
import { ASK_STATE_TONE, bandPictureOf, CHANGE_MAX, materialOf, sizesAnswerOf, type PortalMeasures, type PortalProductPage, type ProductRound, type ProductTab, type ChangeAsksCard, type TechPackCard as TechPackCardModel } from '../product-model'
// owr-s4-7 (round 38 techPortalCard): the card "Tech pack" of the customer's OWN design.
import { TechPackCard } from './TechPackCard'
import { NS as SAMPLES_NS, roundTone } from '../../../samples/model'
import { sized } from '../../../../../lib/size'
import '../../catalogue.css'

/** The page's own words (owb-pd4, S4 settle 10: new words in a new catalogue). */
export const PRODUCT_NS = 'portal-product'

export interface ProductPageModel {
  state: 'loading' | 'error' | 'missing' | 'ready'
  tab: ProductTab
  page: PortalProductPage | null
  /** owr-s4-34 (full list row 12): "Ask the factory for a change" — the customer's own asks and the field (only when it may ask now). */
  asks?: ChangeAsksCard | null
  /** owr-s4-14b (item 10; design prod.js:112 `recTabs` in the page): each tab's address — the tabs stand on the page under the band. */
  tabs: readonly { readonly id: ProductTab; readonly href: string }[]
  /** Its sample rounds; null: being read; 'failed': not read. */
  rounds?: readonly ProductRound[] | null | 'failed'
  /** What is still read beside the product: its sizes and materials; its orders, by how many there are (null: they are here). Absent: nothing. */
  reading?: { readonly sizes: boolean; readonly orders: number | null }
  /** The order button: its words' key, why it waits (words), or null; absent: no button (a product that is not read). */
  order?: { readonly key: string; readonly held: string | null } | null
  /** owr-s4-14b (item 10; design prod.js:82): the portal's Agreed prices page for a person who may open it; null: no button. */
  agreedHref: string | null
  /** owr-s4-7: the card "Tech pack" — only on the customer's OWN design; null (or absent): no card (the range, a 404). */
  techPacks?: TechPackCardModel | null
}

/**
 * owr-s4-7: what the card "Tech pack" asks of its container. owr-s4-14b: "Ask for the change" goes to its address (New order's request).
 * owr-s4-18 (A12): "Download the sheet" asks its container to download the sheet PDF at once (no printable page, no new tab).
 */
export interface TechPackHandlers {
  onOrder?: () => void
  onSheet?: () => void
  onTechPackRetry?: () => void
  onTechPackDownload?: (id: string) => void
  /** owr-s4-34: sends the words of "Ask for the change"; true when the factory has the ask (the field empties). */
  onAskChange?: (words: string) => Promise<boolean>
}

/**
 * owb-pd4 step 4.5 (gap G9; design § 5q, § 5r "Customer") — the customer's product page: one small head (the picture, each fact
 * once, Your price only with the price grain, "Order again") and tabs under it — Orders, Sizes & measurements, Tech pack, Samples, Ask for a
 * change; nothing to type but the ask. Never a
 * cost, a revision, a route or the factory's product code; another customer's product never reaches it (the read answers 404). It
 * draws one model and fetches nothing (ProductPage.tsx reads).
 */
export function ProductPageView({ model, onRetry, ...handlers }: { model: ProductPageModel; onRetry?: () => void } & TechPackHandlers) {
  return (
    // owr-s4-20c: + the sheet's words (lib/product-sheet sheet-words: the office's sheet says the same parts)
    <WithMessages namespaces={[NS, PRODUCT_NS, SAMPLES_NS, 'orders', 'ds-words', ...SHEET_NAMESPACES]}>
      <Body model={model} onRetry={onRetry} {...handlers} />
    </WithMessages>
  )
}

function Body({ model, onRetry, ...handlers }: { model: ProductPageModel; onRetry?: () => void } & TechPackHandlers) {
  const t = useT(PRODUCT_NS)
  if (model.state === 'loading')
    return (
      <>
        <FootWaits />
        <Loading rows={4} />
      </>
    )
  if (model.state !== 'ready' || !model.page) return <ReadFailed title={t(model.state === 'missing' ? 'state.missing' : 'state.failed')} onRetry={model.state === 'error' ? onRetry : undefined} />
  const { page } = model
  const count: Partial<Record<ProductTab, number>> = { orders: page.orderCount ?? undefined, samples: Array.isArray(model.rounds) && model.rounds.length > 0 ? model.rounds.length : undefined, change: model.asks?.rows.length || undefined }
  const tabs = model.tabs.map(({ id, href }) => ({ id, label: t(`tab.${id}`), href, ...(count[id] ? { count: count[id] } : {}) }))
  return (
    <div className="fw-pt fw-pprod">
      <Head page={page} model={model} onOrder={handlers.onOrder} />
      <Tabs ariaLabel={t('tab.label')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" linkAs={TabLink} />
      {model.tab === 'orders' ? (
        <OrdersTab page={page} reading={model.reading?.orders ?? null} />
      ) : model.tab === 'sizes' ? (
        <SizesTab page={page} reading={model.reading?.sizes ?? false} />
      ) : model.tab === 'papers' ? (
        <PapersTab model={model} {...handlers} />
      ) : model.tab === 'samples' ? (
        <SamplesTab rounds={model.rounds ?? null} />
      ) : (
        <ChangeAsks asks={model.asks ?? null} onAsk={handlers.onAskChange} />
      )}
    </div>
  )
}

/** What the product is and the one press: the picture, then its sizes, colours, leather, protection and price once each, and "Order again". */
function Head({ page, model, onOrder }: { page: PortalProductPage; model: ProductPageModel; onOrder?: () => void }) {
  const t = useT(PRODUCT_NS)
  const words = useOrderingWords()
  const picture = bandPictureOf(page)
  const reading = model.reading?.sizes ?? false
  const material = page.leathers.length > 0 ? { text: page.leathers.join(' · ') } : (materialOf(page) ?? (reading ? { key: 'notChosen' as const } : null))
  const sizes = sizesAnswerOf(page)
  /** "Not chosen yet" is said once that is read; until then the line has its place, so what stands after it does not move. */
  const unread = (words: string) => <span className="fw-pprod-muted">{reading ? <Place>{words}</Place> : words}</span>
  const facts = [
    {
      label: t('overview.sizes.title'),
      value:
        sizes.kind === 'mtm' ? (
          t('overview.sizes.mtm')
        ) : sizes.kind === 'none' ? (
          unread(t('overview.sizes.none'))
        ) : (
          <ul className="fw-pprod-sizes" aria-label={t('overview.sizes.title')}>
            {page.sizes.list.map((size) => (
              <li key={size} className="fw-pprod-size">
                {sized(size)}
              </li>
            ))}
          </ul>
        ),
    },
    ...(page.colours.length > 0 ? [{ label: t('head.colours'), value: page.colours.join(' · ') }] : []),
    ...(material ? [{ label: t('overview.facts.materials'), value: 'text' in material ? material.text : unread(t(`overview.facts.${material.key}`)) }] : []),
    ...(page.protective ? [{ label: t('overview.facts.protection'), value: page.ppe?.class ? t('overview.facts.ceClass', { class: page.ppe.class }) : <span className="fw-pprod-muted">{t('overview.facts.noClass')}</span> }] : []),
    // MONEY WALL: a person without the price right has no price row at all.
    ...(page.price
      ? [
          {
            label: t('overview.price.title'),
            value: (
              <>
                <YourPrice price={page.price} />
                {model.agreedHref ? (
                  <Link className="fw-pprod-link" href={model.agreedHref}>
                    {t('overview.price.agreed')}
                  </Link>
                ) : null}
              </>
            ),
          },
        ]
      : []),
  ]
  return (
    <Card padded className="fw-pprod-head">
      <span className="fw-pprod-pic">{picture ? <StoreImage src={picture} alt={page.name} decoding="async" /> : <Shirt size={48} aria-hidden />}</span>
      <div className="fw-pprod-headtext">
        <KeyValue className="fw-pprod-kv" items={facts} />
        {page.last ? (
          <p className="fw-pprod-last">
            <Link className="fw-pprod-link" href={page.last.href}>
              {t('list.last', { order: page.last.number ?? t('list.anOrder'), day: words.day(page.last.day), count: page.last.pieces })}
            </Link>
          </p>
        ) : null}
        {model.order ? (
          <Button size="lg" variant="primary" className="fw-pprod-order" heldReason={model.order.held} onClick={() => onOrder?.()}>
            {page.last ? <RotateCcw size={16} aria-hidden /> : <Plus size={16} aria-hidden />} {t(model.order.key)}
          </Button>
        ) : null}
      </div>
    </Card>
  )
}

/** As many as the tab shows at most (the page's read). */
const ORDERS_SHOWN = 6

function OrdersTab({ page, reading }: { page: PortalProductPage; /** How many are still read; null: they are here. */ reading: number | null }) {
  const t = useT(PRODUCT_NS)
  const orders = page.orders ?? []
  if (orders.length === 0 && reading !== null)
    return (
      <div className="fw-pprod-rows" role="status" aria-busy="true" aria-label={t('tab.orders')}>
        <FootWaits />
        {Array.from({ length: Math.min(Math.max(reading, 1), ORDERS_SHOWN) }, (_, row) => (
          <Skeleton key={row} height={55} />
        ))}
      </div>
    )
  if (orders.length === 0) return <p className="fw-pprod-empty">{t('overview.orders.none')}</p>
  return (
    <ul className="fw-pprod-rows">
      {orders.map((row) => (
        <li key={row.id}>
          <Link className="fw-pprod-row" href={row.href}>
            <RecordPicture
              source={row.kind === 'ORDER' ? 'customerOrder' : 'customerRequest'}
              recordId={row.id}
              number={row.number}
              picture={row.picture ? { styleId: '', styleCode: '', styleName: row.number, fileId: null, small: true } : null}
              styleCount={row.picture?.styleCount}
              held={row.picture?.small ?? null}
              read={null}
              size="log"
            />
            <span className="fw-pprod-rowtext">
              <span>
                <b>{row.number}</b>
                {row.subject ? ` · ${row.subject}` : ''}
              </span>
              <span className="fw-pprod-rowsub">{row.state}</span>
            </span>
            <ChevronRight size={16} aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** The papers of the product: its sheet as a PDF, and the tech packs of the customer's own design. */
function PapersTab({ model, onSheet, onTechPackRetry, onTechPackDownload }: { model: ProductPageModel } & TechPackHandlers) {
  const t = useT(PRODUCT_NS)
  return (
    <>
      <div className="fw-pprod-paperbar">
        <span>{t('papers.sheet')}</span>
        <Button size="sm" onClick={() => onSheet?.()}>
          <Download size={14} aria-hidden /> {t('design.download')}
        </Button>
      </div>
      {model.techPacks ? <TechPackCard card={model.techPacks} onRetry={onTechPackRetry} onDownload={onTechPackDownload} /> : null}
    </>
  )
}

/** The sample rounds of this product: each opens where it is decided or looked at. */
function SamplesTab({ rounds }: { rounds: readonly ProductRound[] | null | 'failed' }) {
  const t = useT(PRODUCT_NS)
  const ts = useT(SAMPLES_NS)
  const words = useOrderingWords()
  if (rounds === null) return <Loading rows={2} />
  if (rounds === 'failed') return <p className="fw-pprod-empty">{t('samples.failed')}</p>
  if (rounds.length === 0) return <p className="fw-pprod-empty">{t('samples.none')}</p>
  return (
    <ul className="fw-pprod-rows">
      {rounds.map((round) => (
        <li key={round.id}>
          <Link className="fw-pprod-row" href={round.href}>
            <span className="fw-pprod-rowtext">
              <b>{ts('round.label', { kind: ts(`kind.${round.kind}`), n: round.roundNo })}</b>
              {round.day ? <span className="fw-pprod-rowsub">{t('samples.day', { day: words.day(round.day) })}</span> : null}
            </span>
            <Pill tone={roundTone(round.status)}>{ts(`status.${round.status}`)}</Pill>
            <ChevronRight size={16} aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  )
}

/**
 * owr-s4-33 (plan row 13; the Owner's 4A of 2026-12-02; design prod.js:82 `pr ? <b>${priceWord(pr)}</b> for one piece${pr[0] !== pr[1] ?
 * ', by quantity and material' : ''}. : 'No agreed price yet.'`): the customer's AGREED price in bold — one, or the lowest – the highest —
 * and nothing agreed: "No agreed price yet." Never the price list's "from €".
 */
function YourPrice({ price }: { price: NonNullable<PortalProductPage['price']> }) {
  const t = useT(PRODUCT_NS)
  const words = useOrderingWords()
  const agreed = agreedPriceText(price.agreed, price.currency, words.price)
  if (!agreed) return <>{t('overview.price.none')}</>
  return (
    <>
      <b>{agreed.text}</b> {t(agreed.range ? 'overview.price.range' : 'overview.price.one')}
    </>
  )
}

/** owr-s4-34: the section "Ask the factory for a change" (prod.js:133-138): the asks, then the field when this person may ask now. */
function ChangeAsks({ asks, onAsk }: { asks: ChangeAsksCard | null; onAsk?: (words: string) => Promise<boolean> }) {
  const t = useT(PRODUCT_NS)
  const locale = useLocale()
  const rows = asks?.rows ?? []
  const answer = asks?.state === 'error' ? t('overview.change.readFailed') : asks?.state === 'loading' || !asks ? t('overview.change.reading') : rows.length === 0 ? t('overview.change.none') : undefined
  return (
    <Section id="pp-change" icon={<ArrowLeftRight />} tone={rows.some((row) => row.state === 'OPEN') ? 'yellow' : 'slate'} title={t('overview.change.title')} count={rows.length || null} answer={answer} info={<p>{t('overview.change.info')}</p>}>
      {rows.length > 0 ? (
        <ul className="fw-pprod-asks" aria-label={t('overview.change.title')}>
          {rows.map((row) => (
            <li key={row.id} className="fw-pprod-askrow">
              <ArrowLeftRight size={14} aria-hidden />
              <span className="fw-pprod-askwords">
                {row.words}
                <small>
                  {t('overview.change.you')} · {formatDayTime(row.at, { locale })}
                </small>
              </span>
              <Pill tone={ASK_STATE_TONE[row.state]}>{t(`overview.change.state.${row.state}`)}</Pill>
            </li>
          ))}
        </ul>
      ) : null}
      {asks?.mayAsk ? <AskChange sending={asks.sending} failed={asks.failed} onAsk={onAsk} /> : null}
    </Section>
  )
}

/** "What must change?" → "Ask for the change" (design prod.js:137, :181 `sayBad('Write what must change first.', 'pchg')`): Enter sends too. */
function AskChange({ sending, failed, onAsk }: { sending: boolean; failed: string | null; onAsk?: (words: string) => Promise<boolean> }) {
  const t = useT(PRODUCT_NS)
  const [text, setText] = useState('')
  const [first, setFirst] = useState(false)
  return (
    <form
      className="fw-pprod-ask"
      onSubmit={(event) => {
        event.preventDefault()
        if (sending) return
        if (!text.trim()) {
          setFirst(true)
          return
        }
        void onAsk?.(text.trim()).then((sent) => {
          if (sent) setText('')
        })
      }}
    >
      <div className="fw-pprod-ask-field">
        <Field label={t('overview.change.field')} error={first && !text.trim() ? t('overview.change.first') : undefined}>
          <Input
            value={text}
            maxLength={CHANGE_MAX}
            placeholder={t('overview.change.placeholder')}
            aria-label={t('overview.change.fieldLabel')}
            onChange={(event) => {
              setText(event.target.value)
              setFirst(false)
            }}
          />
        </Field>
      </div>
      <Button type="submit" heldReason={sending ? t('overview.change.sending') : null}>
        <Send size={14} aria-hidden /> {t('overview.change.send')}
      </Button>
      {failed ? (
        <p className="fw-pprod-ask-failed" role="status">
          {t(failed)}
        </p>
      ) : null}
    </form>
  )
}

function SizesTab({ page, reading }: { page: PortalProductPage; reading: boolean }) {
  const t = useT(PRODUCT_NS)
  const say = useSheetSay()
  // Made to measure or in sizes, and its measures: nothing is said of them before they are read.
  if (reading)
    return (
      <>
        <FootWaits />
        <Loading rows={3} height={96} />
      </>
    )
  const sizes = sizesAnswerOf(page)
  const mtm = sizes.kind === 'mtm'
  const points = page.measures?.rows.length ?? 0
  const waiting = page.sheets.filter((row) => row.state === 'MISSING').length
  return (
    <>
      <AnswerLine icon={<Ruler size={16} />} tone="blue">
        {mtm ? (
          // owr-s4-f4 (PRODUCTS row 5; design prod.js:216): "Made to measure. n points come with each order. n sheets still wait."
          <>
            <b>{t('overview.sizes.mtm')}</b> {t('sizes.mtmPoints', { count: points })}
            {waiting > 0 ? ` ${t('sizes.sheetsWait', { count: waiting })}` : ''}
          </>
        ) : (
          <>
            <b>{page.sizes.range || t('sizes.noRange')}.</b> {page.sizes.base ? t('sizes.base', { size: page.sizes.base }) : ''}
          </>
        )}
      </AnswerLine>
      {/* owr-s4-f4 (PRODUCTS row 6; design prod.js:206-207, door portal): the "Sizes" card — a chip per size, the base one "52 · base"; made to
          measure: no chip. It was a colour × size table of Yes / No. */}
      <Section
        id="pp-sizes"
        icon={<Ruler />}
        tone="blue"
        count={sizes.kind === 'range' || sizes.kind === 'one' ? page.sizes.list.length : null}
        title={t('overview.sizes.title')}
        answer={
          mtm ? (
            <>
              <b>{t('overview.sizes.mtm')}</b> {t('overview.sizes.mtmHow')}
            </>
          ) : sizes.kind === 'none' ? (
            t('overview.sizes.none')
          ) : (
            <>
              <b>{sizes.kind === 'range' ? t('overview.sizes.answerRange', { first: sized(sizes.first), last: sized(sizes.last) }) : t('overview.sizes.answerOne', { size: sizes.size })}</b>
              {sizes.base ? ` ${t('overview.sizes.base', { size: sizes.base })}` : ''}
            </>
          )
        }
        info={<p>{t('overview.sizes.info')}</p>}
      >
        {sizes.kind === 'range' || sizes.kind === 'one' ? (
          <ul className="fw-pprod-sizes" aria-label={t('overview.sizes.title')}>
            {page.sizes.list.map((size) => (
              <li key={size} className="fw-pprod-size">
                {size === page.sizes.base ? t('sizes.chipBase', { size }) : sized(size)}
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
      {mtm ? <SheetsSection page={page} type={say(sheetPartWords(page.sheet.type))} waiting={waiting} /> : null}
      {/* owb-pd5 (step 5.0; pd4s s.3): the size table, how to measure and the protectors of the newest released revision — nothing to type. */}
      {page.measures ? (
        <MeasuresParts measures={page.measures} />
      ) : (
        <Section id="pp-measure" icon={<List />} tone="slate" title={t('sizes.measure.title')} answer={t('sizes.measure.answer')} info={<p>{t('sizes.measure.info')}</p>}>
          <Quiet>{t('sizes.measure.later')}</Quiet>
        </Section>
      )}
    </>
  )
}

/**
 * owr-s4-f4 (PRODUCTS row 5; design prod.js:211-212, door portal): "Your measurement sheets" — each of the customer's own made-to-measure
 * lines of this product: "Your order 7 · Race suit 2", whether the rider's sheet is here, "Waits" / "Here", opening the order's Files.
 */
function SheetsSection({ page, type, waiting }: { page: PortalProductPage; type: string; waiting: number }) {
  const t = useT(PRODUCT_NS)
  const rows = page.sheets
  return (
    <Section
      id="pp-sheets"
      icon={<FileText />}
      tone={waiting > 0 ? 'yellow' : 'emerald'}
      count={rows.length || null}
      title={t('sizes.sheets.title')}
      answer={rows.length === 0 ? t('sizes.sheets.none') : waiting > 0 ? <b>{t('sizes.sheets.waiting', { count: waiting })}</b> : t('sizes.sheets.allHere')}
      info={<p>{t('sizes.sheets.info')}</p>}
    >
      {rows.length > 0 ? (
        <ul className="fw-pprod-rows">
          {rows.map((row) => (
            <li key={`${row.orderId}:${row.piece}`}>
              <Link className="fw-pprod-row" href={row.href}>
                <span className="fw-pprod-rowtext">
                  <span>
                    <b>{row.number ?? t('sizes.sheets.noNumber')}</b> · {type} {row.piece}
                  </span>
                  <span className="fw-pprod-rowsub">{t(`sizes.sheets.state.${row.state}`)}</span>
                </span>
                <Pill tone={row.state === 'MISSING' ? 'warning' : 'success'}>{t(row.state === 'MISSING' ? 'sizes.sheets.waits' : 'sizes.sheets.here')}</Pill>
                <ChevronRight size={16} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}

const PROTECTOR_ZONES = ['SHOULDER', 'ELBOW', 'BACK', 'CHEST', 'HIP', 'KNEE']

function MeasuresParts({ measures }: { measures: PortalMeasures }) {
  const t = useT(PRODUCT_NS)
  const zoneWords = (zone: string) => (PROTECTOR_ZONES.includes(zone) ? t(`zone.${zone}`) : zone)
  return (
    <>
      {measures.mode === 'SIZES' && measures.rows.length > 0 ? (
        <Section id="pp-table" icon={<List />} tone="slate" title={t('sizes.table.title')} answer={t('sizes.table.answer')} info={<p>{t('sizes.table.info')}</p>}>
          <SummaryTable
            label={t('sizes.table.title')}
            columns={[t('sizes.table.point'), ...measures.sizes.map((size) => (size === measures.base ? t('sizes.baseColumn', { size }) : sized(size)))]}
            align={[undefined, ...measures.sizes.map(() => 'right' as const)]}
            rows={measures.rows.map((row) => ({ id: row.code, cells: [row.name, ...row.values.map((value) => (value === null ? '—' : String(value)))] }))}
            stackOnPhone
          />
        </Section>
      ) : null /* owr-s4-f4 (design prod.js:208 `const table = p.mtm ? '' : …`): made to measure has no size table */}
      <Section id="pp-howto" icon={<CircleHelp />} tone="blue" title={t('sizes.howTo.title')} answer={measures.howTo.length ? undefined : t('sizes.howTo.none')} info={<p>{t('sizes.howTo.info')}</p>}>
        {measures.howTo.length > 0 ? (
          <ol className="fw-pprod-howto">
            {measures.howTo.map((row) => (
              <li key={row.code}>
                <b>{row.name}</b> {row.text}
              </li>
            ))}
          </ol>
        ) : null}
      </Section>
      {measures.protectors.length > 0 ? (
        <Section id="pp-protectors" icon={<Shield />} tone="emerald" title={t('sizes.protectors.title')} info={<p>{t('sizes.protectors.info')}</p>}>
          <ul className="fw-pprod-howto">
            {measures.protectors.map((row, index) => (
              <li key={`${row.zone}:${index}`}>
                <b>{zoneWords(row.zone)}</b> {t(`sizes.protectors.level.${row.level}`)}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  )
}
