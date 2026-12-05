'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, ChevronRight, CircleHelp, Download, FileText, Image as ImageIcon, List, Ruler, Send, Shield, Shirt, ShoppingBag, Tag } from 'lucide-react'
import { Field, KeyValue, SummaryTable, Tabs } from '@nexus/ui/components'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { formatDayTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { AnswerLine, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { ProductSheetPage } from '../../../../../lib/product-sheet/ProductSheetPage'
import { SHEET_NAMESPACES, sheetPartWords, useSheetSay } from '../../../../../lib/product-sheet/sheet-words'
import { TabLink } from '../../../../../lib/tab-link/TabLink'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import { Loading, ReadFailed } from '../../../neworder/view/parts'
import { useOrderingWords } from '../../../neworder/words'
import { agreedPriceText, NS } from '../../model'
import { ASK_STATE_TONE, CHANGE_MAX, materialOf, PRODUCT_TABS, sizesAnswerOf, type PortalMeasures, type PortalProductPage, type ProductTab, type ChangeAsksCard, type TechPackCard as TechPackCardModel } from '../product-model'
// owr-s4-7 (round 38 techPortalCard): the card "Tech pack" of the customer's OWN design.
import { TechPackCard } from './TechPackCard'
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
  tabHrefs: Record<ProductTab, string>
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
  onSheet?: () => void
  onTechPackRetry?: () => void
  onTechPackDownload?: (id: string) => void
  /** owr-s4-34: sends the words of "Ask for the change"; true when the factory has the ask (the field empties). */
  onAskChange?: (words: string) => Promise<boolean>
}

/**
 * owb-pd4 step 4.5 (gap G9; design § 5q, § 5r "Customer") — the customer's product page, two tabs on the page under the band
 * (owr-s4-14b: Overview, Sizes & measurements), drawn in the section kit (a portal page may draw it): Overview — the facts, Your price
 * (only with the price grain), Your orders with it, Ask the factory for a change; Sizes — the range and its base size and the sizes each
 * colour offers, nothing to type. Never a
 * cost, a revision, a route or the factory's product code; another customer's product never reaches it (the read answers 404). It
 * draws one model and fetches nothing (ProductPage.tsx reads).
 */
export function ProductPageView({ model, onRetry, ...handlers }: { model: ProductPageModel; onRetry?: () => void } & TechPackHandlers) {
  return (
    // owr-s4-20c: + the sheet's words (lib/product-sheet sheet-words: the office's sheet says the same parts)
    <WithMessages namespaces={[NS, PRODUCT_NS, 'orders', 'ds-words', ...SHEET_NAMESPACES]}>
      <Body model={model} onRetry={onRetry} {...handlers} />
    </WithMessages>
  )
}

function Body({ model, onRetry, ...handlers }: { model: ProductPageModel; onRetry?: () => void } & TechPackHandlers) {
  const t = useT(PRODUCT_NS)
  if (model.state === 'loading') return <Loading rows={4} />
  if (model.state !== 'ready' || !model.page) return <ReadFailed title={t(model.state === 'missing' ? 'state.missing' : 'state.failed')} onRetry={model.state === 'error' ? onRetry : undefined} />
  // owr-s4-14b (item 10; design prod.js:112 `<div class="page recpage">${recTabs(door, tabs, tab)}${body}</div>`, :68 the portal's two tabs):
  // the tabs stand ON the page, under the band (base.css:177-180 `.tabs` / `.tab`, v2.css:605 the open tab's 3 px bar; catalogue.css).
  const tabs = PRODUCT_TABS.map((id) => ({ id, label: t(`tab.${id}`), href: model.tabHrefs[id] }))
  return (
    <div className="fw-pt fw-pprod">
      <Tabs ariaLabel={t('tab.label')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" linkAs={TabLink} />
      {model.tab === 'sizes' ? <SizesTab page={model.page} /> : <OverviewTab model={model} page={model.page} {...handlers} />}
    </div>
  )
}

function OverviewTab({ model, page, onSheet, onTechPackRetry, onTechPackDownload, onAskChange }: { model: ProductPageModel; page: PortalProductPage } & TechPackHandlers) {
  const t = useT(PRODUCT_NS)
  // owb-pd-lm18 (look match A9, prototype prodBody portal "Design" + prodSheetSvg door portal): the same A4 page the office draws
  // (lib/product-sheet), with the customer's words — no code, no revision, no price. owr-s4-18 (A12; prototype prod.js:86 sbtn('prodSheet'),
  // :180): "Download the sheet" downloads the PDF at once, as the office's — no printable page, no new tab.
  const download = (
    <Button key="sheet" size="sm" onClick={() => onSheet?.()}>
      <Download size={14} aria-hidden /> {t('design.download')}
    </Button>
  )
  // owr-s4-20c (look round 4 SP-5 / W67 d; design prod.js:142-143 ONE paper): the sheet IS the customer's PDF — its name, its rows by the
  // ONE facts function (product-model portalSheetOf: factory-domain sheetFactsOf, door portal), both slots Front + Back (an empty one "No
  // picture", the PDF's tile) and its foot "<company> · no price on this page" — said by the sheet's ONE words (the office's sheet too).
  const say = useSheetSay()
  const sheet = page.sheet
  const material = materialOf(page)
  const sizes = sizesAnswerOf(page)
  return (
    <>
      {/* owb-pd-lm8 (look match A9, prototype prodBody portal): the tinted answer card with its icon tile; Facts │ Sizes, Your price │ Your
          orders with it, side by side; the orders as rows with a chevron. */}
      <AnswerLine icon={<Shirt size={16} />} tone="emerald">
        <b>{page.name}.</b> {t(page.family === 'OWN' ? 'overview.answer.own' : 'overview.answer.range')}{' '}
        {/* owr-s4-15b (look SP-5 / W67): THE count — the card's (a cancelled order left out) */}
        {page.orderCount ? t('overview.answer.orders', { count: page.orderCount }) : ''}
      </AnswerLine>
      <Section id="pp-design" icon={<ImageIcon />} tone="pink" title={t('design.title')} buttons={[download]} info={<p>{t('design.info')}</p>}>
        <div className="fw-pd-paper">
          <ProductSheetPage
            heading="h3"
            page={{
              label: t('sheet.label', { name: sheet.name }),
              name: sheet.name,
              subtitle: t('sheet.subtitle'),
              facts: sheet.rows.map((row) => ({ label: say({ key: row.label }), value: say(row.value) })),
              pictures: sheet.pictures.map((picture) => ({ src: picture.src, caption: say({ key: picture.side === 'BACK' ? 'sheet.back' : 'sheet.front' }) })),
              noPicture: say({ key: 'sheet.noPicture' }),
              note: say(sheet.foot),
            }}
          />
        </div>
      </Section>
      <div className="fw-pt-pairs">
        {/* owr-s4-14b (item 10; design prod.js:81 `kv([Name, Type, Family, Materials, Protection])`, door portal: no Code, no Revision; v2.css:883
            `.kv` as many 170 px columns as fit): Type is the kind's word, Materials the sheet's names, Protection only for a protective
            product ("CE class AA" / "No class yet"); no description line (the design has none). */}
        <Section id="pp-facts" icon={<FileText />} tone="slate" title={t('overview.facts.title')} info={<p>{t('overview.facts.info')}</p>}>
          <KeyValue
            className="fw-pprod-kv"
            items={[
              { label: t('overview.facts.name'), value: page.name },
              // owr-s4-20c (C4: one word in every place): TYPE as the sheet and its PDF say it — the product type's name, else the kind's word.
              { label: t('overview.facts.type'), value: say(sheetPartWords(sheet.type)) },
              { label: t('overview.facts.family'), value: t(page.family === 'OWN' ? 'overview.facts.own' : 'overview.facts.range') },
              ...(material ? [{ label: t('overview.facts.materials'), value: 'text' in material ? material.text : material.key === 'notChosen' ? <span className="fw-pprod-muted">{t('overview.facts.notChosen')}</span> : t('overview.facts.fabric') }] : []),
              ...(page.protective ? [{ label: t('overview.facts.protection'), value: page.ppe.class ? t('overview.facts.ceClass', { class: page.ppe.class }) : <span className="fw-pprod-muted">{t('overview.facts.noClass')}</span> }] : []),
            ]}
          />
        </Section>
        {/* owr-s4-14b (item 10; design prod.js:76 sizesSec, door portal): "<b>50 to 54.</b> The base size is 52." (made to measure: "<b>Made to
            measure.</b> Each piece is cut to the rider's measurements.") with the count, then a chip per size (`.szb`, v2.css:562). */}
        <Section
          id="pp-sizes-short"
          icon={<Ruler />}
          tone="blue"
          count={sizes.kind === 'range' || sizes.kind === 'one' ? page.sizes.list.length : null}
          title={t('overview.sizes.title')}
          answer={
            sizes.kind === 'mtm' ? (
              <>
                <b>{t('overview.sizes.mtm')}</b> {t('overview.sizes.mtmHow')}
              </>
            ) : sizes.kind === 'none' ? (
              t('overview.sizes.none')
            ) : (
              <>
                <b>{sizes.kind === 'range' ? t('overview.sizes.answerRange', { first: sizes.first, last: sizes.last }) : t('overview.sizes.answerOne', { size: sizes.size })}</b>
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
                  {size}
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      </div>
      <div className="fw-pt-pairs">
        {/* owr-s4-14b (item 10; design prod.js:82 `sec({ title:'Your price', icon:'tag', acts: money ? sbtn(… 'Agreed prices', 'tag') })`): one
            sentence and the "Agreed prices" button (the portal's page; only for a person who may open it). No table per colour: the design
            has none, and the Agreed prices page shows the agreed price of each. */}
        <Section
          id="pp-price"
          icon={<Tag />}
          tone="emerald"
          title={t('overview.price.title')}
          answer={page.price ? <YourPrice price={page.price} /> : t('overview.price.notInRole')}
          buttons={
            page.price && model.agreedHref
              ? [
                  <Button key="agreed" size="sm" asChild>
                    <Link href={model.agreedHref}>
                      <Tag size={13} aria-hidden /> {t('overview.price.agreed')}
                    </Link>
                  </Button>,
                ]
              : []
          }
          info={<p>{t('overview.price.info')}</p>}
        >
          {null}
        </Section>
        {page.orders !== null ? (
          // owr-s4-14b (item 10; design prod.js:80 `linkrow`: `${orderPic(o, 28)}<b>${portalNo(o)}</b> · ${o.subject}<small>${lifeWords(o)}</small>` +
          // chevron; answer only when there is none): "Your order 11 · Spring kit 2026", the life words. owr-s4-19 (SP-5 / W67; S2's
          // owr-s2-23): the picture is the ORDER's own (the ONE picture part with the address the read holds, "+N" for more styles), and
          // an order's subject is there too; no subject → no " · " part.
          <Section id="pp-orders" icon={<ShoppingBag />} tone="orange" count={page.orderCount || null} title={t('overview.orders.title')} answer={page.orders.length === 0 ? t('overview.orders.none') : undefined} info={<p>{t('overview.orders.info')}</p>}>
            {page.orders.length > 0 ? (
              <ul className="fw-pprod-rows">
                {page.orders.map((row) => (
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
            ) : null}
          </Section>
        ) : null}
      </div>
      {/* owr-s4-7 (round 38 techPortalCard, prototype prodBody: after Your orders with it, before Ask for a change): the customer's OWN design only. */}
      {model.techPacks ? <TechPackCard card={model.techPacks} onRetry={onTechPackRetry} onDownload={onTechPackDownload} /> : null}
      {/* owr-s4-14b (item 10; design prod.js:133-138 prodChanges, door portal) · owr-s4-34 (full list row 12; the Owner's 3A): the customer's
          own asks — each row its words, "You · <when>" and Open / Done / Closed (prod.js:136) — the count, the yellow tone while one is
          open; "No change is asked." only when there is none; then "What must change?" → "Ask for the change" ONLY when this person may ask
          now (prod.js:137 `may ? … : ''`: its own design, the right to ask, not a preview). An ask is a product change request now. */}
      <ChangeAsks asks={model.asks ?? null} onAsk={onAskChange} />
    </>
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

function SizesTab({ page }: { page: PortalProductPage }) {
  const t = useT(PRODUCT_NS)
  const say = useSheetSay()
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
              <b>{sizes.kind === 'range' ? t('overview.sizes.answerRange', { first: sizes.first, last: sizes.last }) : t('overview.sizes.answerOne', { size: sizes.size })}</b>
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
                {size === page.sizes.base ? t('sizes.chipBase', { size }) : size}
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
            columns={[t('sizes.table.point'), ...measures.sizes.map((size) => (size === measures.base ? t('sizes.baseColumn', { size }) : size))]}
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
