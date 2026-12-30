import { PROTECTION_GOES } from '@nexus/factory-domain/product/styles/protection'
import { PARTS_TICKED, type NewProductPart } from '@nexus/factory-domain/product/new-product/rules'
import { codeFromName, colourCodeFromName, isStyleCode } from '@nexus/factory-domain/product/styles/code'
import { ApiError, issuePath } from '../../../../lib/api/errors'
import type { Translate } from '../../../../lib/i18n/messages'
import type { TypeChip } from '../list/list-model'
import type { Ask, Design, FillBody, LikeBody, LikeProduct, Made, Offer } from './api'
import { sized } from '../../../../lib/size'

/** "A new product": what the window holds, what may be pressed, and what it sends. Pure. */

export const NEW_NS = 'products-new'

/** LIKE a product we make · from a customer's DESIGN · EMPTY: a name and a kind. */
export const WAYS = ['LIKE', 'DESIGN', 'EMPTY'] as const
export type Way = (typeof WAYS)[number]

export interface NewForm {
  readonly way: Way
  /** The product it is like (LIKE and DESIGN). */
  readonly fromId: string | null
  readonly designId: string | null
  readonly name: string
  /** For one customer only; null: every customer. */
  readonly brandPartyId: string | null
  /** The customer the window was opened for (from their order or quote): a product picked to be like does not change for whom it is. */
  readonly them?: { readonly id: string; readonly name: string }
  /** The factory's own kind; null: the kind of the product it is like (LIKE), or none named yet (EMPTY). */
  readonly kindId: string | null
  /** EMPTY: "does it protect the rider?"; null: not answered. No answer is chosen for the person. */
  readonly protects: boolean | null
  /** EMPTY: the size list it is made in (all its sizes), or TO_MEASURE; null: the first list, as the field shows it. */
  readonly sizing: string | null
  /** EMPTY: its colours, by name, with a comma between; empty: later. */
  readonly colours: string
  /** The parts that are ticked. The sizes always come along. */
  readonly parts: ReadonlySet<NewProductPart>
  /** "The certificate covers it too": only who may say so, and off until they do. */
  readonly certificate: boolean
  /** Ask who may say it. On from the start: it is a question, nothing is claimed. */
  readonly askCertificate: boolean
}

/** What the window starts with: a way, a design, and from an order or a quote what was typed there and its customer. */
export interface NewStart {
  readonly way?: Way | undefined
  readonly designId?: string | null | undefined
  readonly name?: string | undefined
  readonly customer?: { readonly id: string; readonly name: string } | null | undefined
}
export const newForm = (start: NewStart = {}): NewForm => ({
  way: start.way ?? (start.designId ? 'DESIGN' : 'LIKE'),
  fromId: null,
  designId: start.designId ?? null,
  name: (start.name ?? '').slice(0, 200),
  brandPartyId: start.customer?.id ?? null,
  ...(start.customer ? { them: start.customer } : {}),
  kindId: null,
  protects: null,
  sizing: null,
  colours: '',
  parts: new Set(PARTS_TICKED),
  certificate: false,
  askCertificate: true,
})

/** A product is picked: for whom and which kind follow it, until the person says otherwise. */
export const withProduct = (form: NewForm, product: LikeProduct): NewForm => ({ ...form, fromId: product.id, brandPartyId: form.way === 'LIKE' && !form.them ? (product.customer?.id ?? null) : form.brandPartyId, kindId: form.way === 'LIKE' ? product.kindId : form.kindId, certificate: false })
export const withPart = (form: NewForm, part: NewProductPart, on: boolean): NewForm => {
  const parts = new Set(form.parts)
  if (on) parts.add(part)
  else parts.delete(part)
  return { ...form, parts }
}
export const withWay = (form: NewForm, way: Way, offer: Offer | null): NewForm => ({ ...form, way, certificate: false, fromId: way === form.way ? form.fromId : null, designId: way === 'DESIGN' ? (form.designId ?? offer?.designs[0]?.id ?? null) : form.designId, ...(way === 'EMPTY' ? { brandPartyId: null, kindId: null } : {}) })

export const productOf = (offer: Offer | null, form: NewForm): LikeProduct | null => offer?.products.find((product) => product.id === form.fromId) ?? null
/** Opened from an order or a quote: only that customer's designs (another customer's would land on the row and be refused there). */
export const offeredTo = (offer: Offer, customerId: string | null): Offer => (customerId === null ? offer : { ...offer, designs: offer.designs.filter((design) => design.customer?.id === customerId) })
export const designOf = (offer: Offer | null, form: NewForm): Design | null => offer?.designs.find((design) => design.id === form.designId) ?? null

/** Why "Make it" waits (a key of the catalogue), or null. */
export function heldOf(form: NewForm, offer: Offer | null, empty: { readonly kinds: number; readonly scales: number | null }): string | null {
  if (form.way === 'DESIGN') return designOf(offer, form) === null ? 'held.design' : productOf(offer, form) === null ? 'held.like' : null
  if (form.way === 'LIKE' && productOf(offer, form) === null) return 'held.product'
  if (form.name.trim() === '') return 'held.name'
  if (form.way === 'LIKE') return null
  if (!isStyleCode(codeFromName(form.name))) return 'held.letters'
  if (empty.kinds > 0 && form.kindId === null) return 'held.kind'
  if (form.protects === null) return 'held.protects'
  return empty.scales === 0 ? 'held.scale' : null
}

/** What the answer stores. Yes: the category the factory's own kind says (its standard and class come with it), else category II, which is certified. */
export const protectionOf = (protects: boolean, kind: Pick<TypeChip, 'says'> | undefined): { readonly ppeCategory: NonNullable<TypeChip['says']>; readonly ppeStandard?: null; readonly ppeClass?: null } =>
  protects && kind?.says && kind.says !== 'NOT_PPE' ? { ppeCategory: kind.says } : { ppeCategory: protects ? 'CATEGORY_II' : 'NOT_PPE', ppeStandard: null, ppeClass: null }

/** What the empty product is made with: the person's answer, or (`later`) that they leave the question open: said aloud, or the kind's own word would answer. */
export const answerOf = (protects: boolean, kind: Pick<TypeChip, 'says'> | undefined, later: boolean): ReturnType<typeof protectionOf> | { readonly protectionSaid: false } => (later ? { protectionSaid: false } : protectionOf(protects, kind))

/** A "no" of riding clothing that did not go through: STOP, this person keeps no declarations; ASK, the reason was not given; null: another refusal. */
export function declarationStopOf(error: unknown): 'STOP' | 'ASK' | null {
  if (!(error instanceof ApiError)) return null
  const paths = error.issues.map((issue) => issuePath(issue))
  return paths.includes(`check/${PROTECTION_GOES}`) ? 'STOP' : paths.includes(`override/${PROTECTION_GOES}`) ? 'ASK' : null
}

/** For the customer whose order or quote asks for it: also a plain one (a shop, a club, a rider), whom nobody picks as a brand. */
export const ownCustomerOf = (form: NewForm): { readonly ownCustomer?: true } => (form.them && form.brandPartyId === form.them.id ? { ownCustomer: true } : {})

/** The choice "made to measure" beside the size lists. */
export const TO_MEASURE = 'TO_MEASURE'
export interface SizeList {
  readonly id: string
  readonly name: string
  readonly codes: readonly string[]
}

/** The colours as typed, each once, with a code of its own. */
export function coloursOf(typed: string): { code: string; name: string }[] {
  const out: { code: string; name: string }[] = []
  for (const name of typed.split(/[,;\n]/).map((one) => one.trim()).filter(Boolean)) {
    if (out.some((one) => one.name.toLowerCase() === name.toLowerCase())) continue
    const code = colourCodeFromName(name, out.map((one) => one.code))
    if (code) out.push({ code, name: name.slice(0, 120) })
  }
  return out
}

/** EMPTY: what the fields show is what is stored: every size of the list with its middle one as the base, or made to measure with none. */
export function sizingOf(form: NewForm, lists: readonly SizeList[]): { sizeScaleId: string; sizes: string[]; baseSize: string | null; mtmAllowed: boolean } | null {
  const list = lists.find((one) => one.id === form.sizing) ?? lists[0]
  if (!list) return null
  if (form.sizing === TO_MEASURE) return { sizeScaleId: list.id, sizes: [], baseSize: null, mtmAllowed: true }
  return { sizeScaleId: list.id, sizes: [...list.codes], baseSize: list.codes[Math.floor((list.codes.length - 1) / 2)] ?? null, mtmAllowed: false }
}

/** A row of "Comes along": its words, whether it can be ticked, and whether the source has any of it. */
export interface PartRow {
  readonly key: 'SIZES' | Exclude<NewProductPart, 'MEASUREMENTS'>
  readonly has: boolean
  /** null: it always comes along (the sizes) or there is none of it. */
  readonly ticked: boolean | null
  readonly words: string
}

export function partRows(product: LikeProduct, form: NewForm, t: Translate): PartRow[] {
  const range = product.sizes.length === 0 ? null : product.sizes.length === 1 ? sized(product.sizes[0]!) : t('part.range', { from: sized(product.sizes[0]!), to: sized(product.sizes.at(-1)!) })
  const sizes = [range, product.madeToMeasure ? t('part.toMeasure') : null].filter(Boolean).join(' · ')
  const row = (key: PartRow['key'], has: boolean, words: string): PartRow => ({ key, has, ticked: has ? form.parts.has(key as NewProductPart) : null, words: has ? words : t('part.none') })
  const pictures = form.parts.has('PICTURES')
  return [
    { key: 'SIZES', has: sizes !== '', ticked: null, words: sizes || t('part.none') },
    row('ROUTING', product.parts.steps > 0, t('part.steps', { count: product.parts.steps })),
    row('BOM', product.parts.materials > 0, t('part.materials', { count: product.parts.materials })),
    row('COLOURS', product.colours.length > 0, t('part.colours', { count: product.colours.length })),
    row('LABELS', product.parts.label !== null, product.parts.label ?? ''),
    row('PICTURES', product.parts.pictures > 0, pictures ? t('part.pictures', { count: product.parts.pictures }) : t('part.picturesLater')),
  ]
}

/** The certificate's line: the person may say it covers this one too, may ask who can, or there is none to cover it. null: no law asks one. */
export function certificateOf(product: LikeProduct | null, offer: Offer | null): 'SAY' | 'ASK' | 'NONE' | null {
  if (!product || !product.needsCertificate) return null
  return product.certificates.length === 0 ? 'NONE' : offer?.may.certificate ? 'SAY' : 'ASK'
}

/** The customer whose own product would now be shown to everybody or to another customer; null: nothing changes. */
export const shownWider = (product: LikeProduct | null, form: NewForm): string | null => (form.way === 'LIKE' && product?.customer && product.customer.id !== form.brandPartyId ? product.customer.name : null)

/** The line beside the act: what happens on the press, and whether there is a way back. */
export function footOf(form: NewForm, offer: Offer | null, t: Translate): string {
  if (form.way === 'EMPTY') return t(coloursOf(form.colours).length === 0 ? 'foot.emptyNoColour' : 'foot.empty')
  if (form.way === 'DESIGN') {
    const customer = designOf(offer, form)?.customer?.name
    return [customer ? t('foot.onlyThey', { name: customer }) : null, t(offer?.may.release === false ? 'foot.askFill' : 'foot.fill')].filter(Boolean).join(' ')
  }
  const product = productOf(offer, form)
  if (product && (product.colours.length === 0 || !form.parts.has('COLOURS'))) return t('foot.noColour')
  if (product?.needsCertificate && !form.parts.has('BOM')) return t('foot.noLeather')
  return t(offer?.may.release === false ? 'foot.ask' : 'foot.like')
}

/** The cards that go with the press, in the person's language. */
export function asksOf(form: NewForm, offer: Offer | null, name: string, t: Translate): Ask[] {
  const product = productOf(offer, form)
  return [
    ...(offer && !offer.may.release ? [{ what: 'RELEASE' as const, title: t('ask.release', { name }) }] : []),
    ...(certificateOf(product, offer) === 'ASK' && form.askCertificate ? [{ what: 'CERTIFICATE' as const, title: t('ask.certificate', { name, like: product!.name }) }] : []),
  ].map((ask) => ({ ...ask, title: ask.title.slice(0, 200) }))
}

const partsOf = (form: NewForm, product: LikeProduct): NewProductPart[] => [...form.parts].filter((part) => (part === 'MEASUREMENTS' ? product.madeToMeasure : true))
export function likeBodyOf(form: NewForm, offer: Offer | null, t: Translate): LikeBody | null {
  const product = productOf(offer, form)
  if (!product) return null
  const name = form.name.trim()
  const asks = asksOf(form, offer, name, t)
  return { fromStyleId: product.id, name, brandPartyId: form.brandPartyId, ...ownCustomerOf(form), ...(form.kindId && form.kindId !== product.kindId ? { kindId: form.kindId } : {}), parts: partsOf(form, product), ...(form.certificate ? { certificate: true } : {}), ...(asks.length > 0 ? { asks } : {}) }
}
/** A customer's design keeps its own sizes, colours and pictures: only how it is made comes along. */
export function fillBodyOf(form: NewForm, offer: Offer | null, t: Translate): FillBody | null {
  const [product, design] = [productOf(offer, form), designOf(offer, form)]
  if (!product || !design) return null
  const asks = asksOf(form, offer, design.name, t)
  return { fromStyleId: product.id, parts: ['ROUTING', 'BOM', 'LABELS', ...(product.madeToMeasure ? (['MEASUREMENTS'] as const) : [])], ...(form.certificate ? { certificate: true } : {}), ...(asks.length > 0 ? { asks } : {}) }
}

/** What is said when it is made: what it can do now, who was asked, and what a person still has to do. */
export function madeWords(made: Made, way: Exclude<Way, 'EMPTY'>, t: Translate): string {
  const name = made.product.name
  const asked = (what: Ask['what']) => made.asked.find((one) => one.what === what)
  const release = asked('RELEASE')
  const certificate = asked('CERTIFICATE')
  return [
    t(way === 'LIKE' ? 'said.made' : 'said.filled', { name }),
    made.released ? t('said.ready') : release ? (release.name ? t('said.askedRelease', { name: release.name }) : t('said.askedNobody')) : t('said.draft'),
    certificate?.name ? t('said.askedCertificate', { name: certificate.name }) : null,
    made.certificateWaits ? t(`said.certificateWaits.${made.certificateWaits}`) : null,
    made.askFailed ? t('said.askFailed') : null,
    made.notes.length > 0 ? t('said.leftOut') : null,
  ]
    .filter(Boolean)
    .join(' ')
}
