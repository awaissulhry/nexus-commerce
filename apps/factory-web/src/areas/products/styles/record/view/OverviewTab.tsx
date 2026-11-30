'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, ChevronRight, CircleCheck, CircleX, Download, FileText, Image as ImageIcon, Layers, Pencil, Route as RouteIcon, Ruler, Shirt, ShoppingBag, Tag } from 'lucide-react'
import { Disclosure, Field, KeyValue } from '@nexus/ui/components'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { EditModeBar, Textarea } from '../../../../../lib/i18n/ds-parts'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AnswerLine, PartFailed, PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { StateChip } from '../../../../../lib/order-cells/view/StateChip'
import type { StylePatch, StyleView } from '../../api'
import { countryName, countryOptions } from '../../../../parties/_shared/model'
import { PpeFields, settlePpe, type PpeValue } from '../../forms'
import { complianceAfterRelease, decimalText, draftOf, issueHash, issueTab, issueWords, mayEditFacts, releasedOf, revisionChips, revisionInView, VARIANTS_ANCHOR } from '../../model'
import { agreedText, revisionWords } from '../../list/list-model'
import { isMainLine } from '../../bom/materials-model'
import { productSheetOf } from '../../sheet/sheet-model'
import { SheetPage } from '../../sheet/view/ProductSheetView'
import { boldFirst, SizedChips } from './SizedChips'
import { customsDraftOf, customsErrors, customsPatch, hsCodeText, refusedCustoms, type CustomsDraft, type CustomsField } from '../customs'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
// B-W2b-237: the depth's parts (identity in depth, the lifecycle, completeness, where-used).
import type { StyleDepthSlots } from '../overview/slots'
// ---- owb-pd4 (step 4.3): the Overview in the section kit ----
import { bandPictureOf, howItIsMadeOf, madeForOf, overviewSectionsFor, sizesAnswerOf, whereUsedOf } from '../product-model'
import { useProductWords } from '../product-words'
import { GallerySection } from '../gallery/view/GallerySection'
import { VariantsTab } from './VariantsTab'
// ---- end owb-pd4

const PRODUCT_TYPES: StyleView['productType'][] = ['JACKET', 'TROUSERS', 'SUIT', 'GLOVES', 'VEST', 'OTHER']

/**
 * Country names come from the runtime's Intl data, which differs between the server and the browser: they are drawn
 * after hydration (the code alone before), so the first client render matches the server's.
 */
const noSubscription = () => () => undefined
const useHydrated = () => useSyncExternalStore(noSubscription, () => true, () => false)

interface Identity {
  code: string
  name: string
  productType: StyleView['productType']
  season: string
  brandPartyId: string | null
  description: string
  mtmAllowed: boolean
  ppe: PpeValue
  /** W2a customs and origin (PRD-018). */
  customs: CustomsDraft
}

const identityOf = (style: StyleView, locale: 'it' | 'en' = 'it'): Identity => ({
  code: style.code,
  name: style.name,
  productType: style.productType,
  season: style.season ?? '',
  brandPartyId: style.brand?.id ?? null,
  description: style.description ?? '',
  mtmAllowed: style.mtmAllowed,
  ppe: { ppeCategory: style.ppeCategory, ppeStandard: style.ppeStandard, ppeClass: style.ppeClass },
  customs: customsDraftOf(style, locale),
})

/** What changed, as the API's PATCH body (only the fields that differ). */
export function identityPatch(style: StyleView, draft: Identity): StylePatch {
  const patch: StylePatch = {}
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  if (draft.code.trim().toUpperCase() !== style.code) patch.code = draft.code.trim().toUpperCase()
  if (draft.name.trim() !== style.name) patch.name = draft.name.trim()
  if (draft.productType !== style.productType) patch.productType = draft.productType
  if (text(draft.season) !== style.season) patch.season = text(draft.season)
  if (draft.brandPartyId !== (style.brand?.id ?? null)) patch.brandPartyId = draft.brandPartyId
  if (text(draft.description) !== style.description) patch.description = text(draft.description)
  if (draft.mtmAllowed !== style.mtmAllowed) patch.mtmAllowed = draft.mtmAllowed
  if (draft.ppe.ppeCategory !== style.ppeCategory || draft.ppe.ppeStandard !== style.ppeStandard || draft.ppe.ppeClass !== style.ppeClass) {
    patch.ppeCategory = draft.ppe.ppeCategory
    patch.ppeStandard = draft.ppe.ppeStandard
    patch.ppeClass = draft.ppe.ppeClass
  }
  return { ...patch, ...customsPatch(style, draft.customs) }
}
const sameIdentity = (a: Identity, b: Identity) => JSON.stringify(a) === JSON.stringify(b)

function applyDesignDraft(base: Identity, patch: StylePatch): Partial<Identity> {
  return {
    ...(patch.name !== undefined ? { name: patch.name ?? '' } : {}),
    ...(patch.season !== undefined ? { season: patch.season ?? '' } : {}),
    ...(patch.ppeCategory !== undefined ? { ppe: { ppeCategory: patch.ppeCategory, ppeStandard: patch.ppeStandard ?? null, ppeClass: patch.ppeClass ?? null } } : { ppe: base.ppe }),
    customs: {
      hsCode: patch.hsCode !== undefined ? (patch.hsCode ?? '') : base.customs.hsCode,
      originCountry: patch.originCountry !== undefined ? (patch.originCountry ?? '') : base.customs.originCountry,
      netMassKg: patch.netMassKg !== undefined ? (patch.netMassKg ?? '') : base.customs.netMassKg,
    },
  }
}

/**
 * SCR-041 Overview — owb-pd4 step 4.3 (design § 5q, prototype prod.js prodBody): the product's Overview in the section kit (the order
 * page's card look), one column that follows its room: the answer line · Design (the main pictures, front and back) · Product facts
 * | Sizes (short) · Before release | Agreed prices (price grain) · How it is made (the route as departments, never a minute; the
 * "Route" button only for product.routing.manage) · Where it is used (the open orders) · ONE closed section "Variants and markets"
 * at the bottom with today's colourways and sizes, SKUs and GTINs, markets, pictures, names per language, private label and
 * lifecycle (S4 settle 12: short pages, nothing lost). A pair never leaves an empty half: a section without its partner takes the row.
 */
export function OverviewTab({ style, model, actions, depth }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; depth?: StyleDepthSlots }) {
  const sections = overviewSectionsFor(model.can, { orders: model.orders !== undefined })
  const has = (section: (typeof sections)[number]) => sections.includes(section)
  // owb-pd-lm2 (look match A4, prototype prodBody): Design wide → Product facts │ Sizes → Before release │ Agreed prices → How it is made
  // → Where it is used → (ours) Variants and markets, closed. The price card is there for every reader: without the price grain it says
  // so in one line (no amount, no key of one).
  return (
    <div className="fw-pt fw-pd-ov">
      <ProductAnswer style={style} model={model} />
      <DesignSection style={style} model={model} actions={actions} />
      <div className="fw-pt-pairs">
        <FactsSection style={style} model={model} actions={actions} />
        <SizesShort style={style} model={model} actions={actions} />
      </div>
      <div className="fw-pt-pairs">
        <ReleaseSection style={style} model={model} actions={actions} gate={depth?.gate} />
        <PricesSection model={model} />
      </div>
      <MadeSection model={model} />
      {has('used') ? <UsedSection model={model} actions={actions} /> : null}
      <VariantsSection style={style} model={model} actions={actions} depth={depth} />
    </div>
  )
}

/** The answer line: the state, the revisions, the orders — one sentence before every section (design answerLine). */
function ProductAnswer({ style, model }: { style: StyleView; model: StyleRecordViewModel }) {
  const { t, tp } = useProductWords()
  const revisions = revisionChips({ releasedRevision: releasedOf(style.revisions)?.revision ?? null, draftRevision: draftOf(style.revisions)?.revision ?? null })
  const orders = model.orders?.status === 'ready' ? model.orders.value.totals.openOrders : null
  const things = draftOf(style.revisions) && model.bom.status === 'ready' ? model.bom.value.issues.length : 0
  return (
    <AnswerLine icon={<Shirt size={16} />} tone={style.status === 'ACTIVE' ? 'emerald' : style.status === 'ARCHIVED' ? 'slate' : things > 0 ? 'yellow' : 'blue'}>
      <b>{tp(`status.${style.status}`)}.</b> {revisions.length ? `${revisions.map((chip) => tp(`list.rev.${chip.kind}`, { revision: chip.revision })).join(' · ')}.` : t('overview.answer.noRevision')}{' '}
      {orders === null ? '' : orders > 0 ? t('overview.answer.inOrders', { count: orders }) : t('overview.answer.noOrders')}
    </AnswerLine>
  )
}

/**
 * Design (owb-pd-lm2, A4): the A4 product sheet itself on a paper — the same page the print view draws. owr-s4-6 (C4; prototype
 * prod.js:86, 180): "Download the sheet" downloads the PDF at once, as the band's "Product sheet (PDF)".
 */
function DesignSection({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const locale = useLocale()
  const part = model.gallery?.part
  const sheet = productSheetOf({
    style,
    gallery: part?.status === 'ready' ? part.value : null,
    material: model.bom.status === 'ready' ? (model.bom.value.lines.find(isMainLine)?.item.name ?? null) : null,
    locale,
  })
  const download = (
    <Button key="sheet" size="sm" onClick={() => actions?.onSheet?.()}>
      <Download size={14} aria-hidden /> {t('overview.design.download')}
    </Button>
  )
  return (
    <Section id="pd-design" icon={<ImageIcon />} tone="pink" title={t('overview.design.title')} buttons={[download]} info={<p>{t('overview.design.info')}</p>}>
      {part?.status === 'loading' ? (
        <PartReading rows={1} height={220} />
      ) : (
        <div className="fw-pd-paper">
          <SheetPage model={sheet} heading="h3" />
        </div>
      )}
    </Section>
  )
}

/** Product facts: what the product is, read; "Change" opens today's identity form in the section (product.styles.manage, or the designer on a draft). */
function FactsSection({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t, tp, say } = useProductWords()
  const may = mayEditFacts(style, model.can)
  const [editing, setEditing] = useState(Boolean(model.identityDraft) && may)
  const buttons =
    may && !editing
      ? [
          <Button key="change" size="sm" onClick={() => setEditing(true)}>
            <Pencil size={13} aria-hidden /> {t('overview.facts.change')}
          </Button>,
        ]
      : []
  // owb-pd-lm2 (look match A4, prototype prodBody "Product facts"): Code, Name, Type, Family, Materials, Protection, Revision — the
  // rest of the facts (season, numbering, customs, SKUs, description) stand in Variants and markets below.
  const main = model.bom.status === 'ready' ? (model.bom.value.lines.find(isMainLine)?.item.name ?? null) : undefined
  const ppe = style.ppeCategory !== 'NOT_PPE'
  const revision = revisionWords({ releasedRevision: releasedOf(style.revisions)?.revision ?? null, draftRevision: draftOf(style.revisions)?.revision ?? null })
  return (
    <Section
      id="pd-facts"
      icon={<FileText />}
      tone="slate"
      title={t('overview.facts.title')}
      answer={style.status === 'ARCHIVED' ? tp('identity.readArchived') : may ? undefined : t('overview.facts.readOnly')}
      buttons={buttons}
      info={<p>{t('overview.facts.info')}</p>}
    >
      {editing ? (
        <IdentityForm style={style} model={model} actions={actions} onDone={() => setEditing(false)} />
      ) : (
        <KeyValue
          columns={2}
          items={[
            { label: tp('identity.code'), value: <span className="fw-st-mono">{style.code}</span> },
            { label: tp('identity.name'), value: style.name },
            { label: t('sheet.type'), value: tp(`productType.${style.productType}`) },
            { label: t('sheet.family'), value: say(madeForOf(style)) },
            ...(main === undefined ? [] : [{ label: t('overview.facts.materials'), value: main ?? <span className="fw-st-hint">{t(ppe ? 'overview.facts.notChosen' : 'overview.facts.none')}</span> }]),
            ...(ppe ? [{ label: t('sheet.protection'), value: style.ppeClass ? t('overview.facts.ceClass', { class: style.ppeClass }) : <span className="fw-st-hint">{t('overview.facts.noClass')}</span> }] : []),
            { label: t('sheet.revisionLabel'), value: revision.length ? revision.map(say).join(' · ') : t('overview.answer.noRevision') },
          ]}
        />
      )}
    </Section>
  )
}

/** Sizes (owb-pd-lm2, A4): the answer (its first sentence bold), How it is sized (Made to measure │ In sizes), the sizes with the base marked. */
function SizesShort({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const answer = sizesAnswerOf(style)
  return (
    <Section id="pd-sizes" icon={<Ruler />} tone="blue" count={style.sizes.length || null} title={t('sizes.title')} answer={boldFirst(t(answer.key, answer.params))} info={<p>{t('sizes.info')}</p>}>
      <SizedChips style={style} model={model} actions={actions} />
      {style.sizes.length > 0 ? (
        <span className="fw-pd-sizes" aria-label={t('sizes.title')}>
          {style.sizes.map((size) => (
            <span key={size} className={size === style.baseSize ? 'fw-pd-size is-base' : 'fw-pd-size'}>
              {size === style.baseSize ? t('sizes.baseMark', { size }) : size}
            </span>
          ))}
        </span>
      ) : null}
    </Section>
  )
}

/** Before release: what the draft still needs (the release check), the completeness, the product's warnings; or why there is nothing to do. */
function ReleaseSection({ style, model, actions, gate }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; gate?: ReactNode }) {
  const { t, tp } = useProductWords()
  const revision = revisionInView(style.revisions, model.revisionId)
  const draft = draftOf(style.revisions)
  const released = releasedOf(style.revisions)
  const bom = model.bom.status === 'ready' ? model.bom.value : null
  const routing = model.routing.status === 'ready' ? model.routing.value : null
  const compliance = model.compliance.status === 'ready' ? model.compliance.value : null
  const after = complianceAfterRelease(compliance)
  const tabHref = (tab: string) => `${model.prefix}/products/styles/${style.id}?tab=${tab}${model.revisionId ? `&rev=${model.revisionId}` : ''}`
  const fixHref = `${tabHref('overview')}#${VARIANTS_ANCHOR}`
  const answer =
    style.status === 'ARCHIVED'
      ? t('overview.release.archived')
      : !revision
        ? tp('check.noRevision')
        : revision.status !== 'DRAFT'
          ? tp(revision.status === 'RELEASED' ? 'check.released' : 'check.obsolete', { revision: revision.revision })
          : bom
            ? bom.issues.length > 0
              ? t('overview.release.things', { count: bom.issues.length })
              : tp('check.ready', { revision: revision.revision })
            : undefined
  const open =
    revision?.status === 'DRAFT' && model.can.bomView ? (
      <Button key="open" size="sm" onClick={() => actions?.onDialog?.({ kind: 'release' })} aria-keyshortcuts="r">
        {tp('check.open')}
      </Button>
    ) : null
  let body: ReactNode = null
  if (revision?.status === 'DRAFT') {
    if (!model.can.bomView) body = <Quiet>{tp('check.noBomView')}</Quiet>
    else if (model.bom.status === 'error') body = <PartFailed part={t('overview.release.title')} problem={model.bom.problem} onRetry={actions?.onReload} />
    else if (!bom) body = <PartReading rows={2} />
    else if (bom.issues.length === 0)
      body = (
        <p className="fw-st-inline fw-st-ok">
          <CircleCheck size={14} aria-hidden /> {tp('check.ready', { revision: revision.revision })}
        </p>
      )
    else
      body = (
        <ul className="fw-st-checklist">
          {bom.issues.slice(0, 4).map((issue, index) => {
            const words = issueWords(issue, bom, routing)
            return (
              <li key={`${issue.code}-${index}`} className="fw-st-check is-blocked">
                <CircleX size={14} aria-hidden />
                <span>{tp(words.key, words.params)}</span>
                <Link className="fw-st-link" href={`${tabHref(issueTab(issue))}${issueHash(issue) /* B-TH-261 */}`}>
                  {tp('check.showMe')}
                </Link>
              </li>
            )
          })}
          {bom.issues.length > 4 && <li className="fw-st-hint">{tp('check.more', { count: bom.issues.length - 4 })}</li>}
        </ul>
      )
  }
  return (
    <Section id="pd-release" icon={<Check />} tone={revision?.status === 'DRAFT' && bom && bom.issues.length > 0 ? 'yellow' : 'emerald'} count={revision?.status === 'DRAFT' && bom ? bom.issues.length : null} title={t('overview.release.title')} answer={answer} buttons={open ? [open] : []} info={<p>{t('overview.release.info')}</p>}>
      {gate /* B-W2b-237: the completeness % */}
      {body}
      {style.warnings.length > 0 && (
        <ul className="fw-st-list">
          {style.warnings.map((warning) => (
            <li key={warning.code}>
              {tp(`warning.${warning.code}`)}{' '}
              {!['NO_PPE_STANDARD', 'NO_PPE_CLASS', 'NO_MEASUREMENT_TEMPLATE'].includes(warning.code) && (
                <Link className="fw-st-link" href={fixHref}>
                  {tp('warning.fix')}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {revision?.status === 'DRAFT' && after.length > 0 && (
        <p className="fw-st-hint">
          {tp('check.complianceAfter', { count: after.length })}{' '}
          <Link className="fw-st-link" href={tabHref('compliance')}>
            {tp('check.seeCompliance')}
          </Link>
        </p>
      )}
      {draft && released && <p className="fw-st-hint">{tp('check.inUse', { released: released.revision, draft: draft.revision })}</p>}
    </Section>
  )
}

/** Agreed prices (owb-pd-lm2, A4): the lowest and highest agreed price of the product over every customer (price grain); without it one line. */
function PricesSection({ model }: { model: StyleRecordViewModel }) {
  const { t } = useProductWords()
  const locale = useLocale()
  const part = model.agreed
  const row = part?.status === 'ready' ? part.value : null
  const text = row ? agreedText(row.agreedRange ?? null, locale) : null
  const lists =
    model.grains.price && model.can.prices ? (
      <Button key="lists" size="sm" asChild>
        <Link href={`${model.prefix}/sales/price-lists`}>
          <Tag size={13} aria-hidden /> {t('overview.prices.lists')}
        </Link>
      </Button>
    ) : null
  // "€ 480 – € 520 for one piece, by quantity and material." — the range bold, as the prototype (both catalogues start with {range}).
  const said = text ? t('overview.prices.answer', { range: text }) : ''
  const answer = !model.grains.price ? (
    t('overview.prices.notYours')
  ) : text ? (
    said.startsWith(text) ? (
      <>
        <b>{text}</b>
        {said.slice(text.length)}
      </>
    ) : (
      said
    )
  ) : part?.status === 'ready' ? (
    t('overview.prices.none')
  ) : undefined
  return (
    <Section id="pd-prices" icon={<Tag />} tone="emerald" title={t('overview.prices.title')} answer={answer} buttons={lists ? [lists] : []} info={<p>{t('overview.prices.info')}</p>}>
      {!model.grains.price ? null : !part || part.status === 'idle' ? <Quiet>{t('overview.prices.notRead')}</Quiet> : part.status === 'loading' ? <PartReading rows={1} /> : part.status === 'error' ? <PartFailed part={t('overview.prices.title')} problem={part.problem} /> : null}
    </Section>
  )
}

/** How it is made (owb-pd-lm2, A4): "6 departments. Pattern → Cutting → …" — the route's departments in order, never a minute; Route for the person who changes routes. */
function MadeSection({ model }: { model: StyleRecordViewModel }) {
  const { t, tp } = useProductWords()
  const route = howItIsMadeOf(model.routeSummary)
  const button = model.can.routingManage ? (
    <Button key="route" size="sm" asChild>
      <Link href={`${model.prefix}/products/styles/${model.style.status === 'ready' ? model.style.value.id : ''}?tab=routing${model.revisionId ? `&rev=${model.revisionId}` : ''}`}>
        <RouteIcon size={13} aria-hidden /> {tp('tab.routing')}
      </Link>
    </Button>
  ) : null
  const answer = route.length ? (
    <>
      <b>{t('overview.made.answer', { count: route.length })}</b> {route.map((step) => step.shortName).join(' → ')}.
    </>
  ) : (
    t('overview.made.none')
  )
  return (
    <Section id="pd-made" icon={<RouteIcon />} tone="orange" count={route.length || null} title={t('overview.made.title')} answer={answer} buttons={button ? [button] : []} info={<p>{t('overview.made.info')}</p>}>
      {null}
    </Section>
  )
}

/** Where it is used (owb-pd-lm2, A4): one row per open order — its picture, number · customer, its state and pieces, a chevron — as the prototype. */
function UsedSection({ model, actions }: { model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const part = model.orders
  const rows = part?.status === 'ready' ? whereUsedOf(part.value.lines) : []
  const shown = rows.slice(0, 6)
  const picture = bandPictureOf(model.gallery?.part.status === 'ready' ? model.gallery.part.value : null)
  return (
    <Section
      id="pd-used"
      icon={<ShoppingBag />}
      tone="orange"
      count={rows.length || null}
      title={t('overview.used.title')}
      answer={part?.status === 'ready' ? (rows.length ? t('overview.used.answer', { count: rows.length, pieces: part.value.totals.openPieces }) : t('overview.used.none')) : undefined}
      info={<p>{t('overview.used.info')}</p>}
    >
      {!part || part.status === 'idle' || part.status === 'loading' ? (
        <PartReading rows={2} />
      ) : part.status === 'error' ? (
        <PartFailed part={t('overview.used.title')} problem={part.problem} onRetry={actions?.onRetryOrders} />
      ) : rows.length === 0 ? null : (
        <>
          <ul className="fw-pd-rows">
            {shown.map((row) => {
              const inner = (
                <>
                  {picture ? <img className="fw-pd-rowpic" src={picture} alt="" /> : <span className="fw-pd-rowpic" aria-hidden />}
                  <span className="fw-pd-rowtext">
                    <span>
                      <b>{row.orderNumber}</b> · {row.customer ?? t('overview.used.noCustomer')}
                    </span>
                    <span className="fw-pd-rowsub">
                      <StateChip life={row.life} /> {t('overview.used.pieces', { count: row.pieces })}
                    </span>
                  </span>
                  {model.ordersOpen ? <ChevronRight size={16} aria-hidden /> : null}
                </>
              )
              return (
                <li key={row.orderId}>
                  {model.ordersOpen ? (
                    <Link className="fw-pd-row" href={`${model.prefix}/sales/orders/${encodeURIComponent(row.orderId)}`}>
                      {inner}
                    </Link>
                  ) : (
                    <span className="fw-pd-row">{inner}</span>
                  )}
                </li>
              )
            })}
          </ul>
          {rows.length > shown.length && <Quiet>{t('overview.used.more', { count: rows.length - shown.length })}</Quiet>}
        </>
      )}
    </Section>
  )
}

/**
 * Variants and markets — ONE closed section at the bottom (S4 settle 12): today's colourways and sizes, the SKU matrix and GTINs, the
 * markets, the pictures, names per language, private label, lifecycle and where else it is used. It opens by itself when the address
 * asks for it (`#style-variants`: a Fix of a range or colourway problem, the list's "Open colourways & sizes").
 */
function VariantsSection({ style, model, actions, depth }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; depth?: StyleDepthSlots }) {
  const { t } = useProductWords()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const follow = () => {
      if (window.location.hash !== `#${VARIANTS_ANCHOR}`) return
      setOpen(true)
      requestAnimationFrame(() => document.getElementById(VARIANTS_ANCHOR)?.scrollIntoView({ block: 'start' }))
    }
    follow()
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  return (
    <Section id={VARIANTS_ANCHOR} icon={<Layers />} tone="slate" title={t('overview.variants.title')} answer={t('overview.variants.answer', { colourways: style.colourwayCount, skus: style.skuCount })} info={<p>{t('overview.variants.info')}</p>}>
      <Disclosure summary={t(open ? 'overview.variants.close' : 'overview.variants.open')} open={open} onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
        <div className="fw-st-stack-lg">
          <MoreFacts style={style} />
          {depth?.identity /* B-W2b-237: type, names per language, private label */}
          {depth?.sideTop /* B-W2b-237: the lifecycle */}
          <GallerySection model={model.gallery} actions={actions?.gallery} />
          <VariantsTab style={style} model={model} actions={actions} depth={depth /* B-W2b-237 */} />
          {depth?.markets /* B-W2b-283 */}
          {depth?.side /* B-W2b-237: where it is used besides the open orders */}
        </div>
      </Disclosure>
    </Section>
  )
}

/** owb-pd-lm2 (A4): the facts the prototype's Product facts leave out — season, numbering, customs, SKUs, last change, description. */
function MoreFacts({ style }: { style: StyleView }) {
  const { tp } = useProductWords()
  const locale = useLocale()
  const hydrated = useHydrated()
  return (
    <KeyValue
      columns={2}
      items={[
        { label: tp('identity.season'), value: style.season ?? '—' },
        { label: tp('identity.ppe'), value: style.ppeCategory === 'NOT_PPE' ? tp('ppe.short.NOT_PPE') : [tp(`ppe.short.${style.ppeCategory}`), style.ppeStandard].filter(Boolean).join(' · ') },
        { label: tp('identity.tracking'), value: tp(`tracking.${style.tracking}`) },
        { label: tp('customs.hsCode'), value: hsCodeText(style.hsCode) },
        { label: tp('customs.origin'), value: style.originCountry ? (hydrated ? `${countryName(style.originCountry, locale)} (${style.originCountry})` : style.originCountry) : '—' },
        { label: tp('customs.netMass'), value: style.netMassKg ? tp('customs.kg', { kg: decimalText(style.netMassKg, locale, 3) }) : '—' },
        { label: tp('side.skus'), value: tp('side.skusValue', { skus: style.skuCount, colourways: style.colourwayCount }) },
        { label: tp('side.updated'), value: formatDateTime(style.updatedAt, { locale }) },
        { label: tp('identity.description'), value: style.description ?? '—' },
      ]}
    />
  )
}

/** Today's identity form (W1 + W2a customs), now inside Product facts: explicit save with ⌘S; Back leaves it unchanged. */
function IdentityForm({ style, model, actions, onDone }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; onDone: () => void }) {
  const t = useT('products')
  const locale = useLocale()
  const hydrated = useHydrated()
  const base = useMemo(() => identityOf(style, locale), [style, locale])
  const seeded = model.identityDraft ? { ...base, ...applyDesignDraft(base, model.identityDraft) } : base
  const [draft, setDraft] = useState<Identity>(seeded)
  const [saving, setSaving] = useState(false)
  // A new read of the style starts the form again — unless the person has unsaved changes in it (they stay; after a
  // save they equal the new read anyway).
  const lastBase = useRef(base)
  useEffect(() => {
    // A draft that says the same as the new read (customs typed with spaces, now stored as digits) shows the stored form.
    setDraft((current) => (sameIdentity(current, lastBase.current) || Object.keys(identityPatch(style, current)).length === 0 ? base : current))
    lastBase.current = base
  }, [base])
  const codeFrozen = style.matrix.generated
  const patch = identityPatch(style, draft)
  const count = Object.keys(patch).filter((key) => key !== 'ppeStandard' && key !== 'ppeClass').length
  const customsProblems = customsErrors(draft.customs)
  const held =
    draft.name.trim() === ''
      ? t('identity.held.name')
      : !/^[A-Z0-9](?:[A-Z0-9._-]{0,22}[A-Z0-9])?$/.test(draft.code.trim().toUpperCase())
        ? t('identity.held.code')
        : Object.keys(customsProblems).length > 0
          ? t('customs.held', { count: Object.keys(customsProblems).length })
          : saving
            ? t('held.busy')
            : null
  const setCustoms = (field: CustomsField, value: string) => setDraft((current) => ({ ...current, customs: { ...current.customs, [field]: value } }))
  const customsError = (field: CustomsField) => (customsProblems[field] ? t(customsProblems[field]!) : refusedCustoms(model.refused ?? [], field) ? t('customs.refused') : undefined)
  const set = <K extends keyof Identity>(field: K, value: Identity[K]) => setDraft((current) => ({ ...current, [field]: value }))
  const save = async () => {
    if (held || count === 0) return
    setSaving(true)
    const done = (await actions?.onSaveIdentity?.(patch)) ?? false
    setSaving(false)
    if (done) onDone()
  }
  const brandName = style.brand ? style.brand.name : t('identity.ownCollection')
  return (
    <div className="fw-st-form">
      <p className="fw-st-hint">{t('identity.intro')}</p>
      <div className="fw-st-form-grid">
        <Field label={t('identity.code')} required hint={codeFrozen ? t('identity.codeFrozen') : t('identity.codeHint')}>
          {codeFrozen ? <p className="fw-st-static">{style.code}</p> : <Input value={draft.code} maxLength={24} onChange={(event) => set('code', event.target.value.toUpperCase())} />}
        </Field>
        <Field label={t('identity.name')} required>
          <Input value={draft.name} maxLength={200} onChange={(event) => set('name', event.target.value)} />
        </Field>
        <Field label={t('identity.type')}>
          <Select
            value={draft.productType}
            onChange={(event) => {
              const productType = event.target.value as StyleView['productType']
              setDraft((current) => ({ ...current, productType, ppe: settlePpe(current.ppe, productType) }))
            }}
          >
            {PRODUCT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`productType.${type}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('identity.season')} hint={t('identity.seasonHint')}>
          <Input value={draft.season} maxLength={20} onChange={(event) => set('season', event.target.value)} />
        </Field>
        <Field label={t('identity.brand')} hint={t('identity.brandHint')}>
          {model.libraries.brands ? (
            <Select value={draft.brandPartyId ?? ''} onChange={(event) => set('brandPartyId', event.target.value || null)}>
              <option value="">{t('identity.ownCollection')}</option>
              {model.libraries.brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.tradeName ?? brand.legalName} · {brand.code}
                </option>
              ))}
              {style.brand && !model.libraries.brands.some((brand) => brand.id === style.brand?.id) && <option value={style.brand.id}>{style.brand.name}</option>}
            </Select>
          ) : (
            <p className="fw-st-static">{brandName}</p>
          )}
        </Field>
      </div>
      <PpeFields value={draft.ppe} productType={draft.productType} onChange={(ppe) => set('ppe', ppe)} />
      <KeyValue dense labelCase="sentence" items={[{ label: t('identity.tracking'), value: t(`tracking.${draft.ppe.ppeCategory === 'NOT_PPE' ? 'NONE' : 'LOT'}`) }]} />
      <div className="fw-st-stack">
        <h3 className="fw-st-h3">{t('customs.title')}</h3>
        <p className="fw-st-hint">{t('customs.intro')}</p>
        <div className="fw-st-form-grid">
          <Field label={t('customs.hsCode')} hint={t('customs.hsCodeHint')} error={customsError('hsCode')}>
            <Input value={draft.customs.hsCode} maxLength={20} inputMode="numeric" onChange={(event) => setCustoms('hsCode', event.target.value)} />
          </Field>
          <Field label={t('customs.origin')} hint={t('customs.originHint')} error={customsError('originCountry')}>
            <Select value={draft.customs.originCountry} onChange={(event) => setCustoms('originCountry', event.target.value)}>
              <option value="">{t('customs.notOnRecord')}</option>
              {hydrated
                ? countryOptions(locale).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label} ({option.value})
                    </option>
                  ))
                : draft.customs.originCountry && <option value={draft.customs.originCountry}>{draft.customs.originCountry}</option>}
            </Select>
          </Field>
          <Field label={t('customs.netMass')} hint={t('customs.netMassHint')} error={customsError('netMassKg')}>
            <Input value={draft.customs.netMassKg} maxLength={14} inputMode="decimal" suffix="kg" onChange={(event) => setCustoms('netMassKg', event.target.value)} />
          </Field>
        </div>
      </div>
      <Field label={t('identity.description')} hint={t('identity.descriptionHint')}>
        <Textarea value={draft.description} rows={3} maxLength={4000} onChange={(event) => set('description', event.target.value)} />
      </Field>
      {count > 0 ? (
        <EditModeBar count={count} message={t('identity.unsaved', { count })} onDiscard={() => setDraft(base)} onApply={() => void save()} applyLabel={t('identity.save')} applyHeldReason={held} busy={saving} saveShortcut />
      ) : (
        <span>
          <Button size="sm" onClick={onDone}>
            {t('common.back')}
          </Button>
        </span>
      )}
    </div>
  )
}
