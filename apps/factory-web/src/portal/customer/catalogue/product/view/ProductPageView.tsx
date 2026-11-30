'use client'

import Link from 'next/link'
import { ArrowLeftRight, ChevronRight, CircleHelp, Download, FileText, Image as ImageIcon, List, Ruler, Shield, Shirt, ShoppingBag, Tag } from 'lucide-react'
import { KeyValue, SummaryTable } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { AnswerLine, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { ProductSheetPage } from '../../../../../lib/product-sheet/ProductSheetPage'
import { Loading, ReadFailed } from '../../../neworder/view/parts'
import { useOrderingWords } from '../../../neworder/words'
import { NS, ppeWords, typeKey } from '../../model'
import type { PortalMeasures, PortalProductPage, ProductTab, TechPackCard as TechPackCardModel } from '../product-model'
// owr-s4-7 (round 38 techPortalCard): the card "Tech pack" of the customer's OWN design.
import { TechPackCard } from './TechPackCard'
import '../../catalogue.css'

/** The page's own words (owb-pd4, S4 settle 10: new words in a new catalogue). */
export const PRODUCT_NS = 'portal-product'

export interface ProductPageModel {
  state: 'loading' | 'error' | 'missing' | 'ready'
  tab: ProductTab
  page: PortalProductPage | null
  /** "Ask for a change": New order's request with the product carried in (today's "Ask about this style"), and why it is held. */
  askHref: string
  askHeld: string | null
  /** The product's sheet (today's tab:style-sheet), a new tab. */
  sheetHref: string
  /** owr-s4-7: the card "Tech pack" — only on the customer's OWN design; null (or absent): no card (the range, a 404). */
  techPacks?: TechPackCardModel | null
}

/** owr-s4-7: what the card "Tech pack" asks of its container. */
export interface TechPackHandlers {
  onTechPackRetry?: () => void
  onTechPackDownload?: (id: string) => void
}

/**
 * owb-pd4 step 4.5 (gap G9; design § 5q, § 5r "Customer") — the customer's product page, two tabs in the frame's band (Overview,
 * Sizes), drawn in the section kit (a portal page may draw it): Overview — the facts, Your price (only with the price grain), Your
 * orders with it, Ask for a change; Sizes — the range and its base size and the sizes each colour offers, nothing to type. Never a
 * cost, a revision, a route or the factory's product code; another customer's product never reaches it (the read answers 404). It
 * draws one model and fetches nothing (ProductPage.tsx reads).
 */
export function ProductPageView({ model, onRetry, ...handlers }: { model: ProductPageModel; onRetry?: () => void } & TechPackHandlers) {
  return (
    <WithMessages namespaces={[NS, PRODUCT_NS, 'orders', 'ds-words']}>
      <Body model={model} onRetry={onRetry} {...handlers} />
    </WithMessages>
  )
}

function Body({ model, onRetry, ...handlers }: { model: ProductPageModel; onRetry?: () => void } & TechPackHandlers) {
  const t = useT(PRODUCT_NS)
  if (model.state === 'loading') return <Loading rows={4} />
  if (model.state !== 'ready' || !model.page) return <ReadFailed title={t(model.state === 'missing' ? 'state.missing' : 'state.failed')} onRetry={model.state === 'error' ? onRetry : undefined} />
  return <div className="fw-pt fw-pprod">{model.tab === 'sizes' ? <SizesTab page={model.page} /> : <OverviewTab model={model} page={model.page} {...handlers} />}</div>
}

function OverviewTab({ model, page, onTechPackRetry, onTechPackDownload }: { model: ProductPageModel; page: PortalProductPage } & TechPackHandlers) {
  const t = useT(PRODUCT_NS)
  const words = useOrderingWords()
  // owb-pd-lm18 (look match A9, prototype prodBody portal "Design" + prodSheetSvg door portal): the same A4 page the office draws
  // (lib/product-sheet), with the customer's words — no code, no revision, no price; "Download the sheet" opens the printable sheet.
  const download = (
    <Button key="sheet" size="sm" asChild>
      <a href={model.sheetHref} target="_blank" rel="noopener">
        <Download size={14} aria-hidden /> {t('design.download')}
      </a>
    </Button>
  )
  const sheetFacts = [
    { label: t('sheet.type'), value: words.t(typeKey(page.type)) },
    { label: t('sheet.family'), value: t(page.family === 'OWN' ? 'overview.facts.own' : 'overview.facts.range') },
    { label: t('sheet.sizes'), value: page.measures?.mode === 'MADE_TO_MEASURE' ? t('sheet.mtm') : page.sizes.range || t('sheet.noSizes') },
    { label: t('sheet.protection'), value: ppeWords(page.ppe, words.t) },
  ]
  return (
    <>
      {/* owb-pd-lm8 (look match A9, prototype prodBody portal): the tinted answer card with its icon tile; Facts │ Sizes, Your price │ Your
          orders with it, side by side; the orders as rows with a chevron. */}
      <AnswerLine icon={<Shirt size={16} />} tone="emerald">
        <b>{page.name}.</b> {t(page.family === 'OWN' ? 'overview.answer.own' : 'overview.answer.range')}{' '}
        {page.orders && page.orders.length > 0 ? t('overview.answer.orders', { count: page.orders.length }) : ''}
      </AnswerLine>
      <Section id="pp-design" icon={<ImageIcon />} tone="pink" title={t('design.title')} buttons={[download]} info={<p>{t('design.info')}</p>}>
        <div className="fw-pd-paper">
          <ProductSheetPage
            heading="h3"
            page={{
              label: t('sheet.label', { name: page.name }),
              name: page.name,
              subtitle: t('sheet.subtitle'),
              facts: sheetFacts,
              pictures: page.sheet.pictures.map((picture, index) => ({ src: picture.src, caption: t(picture.side === 'BACK' || (picture.side === null && index > 0) ? 'sheet.back' : 'sheet.front') })),
              noPicture: t('sheet.noPicture'),
              note: t('sheet.note'),
            }}
          />
        </div>
      </Section>
      <div className="fw-pt-pairs">
        <Section id="pp-facts" icon={<FileText />} tone="slate" title={t('overview.facts.title')} info={<p>{t('overview.facts.info')}</p>}>
          <KeyValue
            columns={2}
            items={[
              { label: t('overview.facts.name'), value: page.name },
              { label: t('overview.facts.type'), value: `${words.t(typeKey(page.type))}${page.season ? ` · ${page.season}` : ''}` },
              { label: t('overview.facts.family'), value: t(page.family === 'OWN' ? 'overview.facts.own' : 'overview.facts.range') },
              { label: t('overview.facts.protection'), value: ppeWords(page.ppe, words.t) },
            ]}
          />
          {page.description ? <p className="fw-pprod-text">{page.description}</p> : null}
        </Section>
        <Section id="pp-sizes-short" icon={<Ruler />} tone="blue" title={t('overview.sizes.title')} answer={page.sizes.range ? t('overview.sizes.range', { range: page.sizes.range }) : t('sizes.noRange')} info={<p>{t('overview.sizes.info')}</p>}>
          {page.sizes.base ? <Quiet>{t('sizes.base', { size: page.sizes.base })}</Quiet> : null}
        </Section>
      </div>
      <div className="fw-pt-pairs">
        <Section
          id="pp-price"
          icon={<Tag />}
          tone="emerald"
          title={t('overview.price.title')}
          answer={page.price ? (page.price.from ? t('overview.price.from', { price: words.price(page.price.from, page.price.currency) ?? '—' }) : t('overview.price.none')) : t('overview.price.notInRole')}
          info={<p>{t('overview.price.info')}</p>}
        >
          {page.price && page.price.byColour.some((row) => row.price) ? (
            <SummaryTable
              label={t('overview.price.title')}
              columns={[t('overview.price.colour'), t('overview.price.each')]}
              align={[undefined, 'right']}
              rows={page.price.byColour.map((row) => ({ id: row.colour, cells: [row.colour, words.price(row.price, page.price!.currency) ?? t('overview.price.ask')] }))}
              stackOnPhone
            />
          ) : null}
        </Section>
        {page.orders !== null ? (
          <Section id="pp-orders" icon={<ShoppingBag />} tone="orange" count={page.orders.length || null} title={t('overview.orders.title')} answer={page.orders.length === 0 ? t('overview.orders.none') : t('overview.orders.answer', { count: page.orders.length })} info={<p>{t('overview.orders.info')}</p>}>
            {page.orders.length > 0 ? (
              <ul className="fw-pprod-rows">
                {page.orders.map((row) => (
                  <li key={row.id}>
                    <Link className="fw-pprod-row" href={row.href}>
                      <span className="fw-pprod-rowtext">
                        <b>{row.label}</b>
                        <span className="fw-pprod-rowsub">
                          {row.state}
                          {row.on ? ` · ${words.day(row.on)}` : ''} · {t('overview.orders.pieces', { count: row.pieces })}
                        </span>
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
      <Section
        id="pp-change"
        icon={<ArrowLeftRight />}
        tone="slate"
        title={t('overview.change.title')}
        answer={t('overview.change.answer')}
        buttons={[
          model.askHeld ? (
            <Button key="ask" size="sm" heldReason={words.t(model.askHeld)}>
              {t('overview.change.ask')}
            </Button>
          ) : (
            <Button key="ask" size="sm" asChild>
              <a href={model.askHref}>{t('overview.change.ask')}</a>
            </Button>
          ),
        ]}
        info={<p>{t('overview.change.info')}</p>}
      >
        <Quiet>{t('overview.change.how')}</Quiet>
      </Section>
    </>
  )
}

function SizesTab({ page }: { page: PortalProductPage }) {
  const t = useT(PRODUCT_NS)
  const matrix = page.sizes.matrix
  return (
    <>
      <AnswerLine icon={<Ruler size={16} />} tone="blue">
        <b>{page.sizes.range || t('sizes.noRange')}.</b> {page.sizes.base ? t('sizes.base', { size: page.sizes.base }) : ''}
      </AnswerLine>
      <Section id="pp-sizes" icon={<Ruler />} tone="blue" title={t('sizes.title')} answer={matrix.sizes.length ? t('sizes.answer', { count: matrix.sizes.length }) : t('sizes.noRange')} info={<p>{t('sizes.info')}</p>}>
        {matrix.rows.length > 0 && matrix.sizes.length > 0 ? (
          <SummaryTable
            label={t('sizes.title')}
            columns={[t('sizes.colour'), ...matrix.sizes.map((size) => (size === page.sizes.base ? t('sizes.baseColumn', { size }) : size))]}
            rows={matrix.rows.map((row) => ({ id: row.id, cells: [row.label, ...row.offered.map((offered) => (offered ? t('sizes.offered') : t('sizes.notOffered')))] }))}
            stackOnPhone
          />
        ) : null}
      </Section>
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
      ) : measures.mode === 'MADE_TO_MEASURE' ? (
        <Section id="pp-table" icon={<List />} tone="slate" title={t('sizes.table.title')} answer={t('sizes.table.mtm')} info={<p>{t('sizes.table.info')}</p>}>
          <Quiet>{t('sizes.table.mtmHow')}</Quiet>
        </Section>
      ) : null}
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
