'use client'

import { Fragment, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { asksAgain } from '@nexus/factory-domain/product/styles/protection'
import { Check, ChevronRight, Download, FileText, Image as ImageIcon, Layers, Pencil, Route as RouteIcon, Ruler, Shirt, ShoppingBag, Tag, TriangleAlert } from 'lucide-react'
import { Disclosure, Field, KeyValue } from '@nexus/ui/components'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { EditModeBar, FileDropzone, Textarea } from '../../../../../lib/i18n/ds-parts'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import { formatDateTime, formatMoney } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AnswerLine, PartFailed, PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import type { StylePatch, StyleView } from '../../api'
import { countryName, countryOptions } from '../../../../parties/_shared/model'
import { PpeFields, settlePpe, type PpeValue } from '../../forms'
import { decimalText, draftOf, mayEditFacts, releasedOf, revisionChips, VARIANTS_ANCHOR } from '../../model'
import { agreedText, revisionWords, thingsBeforeRelease } from '../../list/list-model'
import { isOneSize, typeWordOf } from '@nexus/factory-domain/product/sheet/paper'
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
import { bandPictureOf, beforeReleaseRows, howItIsMadeOf, madeForOf, mainPicturesOf, materialWordsOf, overviewSectionsFor, sizesAnswerOf, summaryRowsOf, usedRowsOf } from '../product-model'
import { OrderLinkRows } from './OrderLinkRows' // owr-s5-f5a (rows 7 + 9): the ONE order row
import { useProductWords } from '../product-words'
import { GallerySection } from '../gallery/view/GallerySection'
import { fileProblem, galleryHeld, PICTURE_MAX_BYTES, pictureSrc } from '../gallery/gallery-model'
import { VariantsTab } from './VariantsTab'
import { departmentToneClass } from '../../../../../lib/department/model'
import { DepartmentFace } from '../../made/view/MadeView'
import { sized } from '../../../../../lib/size'
import { counted } from '@nexus/factory-domain/product/units/words'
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
  // Nobody said yet if it protects: no answer is chosen for the person.
  ppe: { ppeCategory: style.protectionSaid ? style.ppeCategory : null, ppeStandard: style.ppeStandard, ppeClass: style.ppeClass },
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
  if (draft.ppe.ppeCategory !== null && (!style.protectionSaid || asksAgain(style, draft, style.typeName) || draft.ppe.ppeCategory !== style.ppeCategory || draft.ppe.ppeStandard !== style.ppeStandard || draft.ppe.ppeClass !== style.ppeClass)) {
    patch.ppeCategory = draft.ppe.ppeCategory
    patch.ppeStandard = draft.ppe.ppeStandard
    patch.ppeClass = draft.ppe.ppeClass
  }
  return { ...patch, ...customsPatch(style, draft.customs) }
}

/**
 * Another type or another name. Other goods that become riding clothing, or get the name of something that protects: their "no" is no answer any
 * more, so none is chosen; back again, it is what it was.
 */
export function kindChosen(style: StyleView, draft: Identity, chosen: Partial<Pick<Identity, 'productType' | 'name' | 'description'>>): Identity {
  const next = { ...draft, ...chosen }
  const { productType } = next
  const was = asksAgain(style, draft, style.typeName)
  const now = asksAgain(style, next, style.typeName)
  const ppe = now && !was && draft.ppe.ppeCategory === 'NOT_PPE' ? { ppeCategory: null, ppeStandard: null, ppeClass: null } : was && !now && draft.ppe.ppeCategory === null ? identityOf(style).ppe : draft.ppe
  return { ...next, ppe: settlePpe(ppe, productType) }
}

function applyDesignDraft(style: StyleView, base: Identity, patch: StylePatch): Partial<Identity> {
  return {
    ...(patch.name !== undefined ? { name: patch.name ?? '' } : {}),
    ...(patch.productType !== undefined ? { productType: patch.productType } : {}),
    ...(patch.season !== undefined ? { season: patch.season ?? '' } : {}),
    ...(patch.ppeCategory !== undefined ? { ppe: { ppeCategory: patch.ppeCategory, ppeStandard: patch.ppeStandard ?? null, ppeClass: patch.ppeClass ?? null } } : { ppe: patch.productType === undefined && patch.name === undefined ? base.ppe : kindChosen(style, base, { ...(patch.productType !== undefined ? { productType: patch.productType } : {}), ...(patch.name ? { name: patch.name } : {}) }).ppe }),
    customs: {
      hsCode: patch.hsCode !== undefined ? (patch.hsCode ?? '') : base.customs.hsCode,
      originCountry: patch.originCountry !== undefined ? (patch.originCountry ?? '') : base.customs.originCountry,
      netMassKg: patch.netMassKg !== undefined ? (patch.netMassKg ?? '') : base.customs.netMassKg,
    },
  }
}

/**
 * SCR-041 Overview — owb-pd4 step 4.3 (design § 5q, prototype prod.js prodBody): the product's Overview in the section kit (the order
 * page's card look): the answer line · What is still open, How it is made (the route as departments, never a minute, and the first materials),
 * Sizes (short), Agreed prices (price grain) | Picture, Product facts, Where it is used (the open orders) · the sheet · ONE closed section "Variants and markets"
 * at the bottom with today's colourways and sizes, SKUs and GTINs, markets, pictures, names per language, private label and
 * lifecycle (S4 settle 12: short pages, nothing lost). A pair never leaves an empty half: a section without its partner takes the row.
 */
export function OverviewTab({ style, model, actions, depth, stillOpen }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; depth?: StyleDepthSlots; /** "What is still open", its own container's card. */ stillOpen?: ReactNode }) {
  const sections = overviewSectionsFor(model.can, { orders: model.orders !== undefined })
  const has = (section: (typeof sections)[number]) => sections.includes(section)
  // owb-pd-lm2 (look match A4, prototype prodBody): Design wide → Product facts │ Sizes → Before release │ Agreed prices → How it is made
  // → Where it is used → (ours) Variants and markets, closed. The price card is there for every reader: without the price grain it says
  // so in one line (no amount, no key of one).
  return (
    <div className="fw-pt fw-pd-ov">
      <ProductAnswer style={style} model={model} />
      <div className="fw-pd-first">
        <div>
          {stillOpen ?? <ReleaseSection style={style} model={model} />}
          <MadeSection style={style} model={model} />
          <SizesShort style={style} model={model} actions={actions} />
          <PricesSection model={model} onType={actions?.onTypePrice} />
        </div>
        <div>
          <PictureSection model={model} actions={actions} />
          <FactsSection style={style} model={model} actions={actions} everyCustomer={depth?.everyCustomer} lookAgain={depth?.lookAgain} />
          {has('used') ? <UsedSection model={model} actions={actions} /> : null}
        </div>
      </div>
      <DesignSection style={style} model={model} actions={actions} />
      <VariantsSection style={style} model={model} actions={actions} depth={depth} />
    </div>
  )
}

/** Pictures of a product: what the store takes. */
const PICTURE_TYPES = '.jpg,.jpeg,.png,.webp'

/** The picture every card and list shows. None yet: it is dropped here, one press. The rest of the pictures is in Variants and markets. */
function PictureSection({ model, actions }: { model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const tg = useT('products-gallery')
  const [refused, setRefused] = useState<string | null>(null)
  const gallery = model.gallery
  const view = gallery?.part.status === 'ready' ? gallery.part.value : null
  const pictures = mainPicturesOf(view, 2)
  const held = !gallery || !view || galleryHeld(gallery, view, 'upload') !== null || !actions?.gallery?.onUpload
  const send = (files: readonly File[]) => {
    const problem = files.map((file) => fileProblem(file, PICTURE_MAX_BYTES)).find(Boolean) ?? null
    setRefused(problem)
    const good = files.filter((file) => fileProblem(file, PICTURE_MAX_BYTES) === null)
    if (good.length > 0) actions?.gallery?.onUpload?.(good, { kind: 'PHOTO', revisionId: null, colourwayId: null, caption: null })
  }
  return (
    <Section id="pd-picture" icon={<ImageIcon />} tone="pink" title={t('overview.picture.title')}>
      {gallery?.part.status === 'loading' ? (
        <PartReading rows={1} height={180} />
      ) : pictures.length > 0 ? (
        <div className="fw-pd-firstpics">
          {pictures.map((picture) => (
            <img key={picture.id} src={pictureSrc(picture) ?? undefined} alt={picture.caption ?? t('overview.picture.alt')} loading="lazy" />
          ))}
        </div>
      ) : held ? (
        <Quiet>{t('overview.picture.none')}</Quiet>
      ) : (
        <FileDropzone accept={PICTURE_TYPES} maxBytes={PICTURE_MAX_BYTES} disabled={gallery?.busy === true} hint={t('overview.picture.hint')} onFiles={send} />
      )}
      {refused && <p className="fw-pt-quiet" role="alert">{tg(refused)}</p>}
    </Section>
  )
}

/** owr-s4-14b (look C4 / SP-4; design prod.js:81, :142): the material as the PDF names it — the leathers, else the BOM's main line. */
// owr-s4-15b (look C4): the main material by the server's ONE rule (the leathers read's `mainMaterial`) — the PDF, the gate and the Tech pack's.
const materialOf = (model: StyleRecordViewModel): string | null => materialWordsOf(model.leathers?.status === 'ready' ? model.leathers.value : null)

/** The answer line: the state, the revisions, the orders — one sentence before every section (design answerLine). */
function ProductAnswer({ style, model }: { style: StyleView; model: StyleRecordViewModel }) {
  const { t, tp } = useProductWords()
  const revisions = revisionChips({ releasedRevision: releasedOf(style.revisions)?.revision ?? null, draftRevision: draftOf(style.revisions)?.revision ?? null })
  // owr-s5-f5a (PRODUCTS row 7; prod.js:85 "It is in N order(s)." / "No order uses it yet."): every order but a cancelled or withdrawn one.
  const orders = model.orders?.status === 'ready' ? model.orders.value.used.count : null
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
function FactsSection({ style, model, actions, everyCustomer, lookAgain }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; /** The tick "For every customer", in the open: nobody looks for it in a closed section. */ everyCustomer?: ReactNode; /** Beside a "no" that has no reason: the button that asks again. */ lookAgain?: ReactNode }) {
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
  // (`fw-pd-kv`, three columns at this width), MATERIALS always (the leathers, else the main line; else "Not chosen yet",
  // never a guess — every reader, Sam too: the leathers read is product.styles.view), and no sentence over
  // the facts (the design has none; who may change them sees "Change").
  const main = materialOf(model)
  const ppe = !style.protectionSaid || style.ppeCategory !== 'NOT_PPE' || style.unsureNo === true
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
            { label: t('overview.facts.materials'), value: main ?? (reading ? '…' : <span className="fw-st-hint">{t('overview.facts.notChosen')}</span>) },
            ...(ppe ? [{ label: t('sheet.protection'), value: !style.protectionSaid ? <span className="fw-st-hint">{tp('ppe.short.NOT_SAID')}</span> : style.unsureNo ? <span className="fw-pd-again">{tp('list.protection.unsureNo')} {lookAgain}</span> : style.ppeClass ? t('overview.facts.ceClass', { class: style.ppeClass }) : <span className="fw-st-hint">{t('overview.facts.noClass')}</span> }] : []),
            { label: t('sheet.revisionLabel'), value: revision.length ? revision.map(say).join(' · ') : t('overview.answer.noRevision') },
          ]}
        />
      )}
      {everyCustomer}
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
  const sizeWord = (size: string) => (isOneSize(size) ? tp('list.oneSize') : sized(size))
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

/** What it costs: the price for every customer, and what is agreed (owb-pd-lm2, A4): the lowest and highest agreed price of the product over every customer (price grain); without it one line. */
function PricesSection({ model, onType }: { model: StyleRecordViewModel; onType?: (() => void) | undefined }) {
  const { t } = useProductWords()
  const locale = useLocale()
  const part = model.agreed
  const row = part?.status === 'ready' ? part.value : null
  const text = row ? agreedText(row.agreedRange ?? null, locale) : null
  const everyone = model.grains.price ? model.everyone : undefined
  const lists =
    model.grains.price && model.can.prices ? (
      <Button key="lists" size="sm" asChild>
        {/* owr-s4-f1 (finish row 2; prototype prod.js:82 → the Agreed prices page): Finance › Agreed prices, not the price lists. */}
        <Link href={`${model.prefix}/finance/agreed-prices`}>
          <Tag size={13} aria-hidden /> {t('overview.prices.lists')}
        </Link>
      </Button>
    ) : null
  const money = (price: string): string => formatMoney(Number(price), everyone!.currency, locale)
  /** What it costs today, a line each: every customer first, then each customer with a price of their own. */
  const lines: { readonly id: string; readonly words: ReactNode }[] = [
    ...(everyone?.priced
      ? [
          {
            id: 'everyone',
            words: (
              <>
                {everyone.price === null ? t('overview.prices.everyoneSome') : t(everyone.notAll ? 'overview.prices.everyoneBut' : 'overview.prices.everyone', { price: money(everyone.price) })}{' '}
                {everyone.others ? `${t('overview.prices.others')} ` : null}
                {everyone.listHref ? <Link className="fw-st-link" href={everyone.listHref}>{t('overview.prices.list')}</Link> : null}
              </>
            ),
          },
        ]
      : []),
    ...(everyone?.own ?? []).map((row) => ({
      id: row.id,
      words: `${row.price === null ? t('overview.prices.oneSome', { customer: row.name }) : t('overview.prices.one', { price: money(row.price), customer: row.name })}${row.others ? ` ${t('overview.prices.others')}` : ''}`,
    })),
    ...(everyone?.ownMore ? [{ id: 'more', words: t('overview.prices.more', { count: everyone.ownMore }) }] : []),
  ]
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
  ) : lines.length > 0 ? (
    lines[0]!.words
  ) : part?.status === 'ready' ? (
    // "No price yet" only when it was read: who does not read the price lists hears of the agreed ones alone.
    t(everyone ? 'overview.prices.none' : 'overview.prices.noneAgreed')
  ) : undefined
  const type = onType ? (
    <Button key="type" size="sm" variant={everyone?.priced ? 'secondary' : 'primary'} onClick={onType}>
      {t(everyone?.priced ? 'overview.prices.typeOne' : 'overview.prices.type')}
    </Button>
  ) : null
  return (
    <Section id="pd-prices" icon={<Tag />} tone="emerald" title={t('overview.prices.title')} answer={answer} buttons={[type, lists].filter((button) => button !== null)} info={<p>{t('overview.prices.info')}</p>}>
      {(text ? lines : lines.slice(1)).map((line) => (
        <p key={line.id} className="fw-pd-every">
          {line.words}
        </p>
      ))}
      {!model.grains.price ? null : !part || part.status === 'idle' ? <Quiet>{t('overview.prices.notRead')}</Quiet> : part.status === 'loading' ? <PartReading rows={1} /> : part.status === 'error' ? <PartFailed part={t('overview.prices.title')} problem={part.problem} /> : null}
    </Section>
  )
}

/** How it is made (owb-pd-lm2, A4): "6 departments. Pattern → Cutting → …" — the route's departments in order, never a minute; Route for the person who changes routes. */
function MadeSection({ style, model }: { style: StyleView; model: StyleRecordViewModel }) {
  const { t } = useProductWords()
  const tp = useT('products')
  const locale = useLocale()
  const route = howItIsMadeOf(model.routeSummary, locale)
  const lines = model.bom.status === 'ready' ? model.bom.value.lines : []
  const href = `${model.prefix}/products/styles/${style.id}?tab=made${model.revisionId ? `&rev=${model.revisionId}` : ''}`
  const may = (model.can.routingManage || model.can.bomManage || model.can.draftsEdit) && style.status !== 'ARCHIVED'
  const button = model.can.bomView ? (
    <Button key="made" size="sm" asChild>
      <Link href={href}>{t(may ? 'overview.made.change' : 'overview.made.look')}</Link>
    </Button>
  ) : null
  const rest = lines.length - FIRST_MATERIALS
  return (
    <Section id="pd-made" icon={<RouteIcon />} tone="cyan" title={t('overview.made.title')} buttons={button ? [button] : []} info={<p>{t('overview.made.info')}</p>}>
      {route.length === 0 ? (
        <Quiet>{t('overview.made.none')}</Quiet>
      ) : (
        <ol className="fw-made-route" aria-label={t('overview.made.title')}>
          {route.map((dept, index) => (
            <Fragment key={`${index}:${dept.no}`}>
              <li className={`fw-made-tile ${departmentToneClass(dept.tone)}`}>
                <span className="fw-made-tile-face">
                  <DepartmentFace dept={dept} name={dept.shortName} />
                </span>
              </li>
              {index < route.length - 1 && (
                <li className="fw-made-then" aria-hidden="true">
                  <ChevronRight size={14} />
                </li>
              )}
            </Fragment>
          ))}
        </ol>
      )}
      {model.can.bomView && lines.length > 0 && (
        <>
          <table className="fw-made-table">
            <thead>
              <tr>
                <th scope="col">{t('overview.made.material')}</th>
                <th scope="col">{t('overview.made.for')}</th>
                <th scope="col" className="is-num">
                  {t('overview.made.amount')}
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.slice(0, FIRST_MATERIALS).map((line) => (
                <tr key={line.id}>
                  <th scope="row">{[line.item.name, line.itemColour?.name].filter(Boolean).join(', ')}</th>
                  <td data-label={t('overview.made.for')}>{line.placement ?? '—'}</td>
                  <td data-label={t('overview.made.amount')} className="is-num">
                    {counted(decimalText(line.qty, locale), tp(`uom.${line.uom}`))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rest > 0 && (
            <Link className="fw-pd-morelink" href={href}>
              {t('overview.made.more', { count: rest })}
            </Link>
          )}
        </>
      )}
    </Section>
  )
}
/** The materials the first tab shows; the rest is one press away. */
const FIRST_MATERIALS = 3

/**
 * Where it is used (owb-pd-lm2, A4): one row per order — its picture, number · subject, its state and pieces, a chevron — as the
 * prototype (owr-s5-f5a row 7: every order but a cancelled or withdrawn one, prod.js:34). owr-s4-14b (look C4; design prod.js:80 `linkrow`: `<b>num</b> · subject <small>lifeWords</small>`, answer '' when orders
 * exist): the state in small text under the line (no chip), no lead sentence (the count is the section's badge, the pieces stand in
 * each row); a reader of her own orders only reads "No open order of yours …" (never that none has it).
 */
function UsedSection({ model, actions }: { model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const part = model.orders
  // owr-s5-f5a (PRODUCTS row 7; prod.js:34 `prodOrders`, :80): EVERY order with the product but a cancelled or withdrawn one — Draft and
  // Sent orders too — the newest six, the badge and "And n more" the read's count; the rows the ONE order row (./OrderLinkRows).
  const count = part?.status === 'ready' ? part.value.used.count : 0
  const rows = part?.status === 'ready' ? usedRowsOf(part.value.used, model.prefix, model.ordersOpen === true) : []
  const picture = bandPictureOf(model.gallery?.part.status === 'ready' ? model.gallery.part.value : null)
  return (
    <Section
      id="pd-used"
      icon={<ShoppingBag />}
      tone="orange"
      count={count || null}
      title={t('overview.used.title')}
      answer={part?.status === 'ready' && count === 0 ? t(model.can.ordersAll === false ? 'overview.used.noneOwn' : 'overview.used.none') : undefined}
      info={<p>{t('overview.used.info')}</p>}
    >
      {!part || part.status === 'idle' || part.status === 'loading' ? (
        <PartReading rows={2} />
      ) : part.status === 'error' ? (
        <PartFailed part={t('overview.used.title')} problem={part.problem} onRetry={actions?.onRetryOrders} />
      ) : rows.length === 0 ? null : (
        <>
          <OrderLinkRows rows={rows} pictures={model.orderPictures} productPicture={picture} />
          {count > rows.length && <Quiet>{t('overview.used.more', { count: count - rows.length })}</Quiet>}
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
    <Section id={VARIANTS_ANCHOR} icon={<Layers />} tone="slate" title={t('overview.variants.title')} answer={t('overview.variants.answer', { count: style.colourwayCount, skus: style.skuCount })} info={<p>{t('overview.variants.info')}</p>}>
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
        { label: tp('identity.ppe'), value: !style.protectionSaid ? tp('ppe.short.NOT_SAID') : style.ppeCategory === 'NOT_PPE' ? tp('ppe.short.NOT_PPE') : [tp(`ppe.short.${style.ppeCategory}`), style.ppeStandard].filter(Boolean).join(' · ') },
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
  const [seed] = useState(() => (model.identityDraft ? { ...base, ...applyDesignDraft(style, base, model.identityDraft) } : undefined))
  const [saving, setSaving] = useState(false)
  // Read again under what is typed: the fields one changed stay, every other follows. Kept whole, the form sent the old words of the others back too.
  const form = useTypedForm<Identity>({
    read: base,
    seed,
    of: style.id,
    named: (field, says) => {
      if (field === 'productType') return [t('identity.type'), t(`productType.${says.productType}`)]
      if (field === 'brandPartyId') return [t('identity.brand'), style.brand?.name ?? t('identity.ownCollection')]
      if (field === 'mtmAllowed') return [t('identity.mtm'), says.mtmAllowed]
      if (field === 'ppe') return [t('identity.ppe'), says.ppe.ppeCategory && t(`ppe.category.${says.ppe.ppeCategory}`)]
      if (field === 'customs') return [t('customs.title'), [says.customs.hsCode, says.customs.originCountry, says.customs.netMassKg && `${says.customs.netMassKg} kg`].filter(Boolean)]
      return [t(`identity.${field}`), says[field]]
    },
    onSave: async (typed) => {
      setSaving(true)
      const done = (await actions?.onSaveIdentity?.(identityPatch(style, typed))) ?? false
      setSaving(false)
      if (done) onDone()
      return done
    },
  })
  const draft = form.draft ?? base
  const setDraft = form.setDraft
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
  const save = () => {
    if (held || count === 0) return
    form.save()
  }
  const brandName = style.brand ? style.brand.name : t('identity.ownCollection')
  /** Which field opened the question again: said beside it. */
  const asked = draft.ppe.ppeCategory !== null || !asksAgain(style, draft, style.typeName) ? null : asksAgain(style, { ...style, productType: draft.productType }, style.typeName) ? 'TYPE' : 'NAME'
  return (
    <div className="fw-st-form">
      <p className="fw-st-hint">{t('identity.intro')}</p>
      <div className="fw-st-form-grid">
        <Field label={t('identity.code')} required hint={codeFrozen ? t('identity.codeFrozen') : t('identity.codeHint')}>
          {codeFrozen ? <p className="fw-st-static">{style.code}</p> : <Input value={draft.code} maxLength={24} onChange={(event) => set('code', event.target.value.toUpperCase())} />}
        </Field>
        <Field label={t('identity.name')} required hint={asked === 'NAME' ? t('ppe.again') : undefined}>
          <Input value={draft.name} maxLength={200} onChange={(event) => setDraft((current) => kindChosen(style, current, { name: event.target.value }))} />
        </Field>
        <Field label={t('identity.type')} hint={asked === 'TYPE' ? t('ppe.again') : undefined}>
          <Select
            value={draft.productType}
            onChange={(event) => {
              const productType = event.target.value as StyleView['productType']
              setDraft((current) => kindChosen(style, current, { productType }))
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
      {style.ppeCategory === 'NOT_PPE' && draft.ppe.ppeCategory !== null && draft.ppe.ppeCategory !== 'NOT_PPE' ? <p className="fw-st-hint">{t('ppe.becomes')}</p> : null}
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
        <Textarea value={draft.description} rows={3} maxLength={4000} onChange={(event) => setDraft((current) => kindChosen(style, current, { description: event.target.value }))} />
      </Field>
      {count > 0 ? (
        <EditModeBar count={count} message={t('identity.unsaved', { count })} onDiscard={form.discard} onApply={save} applyLabel={t('identity.save')} applyHeldReason={held} busy={saving} saveShortcut />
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
