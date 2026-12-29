import { said, inWords, type Issue } from '../../core/errors'
import { DOCUMENT_LANGUAGES, type DocumentLanguage } from '../../documents/model'
import { partyMaySee } from '../style-texts/private-label'

/**
 * The tech pack of a style revision (B-W2b-230; PRD-130 live tech pack, PRD-131 tech pack PDF, PRD-133 audience-specific,
 * PRD-134 construction details, PRD-136 labels and packaging page, PRD-138 QR to the current version, PRD-147 protection
 * and performance spec; design products.styles `style.techpack`). Pure.
 *
 * The tech pack is a VIEW of the live revision, section by section; it stores nothing of its own but the logo rows
 * (StyleArtwork) and the pins (the FRONT and BACK pictures' callouts). owr-s4-7s (round 38, design order-workflow-2026-11-25
 * techpack.js TECH_PARTS): ELEVEN parts in the design's order — Cover, Pictures with pins, Logos and artwork, Materials,
 * Colours, Sizes, How it is made, Panels and protection, Labels and packing, Compliance, What changed. The three readers keep
 * their codes; the words are the design's: Factory = INTERNAL, Workshop = SUBCONTRACTOR, Customer = BRAND. NO reader gets a
 * price or a cost (TECH_CUT: "No reader gets a price or a cost."). Its PDF is a generated document (factory-db GeneratedDocument kind TECH_PACK, of the
 * StyleRevision) per audience; the audience decides what it shows, and the SERVER leaves the rest out (design
 * `style.tp.audience` "Money and names are removed on the server, not hidden on screen"):
 *
 *   INTERNAL        everything but money (owr-s4-7s: no cost on the tab either; the design forbids it)
 *   SUBCONTRACTOR   no money, no minutes (they make the labour cost and the piece pay), no supplier or workshop names, no
 *                   alternates, no material approval states, no customer names, no office note (owr-s4-7s: "a workshop gets no
 *                   office note"); the brand as its code only; the kit mark (what comes with the kit)
 *   BRAND           as the subcontractor, and no kit mark, no factory code (the style's code), and of the route only the names
 *                   of the steps with their department; a private-label style's brand copy only for that brand (B-W2b-227)
 *
 * Owner W2b-4 (plan §3 "Owner answers built in"): no partner sees a cost, a margin or a pay figure; the partner copy of the
 * tech pack has none (the tests scan every key of a partner copy).
 */

export const TECH_PACK_AUDIENCES = ['INTERNAL', 'SUBCONTRACTOR', 'BRAND'] as const
export type TechPackAudience = (typeof TECH_PACK_AUDIENCES)[number]

/** The design's eleven parts, in the order of the pages (round 38 TECH_PARTS; owr-s4-7s: ARTWORK new, PROTECTION before LABELS). */
export const TECH_PACK_SECTIONS = ['COVER', 'SKETCHES', 'ARTWORK', 'BOM', 'COLOURWAYS', 'SIZE_SPEC', 'CONSTRUCTION', 'PROTECTION', 'LABELS', 'COMPLIANCE', 'REVISION_LOG'] as const
export type TechPackSection = (typeof TECH_PACK_SECTIONS)[number]

/**
 * The parts a PDF for each reader takes when the person ticks nothing (round 38 TECH_DEF): the factory every part; a workshop
 * no Compliance and no What changed; the customer no How it is made and no What changed. A part a reader does not get by default
 * can still be ticked.
 */
export const READER_SECTIONS: Readonly<Record<TechPackAudience, readonly TechPackSection[]>> = Object.freeze({
  INTERNAL: TECH_PACK_SECTIONS,
  SUBCONTRACTOR: TECH_PACK_SECTIONS.filter((section) => section !== 'COMPLIANCE' && section !== 'REVISION_LOG'),
  BRAND: TECH_PACK_SECTIONS.filter((section) => section !== 'CONSTRUCTION' && section !== 'REVISION_LOG'),
})

/** The default parts of a reader's PDF, in the design's order. */
export const defaultSections = (audience: TechPackAudience): TechPackSection[] => [...READER_SECTIONS[audience]]

/** The reader in the design's words (the codes stay). */
export const READER_WORDS: Readonly<Record<TechPackAudience, string>> = Object.freeze({ INTERNAL: 'Factory', SUBCONTRACTOR: 'Workshop', BRAND: 'Customer' })

/** The languages the PDF prints (the documents platform's: Italian and English; more languages are PRD-132, Later). */
export const TECH_PACK_LANGUAGES = DOCUMENT_LANGUAGES
export type TechPackLanguage = DocumentLanguage

/** What an audience never gets (the server leaves it out of the view and the PDF). */
export const LEFT_OUT_KINDS = ['MONEY', 'MINUTES', 'SUPPLIERS', 'ALTERNATES', 'APPROVALS', 'CUSTOMERS', 'INTERNAL_NOTES', 'PEOPLE'] as const
export type LeftOutKind = (typeof LEFT_OUT_KINDS)[number]

const PARTNER_LEAVES_OUT: readonly LeftOutKind[] = ['MONEY', 'MINUTES', 'SUPPLIERS', 'ALTERNATES', 'APPROVALS', 'CUSTOMERS', 'INTERNAL_NOTES', 'PEOPLE']

/** owr-s4-7s: no reader gets a price or a cost (the factory neither); a workshop and the customer no office note. */
export const LEFT_OUT: Readonly<Record<TechPackAudience, readonly LeftOutKind[]>> = Object.freeze({
  INTERNAL: ['MONEY'],
  SUBCONTRACTOR: PARTNER_LEAVES_OUT,
  BRAND: PARTNER_LEAVES_OUT,
})

/** In the API's words (screens say their own per kind). */
export const LEFT_OUT_WORDS: Readonly<Record<LeftOutKind, string>> = Object.freeze({
  MONEY: 'costs, margins and pay',
  MINUTES: 'standard minutes',
  SUPPLIERS: 'supplier and workshop names',
  ALTERNATES: 'alternate materials',
  APPROVALS: 'material approval states',
  CUSTOMERS: 'which customer sends a material',
  INTERNAL_NOTES: 'internal notes',
  PEOPLE: "people's names",
})

export const isPartnerAudience = (audience: TechPackAudience): boolean => audience !== 'INTERNAL'
export const leavesOut = (audience: TechPackAudience, kind: LeftOutKind): boolean => LEFT_OUT[audience].includes(kind)
/** The kit mark ("comes with the kit") is for the workshop and the office. */
export const showsKit = (audience: TechPackAudience): boolean => audience !== 'BRAND'
/** The factory's own code of the style: never on the customer's copy (round 38 TECH_PARTS cover: "no factory code"). */
export const showsStyleCode = (audience: TechPackAudience): boolean => audience !== 'BRAND'
/** The customer's copy keeps of the route only the names of the steps and their department. */
export const stepNamesOnly = (audience: TechPackAudience): boolean => audience === 'BRAND'
/** A workshop reads the brand as its code ("the customer as its code"). */
export const brandAsCode = (audience: TechPackAudience): boolean => audience === 'SUBCONTRACTOR'

/**
 * The PDF's layout name per audience (GeneratedDocument.layout: "the document template's name"): the versions of one
 * revision count across audiences (the table's unique key), so the layout says which audience a version was for and a
 * scan compares a page with the newest version of the SAME audience and language.
 */
export const TECH_PACK_LAYOUTS: Readonly<Record<TechPackAudience, string>> = Object.freeze({
  INTERNAL: 'TECH_PACK_INTERNAL/1',
  SUBCONTRACTOR: 'TECH_PACK_SUBCONTRACTOR/1',
  BRAND: 'TECH_PACK_BRAND/1',
})

export const layoutOf = (audience: TechPackAudience): string => TECH_PACK_LAYOUTS[audience]

/** The audience a stored version's layout names (null: not a tech pack layout of this step). */
export function audienceOfLayout(layout: string | null): TechPackAudience | null {
  for (const audience of TECH_PACK_AUDIENCES) if (TECH_PACK_LAYOUTS[audience] === layout) return audience
  return null
}

/** The sections asked, in the design's order, each once; none asked: every section. */
export function orderedSections(asked: readonly TechPackSection[] | undefined): TechPackSection[] {
  if (asked === undefined || asked.length === 0) return [...TECH_PACK_SECTIONS]
  const set = new Set(asked)
  return TECH_PACK_SECTIONS.filter((section) => set.has(section))
}

/** What the sections asked of a PDF lack (the caller's permissions say which they may see), in words at their place. */
export function sectionProblems(asked: readonly TechPackSection[], allowed: ReadonlySet<TechPackSection>, why: Readonly<Partial<Record<TechPackSection, string>>>, at = 'body/sections'): Issue[] {
  const issues: Issue[] = []
  asked.forEach((section, index) => {
    if (asked.indexOf(section) !== index) issues.push({ path: `${at}/${index}`, ...inWords(`${SECTION_WORDS[section]} is asked twice.`, 'La stessa parte è scelta due volte.') })
    else if (!allowed.has(section)) issues.push({ path: `${at}/${index}`, message: why[section] ?? said(`You cannot see the ${SECTION_WORDS[section].toLowerCase()} section.`, 'Non puoi vedere questa parte.') })
  })
  return issues
}

/** A part in the design's words (round 38 TECH_PARTS: the ONE name of each part; the PDF says them in Italian too, paper.ts). */
export const SECTION_WORDS: Readonly<Record<TechPackSection, string>> = Object.freeze({
  COVER: 'Cover',
  SKETCHES: 'Pictures with pins',
  ARTWORK: 'Logos and artwork',
  BOM: 'Materials',
  COLOURWAYS: 'Colours',
  SIZE_SPEC: 'Sizes',
  CONSTRUCTION: 'How it is made',
  PROTECTION: 'Panels and protection',
  LABELS: 'Labels and packing',
  COMPLIANCE: 'Compliance',
  REVISION_LOG: 'What changed',
})

/** The party a copy is for, as the rules read it. */
export interface CopyParty {
  readonly id: string
  readonly code: string
  readonly roles: readonly string[]
  readonly status: string
}

/** The roles a party of each partner audience has (a brand copy goes to a customer or a brand; a workshop copy to a workshop). */
export const PARTY_ROLES_OF: Readonly<Record<Exclude<TechPackAudience, 'INTERNAL'>, readonly string[]>> = Object.freeze({
  SUBCONTRACTOR: ['SUBCONTRACTOR', 'SUPPLIER'],
  BRAND: ['CUSTOMER', 'BRAND'],
})

/**
 * Who a copy may be for (null: fine), in words at body/partyId (or body/audience):
 * - an internal copy names nobody;
 * - a partner copy may name its party (printed on the cover), of the audience's roles, not blocked or archived;
 * - a private-label style's brand copy is for that brand only, and must name it (B-W2b-227: only that brand may see its pack).
 */
export function copyPartyProblem(audience: TechPackAudience, style: { readonly code: string; readonly brandPartyId: string | null }, party: CopyParty | null, named: boolean): Issue | null {
  if (audience === 'INTERNAL') return named ? { path: 'body/partyId', ...inWords('An internal copy is for nobody outside: leave the party out.', 'Una copia interna non è per qualcuno di fuori: togli il destinatario.') } : null
  if (named && party === null) return { path: 'body/partyId', ...inWords('No such party.', 'Questo cliente o fornitore non c’è.') }
  if (party !== null) {
    const roles = PARTY_ROLES_OF[audience]
    if (!party.roles.some((role) => roles.includes(role))) {
      return { path: 'body/partyId', ...inWords(audience === 'BRAND' ? `${party.code} is not a customer or a brand: a brand copy goes to a customer or a brand.` : `${party.code} is not a workshop or a supplier: a subcontractor copy goes to a workshop.`, audience === 'BRAND' ? `${party.code} non è un cliente né un marchio: la copia per il marchio va a uno di loro.` : `${party.code} non è un laboratorio né un fornitore: la copia per il terzista va a un laboratorio.`) }
    }
    if (party.status === 'BLOCKED' || party.status === 'ARCHIVED') return { path: 'body/partyId', ...inWords(`${party.code} is ${party.status === 'BLOCKED' ? 'blocked' : 'archived'}: no copy goes to it.`, `${party.code} è ${party.status === 'BLOCKED' ? 'bloccato' : 'archiviato'}: non riceve copie.`) }
  }
  if (audience === 'BRAND' && style.brandPartyId !== null) {
    if (party === null) return { path: 'body/partyId', ...inWords(`Style ${style.code} is a brand's private-label style: say the brand the copy is for (only that brand may see its tech pack).`, `Il modello ${style.code} è a marchio privato: di’ per quale marchio è la copia (solo quel marchio vede la sua scheda tecnica).`) }
    if (!partyMaySee(style, party.id)) return { path: 'body/partyId', ...inWords(`Style ${style.code} is another brand's private-label style: only that brand may see its tech pack.`, `Il modello ${style.code} è di un altro marchio: solo quel marchio vede la sua scheda tecnica.`) }
  }
  return null
}

/** The words of a key a partner copy never carries: money (the grains), minutes, suppliers and workshops, people. */
const PARTNER_FORBIDDEN_WORDS = new Set(['cost', 'costs', 'margin', 'margins', 'price', 'prices', 'amount', 'amounts', 'total', 'totals', 'wage', 'wages', 'pay', 'rate', 'rates', 'earning', 'earnings', 'minute', 'minutes', 'smv', 'supplier', 'suppliers', 'workshop', 'workshops', 'alternate', 'alternates', 'approval'])
const PARTNER_FORBIDDEN_KEYS = new Set(['releasedBy', 'createdBy', 'approvedBy', 'testedBy', 'customerSuppliedBy'])

/**
 * Whether a key may never be in a partner copy, whatever its place (the tests scan every key of a partner view and of its
 * paper): a camelCase word of it names money, minutes, a supplier or workshop, an alternate or an approval, or it names a
 * person.
 */
export function partnerForbiddenKey(key: string): boolean {
  if (PARTNER_FORBIDDEN_KEYS.has(key)) return true
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => PARTNER_FORBIDDEN_WORDS.has(word))
}

/** Every key of a value, deep (the tests' scan). */
export function keysOf(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const entry of value) keysOf(entry, out)
  else if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      out.add(key)
      keysOf(entry, out)
    }
  }
  return out
}
