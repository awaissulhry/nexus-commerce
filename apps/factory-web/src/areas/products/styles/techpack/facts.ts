import { TECH_PACK_SECTIONS, type TechPackAudience, type TechPackSection } from '@nexus/factory-domain/product/techpack/rules'
import type { StyleView } from '../api'
import type { StyleTab } from '../model'
import type { StylePdf, TechPackView } from './api'
import { isOneSize, lacksLeather } from '@nexus/factory-domain/product/sheet/paper'

/**
 * owr-s4-7 (round 38, prototype techpack.js techFacts / prodTechTab) — the Tech pack tab's facts, pure: what ONE reader's copy says, part by
 * part, in the design's order (Cover · Pictures with pins · Logos and artwork · Materials · Colours · Sizes · How it is made · Panels and
 * protection · Labels and packing · Compliance · What changed), each part's answer, count and gaps ("Missing: …" with where it is fixed),
 * the gaps of the whole copy once each, and "Complete: n of 11". The copy is the server's (what a reader never gets is ABSENT from it:
 * no price and no cost for ANY reader, owr-s4-7s); the product's own facts the copy has no key for (made to measure, the PPE class) come
 * from the product's read. Words are keys of `products-techpack` (`techpack.face.*`); the views draw them.
 */

export interface Words {
  readonly key: string
  readonly params?: Record<string, string | number>
}

/** Where a gap or a part's button goes: a tab of the product, or one of the tab's two windows. */
export type Go = { readonly tab: StyleTab } | { readonly window: 'pins' | 'logos'; readonly view?: 'FRONT' | 'BACK' }

export interface Gap {
  readonly words: Words
  readonly go: Go
}

export interface PartFacts {
  readonly section: TechPackSection
  /** "Not in your access." (S4 lead Q9): the part is held by the person's rights; nothing else is drawn. */
  readonly held: boolean
  readonly answer: Words | null
  readonly count: number | null
  readonly miss: readonly Gap[]
  /** The warn line (more than 7 pins on a picture). */
  readonly warn: Words | null
  /** Panels and protection: the second sentence of its answer ("2 of 3 zones have a protector."). */
  readonly zones?: Words
}

export interface TechFacts {
  readonly parts: readonly PartFacts[]
  readonly gaps: readonly Gap[]
  readonly done: number
  readonly total: number
}

/** The readers, in the design's order (TECH_READERS): Factory · Workshop · Customer. */
export const READERS = ['INTERNAL', 'SUBCONTRACTOR', 'BRAND'] as const satisfies readonly TechPackAudience[]

/** Each part's button (prototype `edit`): its tab ("Edit on …"), or its window (Pins… · Logos…). */
export const PART_EDIT: Readonly<Record<TechPackSection, Go>> = {
  COVER: { tab: 'overview' },
  SKETCHES: { window: 'pins', view: 'FRONT' },
  ARTWORK: { window: 'logos' },
  BOM: { tab: 'bom' },
  COLOURWAYS: { tab: 'overview' },
  SIZE_SPEC: { tab: 'sizes' },
  CONSTRUCTION: { tab: 'routing' },
  PROTECTION: { tab: 'sizes' },
  LABELS: { tab: 'compliance' },
  COMPLIANCE: { tab: 'compliance' },
  REVISION_LOG: { tab: 'versions' },
}

/** What a workshop and a customer do not get of a part (prototype TECH_PARTS, the window's ticks); null: all of it. */
export const READER_LOSES: Readonly<Partial<Record<TechPackSection, Readonly<Record<'SUBCONTRACTOR' | 'BRAND', string>>>>> = {
  COVER: { SUBCONTRACTOR: 'techpack.face.pdf.loses.customerCode', BRAND: 'techpack.face.pdf.loses.factoryCode' },
  BOM: { SUBCONTRACTOR: 'techpack.face.pdf.loses.supplier', BRAND: 'techpack.face.pdf.loses.supplier' },
  CONSTRUCTION: { SUBCONTRACTOR: 'techpack.face.pdf.loses.minutes', BRAND: 'techpack.face.pdf.loses.stepNames' },
  REVISION_LOG: { SUBCONTRACTOR: 'techpack.face.pdf.loses.people', BRAND: 'techpack.face.pdf.loses.people' },
}

/** The usual protector zones of a kind of product — the API's own list (apps/factory-api portal-sizes ZONES_OF, design PROT_ZONES). */
export const ZONES_OF: Readonly<Partial<Record<string, readonly string[]>>> = { JACKET: ['SHOULDER', 'ELBOW', 'BACK'], SUIT: ['SHOULDER', 'ELBOW', 'BACK', 'HIP', 'KNEE'], TROUSERS: ['HIP', 'KNEE'] }

/** The proposal "What each zone needs" (prototype TECH_ZONES): a suit and a jacket only. */
export const ZONE_PROPOSAL: Readonly<Partial<Record<string, readonly (readonly [string, string, string])[]>>> = {
  SUIT: [
    ['techpack.face.prot.zone1', 'techpack.face.prot.suit.where1', 'techpack.face.prot.needs1'],
    ['techpack.face.prot.zone2', 'techpack.face.prot.suit.where2', 'techpack.face.prot.needs2'],
    ['techpack.face.prot.zone3', 'techpack.face.prot.suit.where3', 'techpack.face.prot.needs3'],
  ],
  JACKET: [
    ['techpack.face.prot.zone1', 'techpack.face.prot.jacket.where1', 'techpack.face.prot.needs1'],
    ['techpack.face.prot.zone2', 'techpack.face.prot.jacket.where2', 'techpack.face.prot.needs2'],
    ['techpack.face.prot.zone3', 'techpack.face.prot.jacket.where3', 'techpack.face.prot.needs3'],
  ],
}

type StyleFacts = Pick<StyleView, 'productType' | 'ppeCategory' | 'ppeStandard' | 'ppeClass' | 'mtmAllowed' | 'sizes' | 'baseSize'>
type Line = NonNullable<TechPackView['bom']>['sections'][number]['lines'][number]

export const isProtective = (style: Pick<StyleView, 'ppeCategory'>): boolean => style.ppeCategory !== 'NOT_PPE'
/** Made to measure: no size list, cut to the rider's measurements (the product's own read). */
export const isMadeToMeasure = (style: Pick<StyleView, 'mtmAllowed' | 'sizes'>): boolean => style.mtmAllowed && style.sizes.length === 0
export const bomLines = (view: Pick<TechPackView, 'bom'>): Line[] => (view.bom ? view.bom.sections.flatMap((section) => section.lines) : [])
/**
 * The product's main material by name (the design's "Kangaroo or Cowhide", techpack.js:79). owr-s4-15b (look round 3 TP-5 b / C4: the cover
 * named the material list's leather while the Overview, the sheet and its PDF said "Not chosen yet"): the copy's `mainMaterial`, the
 * server's ONE rule (factory-domain product/sheet/paper mainMaterialNamesOf) — the gate, Materials, the Overview and the sheet read it too.
 */
export const leathersOf = (view: Pick<TechPackView, 'style'>): string[] => [...(view.style.mainMaterial ?? [])]
/** The pictures that carry the pins: the FRONT and the BACK (BASE StyleImage.view). */
export const pictureOfView = (view: Pick<TechPackView, 'sketches'>, side: 'FRONT' | 'BACK') => (view.sketches ?? []).find((picture) => picture.view === side) ?? null
/** A share of the picture ("0.4215") as percent (42.15). */
export const percentOf = (share: string): number => Math.round(Number(share) * 10000) / 100

/** Is this part held by the person's rights (the copy says so, S4 lead Q9)? */
const heldOf = (view: Pick<TechPackView, 'sections'>, section: TechPackSection): boolean => view.sections.find((entry) => entry.section === section)?.allowed === false

/** "No CE class is chosen" → Compliance (one gap, many parts). */
const noCe: Gap = { words: { key: 'techpack.face.gap.noCe' }, go: { tab: 'compliance' } }
/** owr-buildc-f12 (W13): "No colour is named" → Overview & variants (where the colours are named; prototype cols `go('overview')`). */
const noColour: Gap = { words: { key: 'techpack.face.gap.noColour' }, go: { tab: 'overview' } }
/** owr-buildc-f12 (W13): "The size table is empty" → Sizes & measurements (prototype sizes `go('sizes')`). */
const noSizeTable: Gap = { words: { key: 'techpack.face.gap.noSizeTable' }, go: { tab: 'sizes' } }

type CopyColourway = NonNullable<TechPackView['colourways']>[number]
/** Does a colourway name a colour — its own, or one a used colour line takes (the swatches 5 · Colours draws)? */
export const namesColour = (colourway: Pick<CopyColourway, 'colour' | 'colours'>): boolean => colourway.colour !== null || colourway.colours.some((entry) => entry.used && entry.colour !== null)

/** The words of a logo row's gap from its facts (not the server's English sentence): "Logo B (Number plate) has no place and no size". */
export function logoGap(row: { letter: string; name: string | null; place: unknown; widthMm: number | null; heightMm: number | null }): Words | null {
  const what = [!row.name?.trim() ? 'name' : null, row.place === null ? 'place' : null, row.widthMm === null || row.heightMm === null ? 'size' : null].filter((entry): entry is string => entry !== null)
  if (what.length === 0) return null
  return { key: row.name?.trim() ? 'techpack.face.gap.logoNamed' : 'techpack.face.gap.logo', params: { letter: row.letter, name: row.name?.trim() ?? '', what: what.join('+') } }
}

/** The facts of ONE reader's copy, part by part (prototype techFacts). */
export function techFacts(view: TechPackView, style: StyleFacts): TechFacts {
  const protective = isProtective(style)
  const mtm = isMadeToMeasure(style)
  const lines = bomLines(view)
  const parts = TECH_PACK_SECTIONS.map((section): PartFacts => {
    const base = { section, held: heldOf(view, section), answer: null as Words | null, count: null as number | null, miss: [] as Gap[], warn: null as Words | null }
    if (base.held) return base
    switch (section) {
      case 'COVER':
        return base
      case 'SKETCHES': {
        const front = pictureOfView(view, 'FRONT')?.callouts ?? []
        const back = pictureOfView(view, 'BACK')?.callouts ?? []
        const count = front.length + back.length
        const many = [front.length > 7 ? 'front' : null, back.length > 7 ? 'back' : null].filter(Boolean)
        const miss: Gap[] = []
        for (const [side, pins] of [['FRONT', front], ['BACK', back]] as const) {
          const bare = pins.filter((pin) => !pin.text.trim())
          if (bare.length === 1) miss.push({ words: { key: `techpack.face.gap.pinBare.${side}`, params: { n: bare[0]!.n } }, go: { window: 'pins', view: side } })
          else if (bare.length > 1) miss.push({ words: { key: `techpack.face.gap.pinsBare.${side}`, params: { count: bare.length } }, go: { window: 'pins', view: side } })
        }
        return {
          ...base,
          count: count || null,
          answer: count ? { key: 'techpack.face.pics.answer', params: { count, front: front.length, back: back.length } } : { key: 'techpack.face.pics.none' },
          warn: many.length === 2 ? { key: 'techpack.face.pics.warnBoth' } : many.length === 1 ? { key: `techpack.face.pics.warn.${many[0]}` } : null,
          miss,
        }
      }
      case 'ARTWORK': {
        const rows = view.artwork ?? []
        const miss = rows.flatMap((row) => {
          const words = logoGap(row)
          return words ? [{ words, go: { window: 'logos' } as Go }] : []
        })
        return { ...base, count: rows.length || null, answer: rows.length ? { key: 'techpack.face.logos.answer', params: { count: rows.length } } : { key: 'techpack.face.logos.none' }, miss }
      }
      case 'BOM': {
        const miss: Gap[] = []
        if (lines.length === 0) miss.push({ words: { key: 'techpack.face.gap.bomEmpty' }, go: { tab: 'bom' } })
        // owr-s4-15b (look SP-7 / TP-5, ONE rule): the gap is the release gate's leather check (factory-domain sheet/paper lacksLeather).
        if (lacksLeather(style, leathersOf(view))) miss.push({ words: { key: 'techpack.face.gap.noMaterial' }, go: { tab: 'bom' } })
        const answer: Words = lines.length === 0 ? { key: 'techpack.face.mats.empty' } : style.baseSize && !isOneSize(style.baseSize) /* owr-s4-f11 (walk W10): a one-size product has no "base size ONE" */ ? { key: 'techpack.face.mats.answer', params: { count: lines.length, base: style.baseSize } } : { key: 'techpack.face.mats.answerNoBase', params: { count: lines.length } }
        return { ...base, count: lines.length || null, answer, miss }
      }
      case 'COLOURWAYS': {
        const colourways = (view.colourways ?? []).filter((entry) => entry.status === 'ACTIVE')
        // owr-buildc-f12 (walk W13, decision A — the honest count): a colourway that names no colour is a "Missing:" line → Overview
        // (prototype go('overview')), so "Complete: n of 11" and the gap lines agree (it was a quiet "No colour is named yet.").
        const miss: Gap[] = colourways.some((entry) => !namesColour(entry)) ? [noColour] : []
        return { ...base, count: colourways.length > 1 ? colourways.length : null, answer: colourways.length === 0 ? { key: 'techpack.face.cols.none' } : colourways.length === 1 ? { key: 'techpack.face.cols.one' } : { key: 'techpack.face.cols.many', params: { count: colourways.length } }, miss }
      }
      case 'SIZE_SPEC': {
        // owr-buildc-f12 (walk W13, decision A): sizes (or made to measure) and no size table is a "Missing:" line → Sizes (it was a quiet
        // "No size table yet.").
        const noTable: Gap[] = (view.sizeSpec?.points.length ?? 0) === 0 ? [noSizeTable] : []
        if (mtm) return { ...base, count: view.sizeSpec?.points.length || null, answer: { key: 'techpack.face.sizes.mtm' }, miss: noTable }
        const sizes = style.sizes
        if (sizes.length === 0) return { ...base, answer: { key: 'techpack.face.sizes.none' }, miss: [{ words: { key: 'techpack.face.gap.noSize' }, go: { tab: 'sizes' } }] }
        const params = { count: sizes.length, from: sizes[0]!, to: sizes[sizes.length - 1]!, base: style.baseSize ?? '' }
        return { ...base, count: sizes.length, answer: { key: sizes.length === 1 ? (style.baseSize ? 'techpack.face.sizes.one' : 'techpack.face.sizes.oneNoBase') : style.baseSize ? 'techpack.face.sizes.many' : 'techpack.face.sizes.manyNoBase', params }, miss: noTable }
      }
      case 'CONSTRUCTION': {
        const steps = view.construction?.steps ?? []
        const minutes = minutesOf(view)
        const miss: Gap[] = steps.length < 2 ? [{ words: { key: 'techpack.face.gap.noSteps' }, go: { tab: 'routing' } }] : []
        return { ...base, count: steps.length || null, answer: minutes === null ? { key: 'techpack.face.route.answer', params: { count: steps.length } } : { key: 'techpack.face.route.answerMinutes', params: { count: steps.length, minutes } }, miss }
      }
      case 'PROTECTION': {
        if (!protective) return { ...base, answer: { key: 'techpack.face.prot.notPpe' } }
        const zones = ZONES_OF[style.productType] ?? []
        const placed = new Set((view.protection?.placements ?? []).map((entry) => entry.pocket))
        const have = zones.filter((zone) => placed.has(zone)).length
        const miss: Gap[] = []
        if (!style.ppeClass) miss.push(noCe)
        // prototype: a kind with zones and not one protector placed is a gap (a kind without a zone list never is).
        if (zones.length > 0 && have === 0) miss.push({ words: { key: 'techpack.face.gap.noProtector' }, go: { tab: 'sizes' } })
        const ce: Words = style.ppeClass ? { key: 'techpack.face.prot.ce', params: { class: style.ppeClass, standard: style.ppeStandard ?? '' } } : { key: 'techpack.face.prot.noCe' }
        return {
          ...base,
          count: zones.length ? have || null : placed.size || null,
          // The answer is two sentences: the CE class, then the zones (the view joins them).
          answer: ce,
          warn: null,
          miss,
          ...(zones.length ? { zones: { key: have === 1 ? 'techpack.face.prot.zonesOne' : 'techpack.face.prot.zonesMany', params: { have, count: zones.length } } } : {}),
        } as PartFacts
      }
      case 'LABELS':
        return { ...base, miss: protective && !style.ppeClass ? [noCe] : [] }
      case 'COMPLIANCE':
        return { ...base, answer: protective ? null : { key: 'techpack.face.comp.notPpe' }, miss: protective && !style.ppeClass ? [noCe] : [] }
      case 'REVISION_LOG': {
        const log = view.revisionLog ?? []
        return { ...base, count: log.length || null, answer: log.length ? null : { key: 'techpack.face.log.none' } }
      }
    }
  })
  const seen = new Set<string>()
  const gaps: Gap[] = []
  for (const part of parts) {
    for (const gap of part.miss) {
      const key = `${gap.words.key}|${JSON.stringify(gap.words.params ?? {})}|${JSON.stringify(gap.go)}`
      if (seen.has(key)) continue
      seen.add(key)
      gaps.push(gap)
    }
  }
  return { parts, gaps, done: parts.filter((part) => part.miss.length === 0).length, total: parts.length }
}

// ---- owr-buildc-f12 (walk W12): 10 · Compliance, the CE certificate (prototype techpack.js:124) -------------------------------------

/** The CE certificate row's state: P's "Waits for the class" and "In order", "No certificate yet", or the best certificate's own state. */
export type CeCertificate = 'WAITS' | 'IN_ORDER' | 'NONE' | 'SUSPENDED' | 'EXPIRED' | 'WITHDRAWN' | 'DRAFT'
/** Without a VALID one, the best certificate's state first (the lead's order). */
const CE_NEXT_BEST = ['SUSPENDED', 'EXPIRED', 'WITHDRAWN', 'DRAFT'] as const

/**
 * The CE certificate in the copy's own facts: no class → "Waits for the class"; a VALID certificate of the style → "In order"; else the
 * best one's state. "No certificate yet" only when the copy truly read the style's certificates: the server reads them with the coverage
 * grid, which needs a colourway and a size (factory-api product/compliance/read.ts styleCompliance), so a made-to-measure product (no
 * size) or one without a colourway carries an empty list that says nothing. null: not known (or Panels and protection is not in the
 * copy) — the row is left out, never a guess. P's "Check it again: a part of the certificate changed" is never said (no such fact).
 */
export function ceCertificateOf(copy: Pick<TechPackView, 'protection' | 'colourways' | 'style'>, style: Pick<StyleView, 'ppeClass'>): CeCertificate | null {
  if (!style.ppeClass) return 'WAITS'
  if (!copy.protection) return null
  const states = copy.protection.certificates.map((entry) => entry.status)
  if (states.includes('VALID')) return 'IN_ORDER'
  const best = CE_NEXT_BEST.find((state) => states.includes(state))
  if (best) return best
  if (states.length > 0) return null
  return (copy.colourways?.length ?? 0) > 0 && copy.style.sizes.length > 0 ? 'NONE' : null
}

/** The minutes for one piece (the Factory's copy with the routing right; null: not in this copy — a workshop, a customer, no right). */
export function minutesOf(view: Pick<TechPackView, 'construction'>): string | null {
  const steps = view.construction?.steps ?? []
  if (steps.length === 0 || steps.some((step) => step.standardMinutes === undefined)) return null
  const hundredths = steps.reduce((sum, step) => sum + Math.round(Number(step.standardMinutes ?? 0) * 100), 0)
  return String(hundredths / 100)
}

/** "Made for" on the cover, by reader (prototype cover): Factory the customer's name · Workshop "Customer {code}" · Customer "Your design". */
export function madeForWords(view: Pick<TechPackView, 'audience' | 'style'>): Words {
  const brand = view.style.brand
  if (!brand) return { key: view.audience === 'BRAND' ? 'techpack.face.cover.factoryRange' : 'techpack.face.cover.ourRange' }
  if (view.audience === 'BRAND') return { key: 'techpack.face.cover.yourDesign' }
  if (view.audience === 'SUBCONTRACTOR' || !brand.name) return { key: 'techpack.face.cover.customerCode', params: { code: brand.code } }
  return { key: 'techpack.face.cover.customerName', params: { name: brand.name } }
}

/** "Who brings it" of a material line (the Factory's copy only): its supplier, else who sends or buys it. */
export function whoBringsWords(line: Pick<Line, 'customerSupplied' | 'supplierParty'>): Words {
  if (line.customerSupplied) return { key: 'techpack.face.mats.customerSends' }
  if (line.supplierParty) return { key: 'techpack.face.mats.supplier', params: { name: line.supplierParty.name } }
  return { key: 'techpack.face.mats.factoryBuys' }
}

/** A tolerance of a size point in words: "± 10" (minus and plus the same), "− 5 / + 10" (not). */
export function toleranceText(value: { minus: string; plus: string } | null | undefined): string {
  if (!value) return '—'
  return value.minus === value.plus ? `± ${value.plus}` : `− ${value.minus} / + ${value.plus}`
}

// ---- the PDFs ("PDFs made", "n changes since PDF v", the next version) ----------------------------------------------------------

/** The PDFs newest first (the read is newest first already; a stable copy). */
export const pdfsNewestFirst = (pdfs: readonly StylePdf[]): StylePdf[] => [...pdfs].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.version - a.version)

/** The newest PDF of a reader (the cover's "Last PDF", the yellow line). */
export const lastPdfOf = (pdfs: readonly StylePdf[], audience: TechPackAudience): StylePdf | null => pdfsNewestFirst(pdfs).find((pdf) => pdf.audience === audience) ?? null

/**
 * The label the next PDF of the revision will take (round 38 techNextV: "1.0" the first, "1.1" after it, a new revision "N.0"; the
 * server counts every PDF of the revision across readers). Same contents make no new version (S4 lead Q7): the label then repeats.
 */
export const nextLabelOf = (pdfs: readonly Pick<StylePdf, 'revisionId'>[], revision: { id: string; revision: number }): string => `${revision.revision}.${pdfs.filter((pdf) => pdf.revisionId === revision.id).length}`

/** The file a PDF saves as (prototype techPdfName): "<Name>-tech-pack-<label>-<reader>-<lang>.pdf". */
export function pdfFileName(name: string, pdf: { label: string; audience: TechPackAudience | null; language: string }): string {
  const safe = name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product'
  const reader = pdf.audience === 'SUBCONTRACTOR' ? 'workshop' : pdf.audience === 'BRAND' ? 'customer' : 'factory'
  return `${safe}-tech-pack-${pdf.label}-${reader}-${pdf.language}.pdf`
}
