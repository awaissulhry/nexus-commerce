'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, ChevronRight, Download, FileText, Image as ImageIcon, Layers, Pencil, Route as RouteIcon, Ruler, Shirt, ShoppingBag, Tag, TriangleAlert } from 'lucide-react'
import { Disclosure, Field, KeyValue } from '@nexus/ui/components'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { EditModeBar, Textarea } from '../../../../../lib/i18n/ds-parts'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AnswerLine, PartFailed, PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { lifeChipOf } from '../../../../../lib/order-cells/model'
import { useCellWords } from '../../../../../lib/order-cells/words'
import type { StylePatch, StyleView } from '../../api'
import { countryName, countryOptions } from '../../../../parties/_shared/model'
import { PpeFields, settlePpe, type PpeValue } from '../../forms'
import { decimalText, draftOf, mayEditFacts, releasedOf, revisionChips, VARIANTS_ANCHOR } from '../../model'
import { agreedText, revisionWords, thingsBeforeRelease } from '../../list/list-model'
import { isOneSize, isProtective, typeWordOf } from '@nexus/factory-domain/product/sheet/paper'
import { useSay } from '../../release/words'
import { gateItemKey } from '../overview/model'
import { productSheetOf, sheetPartWords } from '../../sheet/sheet-model'
import { SheetPage } from '../../sheet/view/SheetPage'
import { boldFirst, SizedChips } from './SizedChips'
import { customsDraftOf, customsErrors, customsPatch, hsCodeText, refusedCustoms, type CustomsDraft, type CustomsField } from '../customs'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
// B-W2b-237: the depth's parts (identity in depth, the lifecycle, completeness, where-used).
import type { StyleDepthSlots } from '../overview/slots'
// ---- owb-pd4 (step 4.3): the Overview in the section kit ----
import { bandPictureOf, beforeReleaseRows, howItIsMadeOf, madeForOf, materialWordsOf, overviewSectionsFor, sizesAnswerOf, summaryRowsOf, whereUsedOf } from '../product-model'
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
        <ReleaseSection style={style} model={model} />
        <PricesSection model={model} />
      </div>
      <MadeSection model={model} />
      {has('used') ? <UsedSection model={model} actions={actions} /> : null}
      <VariantsSection style={style} model={model} actions={actions} depth={depth} />
    </div>
  )
}

/** owr-s4-14b (look C4 / SP-4; design prod.js:81, :142): the material as the PDF names it — the leathers, else the BOM's main line. */
// owr-s4-15b (look C4): the main material by the server's ONE rule (the leathers read's `mainMaterial`) — the PDF, the gate and the Tech pack's.
const materialOf = (model: StyleRecordViewModel): string | null => materialWordsOf(model.leathers?.status === 'ready' ? model.leathers.value : null)

/** The answer line: the state, the revisions, the orders — one sentence before every section (design answerLine). */
function ProductAnswer({ style, model }: { style: StyleView; model: StyleRecordViewModel }) {
  const { t, tp } = useProductWords()
  const revisions = revisionChips({ releasedRevision: releasedOf(style.revisions)?.revision ?? null, draftRevision: draftOf(style.revisions)?.revision ?? null })
  const orders = model.orders?.status === 'ready' ? model.orders.value.totals.openOrders : null
  // owr-s4-14b (look C4; design prod.js:85 `answerLine('shirt', PROD_ST[prodState(p)][0], <b>PROD_ST[…][1].</b> …)`, :15 PROD_ST): the
  // line wears the state's tone — a draft neutral slate, a draft with nothing open violet "Ready for release.", active emerald, archived
  // slate (never yellow or blue); "nothing open" is the ONE count (list-model thingsBeforeRelease).
  const open = draftOf(style.revisions) ? thingsBeforeRelease(model.gateSummary?.status === 'ready' ? model.gateSummary.value : null) : null
  const ready = style.status === 'DRAFT' && open === 0
  return (
    <AnswerLine icon={<Shirt size={16} />} tone={style.status === 'ACTIVE' ? 'emerald' : ready ? 'violet' : 'slate'}>
      <b>{ready ? tp('list.readyToRelease') : tp(`status.${style.status}`)}.</b> {revisions.length ? `${revisions.map((chip) => tp(`list.rev.${chip.kind}`, { revision: chip.revision })).join(' · ')}.` : t('overview.answer.noRevision')}{' '}
      {orders === null ? '' : orders > 0 ? t('overview.answer.inOrders', { count: orders }) : t('overview.answer.noOrders')}
    </AnswerLine>
  )
}

/**
 * Design (owb-pd-lm2, A4): the A4 product sheet itself on a paper — the same page the PDF prints. owr-s4-6 (C4; prototype
 * prod.js:86, 180): "Download the sheet" downloads the PDF at once, as the band's "Product sheet (PDF)".
 */
function DesignSection({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const locale = useLocale()
  const part = model.gallery?.part
  // owr-s4-14b (look SP-4; design prod.js:142): the same six facts as the PDF — the material as the PDF names it (the leathers, else the
  // BOM's main line; the row is always there), the pictures by the domain's ONE rule.
  const sheet = productSheetOf({
    style,
    gallery: part?.status === 'ready' ? part.value : null,
    materials: model.leathers?.status === 'ready' ? model.leathers.value.mainMaterial : null,
    company: model.factoryName ?? null,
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
          <SheetPage model={sheet} />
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
  // rest of the facts (season, numbering, customs, SKUs, description) stand in Variants and markets below. owr-s4-14b (look C4; design
  // prod.js:81 kv([...]) and v2.css:883 `.kv` — as many 170 px columns as fit, labels in small capitals): the design's grid
  // (`fw-pd-kv`, three columns at this width), MATERIALS always (the leathers, else the main line; else "Not chosen yet" for a
  // protective product, "Fabric" for another — every reader, Sam too: the leathers read is product.styles.view), and no sentence over
  // the facts (the design has none; who may change them sees "Change").
  const main = materialOf(model)
  const protective = isProtective(style)
  const ppe = style.ppeCategory !== 'NOT_PPE'
  const revision = revisionWords({ releasedRevision: releasedOf(style.revisions)?.revision ?? null, draftRevision: draftOf(style.revisions)?.revision ?? null })
  const reading = model.leathers?.status === 'loading' && main === null
  return (
    <Section id="pd-facts" icon={<FileText />} tone="slate" title={t('overview.facts.title')} buttons={buttons} info={<p>{t('overview.facts.info')}</p>}>
      {editing ? (
        <IdentityForm style={style} model={model} actions={actions} onDone={() => setEditing(false)} />
      ) : (
        <KeyValue
          className="fw-pd-kv"
          items={[
            { label: tp('identity.code'), value: <span className="fw-st-mono">{style.code}</span> },
            { label: tp('identity.name'), value: style.name },
            // owr-s4-15b (look round 3 C4; design prod.js:81 `['Type', KIND_WORD[p.kind]]` — one word in every place): the product type's
            // name, else the kind (factory-domain sheet/paper typeWordOf) — the list, the sheet, its PDF and the Tech pack cover say the same.
            { label: t('sheet.type'), value: say(sheetPartWords(typeWordOf({ productType: style.productType, typeName: style.typeName ?? null }))) },
            { label: t('sheet.family'), value: say(madeForOf(style)) },
            { label: t('overview.facts.materials'), value: main ?? (reading ? '…' : <span className="fw-st-hint">{t(protective ? 'overview.facts.notChosen' : 'sheet.fabric')}</span>) },
            ...(ppe ? [{ label: t('sheet.protection'), value: style.ppeClass ? t('overview.facts.ceClass', { class: style.ppeClass }) : <span className="fw-st-hint">{t('overview.facts.noClass')}</span> }] : []),
            { label: t('sheet.revisionLabel'), value: revision.length ? revision.map(say).join(' · ') : t('overview.answer.noRevision') },
          ]}
        />
      )}
    </Section>
  )
}

/**
 * Sizes (owb-pd-lm2, A4): the answer (its first sentence bold), How it is sized (Made to measure │ In sizes), the sizes with the base
 * marked. owr-s4-14b (look C4; design prod.js:77 `mfield` "Sizes (the base size is marked)" with a chip per size, "L · base"; v2.css:854
 * `.mfield .pchip{height:34px;padding:0 13px;border-radius:17px}`, :697 pressed = primary-soft fill + primary border): the label above
 * the sizes and each size a round chip, pressed (the product is made in it).
 */
function SizesShort({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t, tp } = useProductWords()
  const answer = sizesAnswerOf(style)
  // owr-s4-15b (look round 3 C4; design prod.js:77 "One size · base"): a one-size scale's code ("ONE") is said as the design's "One size".
  const sizeWord = (size: string) => (isOneSize(size) ? tp('list.oneSize') : size)
  return (
    <Section id="pd-sizes" icon={<Ruler />} tone="blue" count={style.sizes.length || null} title={t('sizes.title')} answer={boldFirst(t(answer.key, answer.params))} info={<p>{t('sizes.info')}</p>}>
      <SizedChips style={style} model={model} actions={actions} />
      {style.sizes.length > 0 ? (
        <div className="fw-pd-field">
          <span className="fw-pt-label" id="fw-pd-marked">
            {t('sizes.marked')}
          </span>
          <span className="fw-pd-sizes" role="list" aria-labelledby="fw-pd-marked">
            {style.sizes.map((size) => (
              <span key={size} role="listitem" className={size === style.baseSize ? 'fw-pd-size is-base' : 'fw-pd-size'}>
                {size === style.baseSize ? t('sizes.baseMark', { size: sizeWord(size) }) : sizeWord(size)}
              </span>
            ))}
          </span>
        </div>
      ) : null}
    </Section>
  )
}

/**
 * Before release — owr-s4-14b (look C4; design prod.js:84 `sec({ title:'Before release', icon:'check', tone:gaps.length ? 'yellow' :
 * 'emerald', n:gaps.length || null, answer: … })` with one `reqrow` per gap, v2.css:884 `.reqrow`): the count badge, ONE sentence and
 * one warning row per thing, the tile yellow while things are open. The count is the ONE count (list-model thingsBeforeRelease) of the
 * gate summary — the band and the list say the same number; the rows are the draft's gate blockers (product.bom.view; "Show me" kept:
 * it lands on the place to fix, nothing is lost); a reader without the BOM reads the first thing and how many more. The completeness
 * score, the warnings and the "Open the check" button are not here (the design has none): the band's "Release revision n" opens the
 * check, which keeps the score and every warning.
 */
function ReleaseSection({ style, model }: { style: StyleView; model: StyleRecordViewModel }) {
  const { t, tp } = useProductWords()
  const say = useSay()
  const td = useT('products-styles-depth')
  const draft = draftOf(style.revisions)
  const released = releasedOf(style.revisions)
  const summary = model.gateSummary?.status === 'ready' ? model.gateSummary.value : null
  const count = draft ? thingsBeforeRelease(summary) : null
  const answer =
    style.status === 'ARCHIVED' ? (
      t('overview.release.archived')
    ) : !draft ? (
      released ? t('overview.release.released', { revision: released.revision }) : tp('check.noRevision')
    ) : count === null ? undefined : count > 0 ? (
      <b>{t('overview.release.things', { count })}</b>
    ) : (
      boldFirst(t('overview.release.ready'))
    )
  const gate = model.gateDetail?.status === 'ready' ? model.gateDetail.value : null
  const facts = { bom: model.bom.status === 'ready' ? model.bom.value : null, routing: model.routing.status === 'ready' ? model.routing.value : null }
  let body: ReactNode = null
  if (style.status !== 'ARCHIVED' && draft && count !== null && count > 0) {
    if (gate && gate.revision.id === draft.id) {
      const rows = beforeReleaseRows(gate, facts, { prefix: model.prefix, styleId: style.id })
      body = (
        <ul className="fw-pd-reqs">
          {rows.map((row, index) => (
            <li key={index} className="fw-pd-req">
              <TriangleAlert size={15} aria-hidden />
              <span className="fw-pd-req-text">{say(row.words)}</span>
              {row.href ? (
                <Link className="fw-st-link" href={row.href}>
                  {tp('check.showMe')}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )
    } else if (model.gateDetail?.status === 'loading') body = <PartReading rows={2} />
    else if (summary?.things && summary.things.length > 0) {
      // owr-s4-20c (look round 4 SP-3 c; design prod.js:84): a reader without the BOM (Sam) reads one worded row per thing too — the gate
      // summary's things, in the BOM reader's words where they name no line, step or colourway (product-model summaryRowsOf).
      body = (
        <ul className="fw-pd-reqs">
          {summaryRowsOf(summary.things).map((row, index) => (
            <li key={index} className="fw-pd-req">
              <TriangleAlert size={15} aria-hidden />
              <span className="fw-pd-req-text">{'words' in row ? say(row.words) : td(gateItemKey(row.item))}</span>
            </li>
          ))}
        </ul>
      )
    } else if (summary?.first) {
      // An older summary without its things: a reader without the BOM (the gate's detail is product.bom.view) reads the first thing by
      // its name, and how many more.
      body = (
        <ul className="fw-pd-reqs">
          <li className="fw-pd-req">
            <TriangleAlert size={15} aria-hidden />
            <span className="fw-pd-req-text">{td(gateItemKey(summary.first.code))}</span>
          </li>
          {count > 1 ? <li className="fw-st-hint">{t('overview.release.more', { count: count - 1 })}</li> : null}
        </ul>
      )
    }
  }
  return (
    <Section id="pd-release" icon={<Check />} tone={count !== null && count > 0 ? 'yellow' : 'emerald'} count={count || null} title={t('overview.release.title')} answer={answer} info={<p>{t('overview.release.info')}</p>}>
      {body}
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
        {/* owr-s4-f1 (finish row 2; prototype prod.js:82 → the Agreed prices page): Finance › Agreed prices, not the price lists. */}
        <Link href={`${model.prefix}/finance/agreed-prices`}>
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

/**
 * Where it is used (owb-pd-lm2, A4): one row per open order — its picture, number · customer, its state and pieces, a chevron — as the
 * prototype. owr-s4-14b (look C4; design prod.js:80 `linkrow`: `<b>num</b> · subject <small>lifeWords</small>`, answer '' when orders
 * exist): the state in small text under the line (no chip), no lead sentence (the count is the section's badge, the pieces stand in
 * each row); a reader of her own orders only reads "No open order of yours …" (never that none has it).
 */
function UsedSection({ model, actions }: { model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const words = useCellWords()
  const part = model.orders
  const rows = part?.status === 'ready' ? whereUsedOf(part.value.lines) : []
  const shown = rows.slice(0, 6)
  const picture = bandPictureOf(model.gallery?.part.status === 'ready' ? model.gallery.part.value : null)
  const lifeWords = (life: (typeof rows)[number]['life']) => {
    const word = lifeChipOf({ life }).word
    return words.life(word.key, word.params)
  }
  return (
    <Section
      id="pd-used"
      icon={<ShoppingBag />}
      tone="orange"
      count={rows.length || null}
      title={t('overview.used.title')}
      answer={part?.status === 'ready' && rows.length === 0 ? t(model.can.ordersAll === false ? 'overview.used.noneOwn' : 'overview.used.none') : undefined}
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
                      {/* owr-s4-f11 (walk W6; design prod.js:80 "number · subject"): the order's subject; none: its customer, as before */}
                      <b>{row.orderNumber}</b> · {row.subject ?? row.customer ?? t('overview.used.noCustomer')}
                    </span>
                    <span className="fw-pd-rowsub">
                      {lifeWords(row.life)} · {t('overview.used.pieces', { count: row.pieces })}
                    </span>
                  </span>
                  {model.ordersOpen ? <ChevronRight size={16} aria-hidden /> : null}
                </>
              )
              return (
                <li key={row.orderId}>
                  {model.ordersOpen ? (
                    // owr-s4-f11 (walk W6; design prod.js:80 `go …|order|<id>|lines`): the row opens the order's Lines tab
                    <Link className="fw-pd-row" href={`${model.prefix}/sales/orders/${encodeURIComponent(row.orderId)}?tab=lines`}>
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
