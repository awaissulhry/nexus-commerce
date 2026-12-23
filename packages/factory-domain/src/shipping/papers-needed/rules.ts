import type { CustomsPapersBy } from '../customs/makers'
import type { DestinationClass } from '../customs/rules'

/**
 * Which papers a shipment needs, whether each is there, who makes it, and what it can not leave without — one answer, the same before the
 * packing, on the shipment and in the window "Pack…". Pure.
 *
 *   NOTE             the delivery note: made by the press that ends the packing
 *   DECLARATION      the declaration of conformity of a product (PPE): without it the box does not leave (the law of the EU; outside it a
 *                    person says why it goes without). Quality makes it
 *   LEAFLET          the paper for the user of a product (PPE): the same
 *   CUSTOMS_INVOICE  the commercial invoice, over a customs border
 *   POSTAL_FORM      CN 22 / CN 23, over a customs border
 *   EXPORT_ENTRY     the export declaration, over a customs border
 *
 * The papers of the law stop the leaving (`stops`); a customs paper never stops it here: the border does, so it is said before.
 */

export const NEEDED_PAPERS = ['NOTE', 'DECLARATION', 'LEAFLET', 'CUSTOMS_INVOICE', 'POSTAL_FORM', 'EXPORT_ENTRY'] as const
export type NeededPaper = (typeof NEEDED_PAPERS)[number]

/** THERE: made. MISSING: still to make. AFTER: made by itself, or once it is packed. AGENT: our agent makes it, from what we give them. */
export const PAPER_STATES = ['THERE', 'MISSING', 'AFTER', 'AGENT'] as const
export type PaperState = (typeof PAPER_STATES)[number]

/** Who makes it: the person at the packing table, Quality, who makes our customs papers, or our agent. */
export const PAPER_MAKERS = ['PACKING', 'QUALITY', 'CUSTOMS', 'AGENT'] as const
export type PaperMaker = (typeof PAPER_MAKERS)[number]

export interface PaperNeed {
  readonly paper: NeededPaper
  readonly state: PaperState
  readonly by: PaperMaker
  /** It can not leave without it. */
  readonly stops: boolean
  /** The EU's law asks it and it is missing, but the goods go outside the EU: they may leave without it, with a reason. */
  readonly passable: boolean
  /** The reader may make it now. */
  readonly mine: boolean
  /** The product it is of (a paper of the law). */
  readonly product: { readonly styleId: string; readonly code: string; readonly name: string; readonly revision: number | null } | null
  /** Its number, or the form ("CN 22"); null: none. */
  readonly number: string | null
}

export interface NeedFacts {
  readonly status: string
  /** It left the factory and lies in a warehouse of ours: it has one more door to leave by, and the law is asked there again. */
  readonly goesOn?: boolean
  /** The EU's law on protective clothing holds where the goods go (customs/rules euLawHolds). */
  readonly lawStops: boolean
  readonly note: { readonly required: boolean; readonly number: string | null }
  /** The products on it that need the papers of the law, and what is on file for exactly their revision. */
  readonly products: readonly { readonly styleId: string; readonly code: string; readonly name: string; readonly revision: number | null; readonly declaration: boolean; readonly leaflet: boolean }[]
  readonly customs: {
    readonly destination: DestinationClass | null
    readonly by: CustomsPapersBy
    /** The site's country is in the EU: its export declaration is kept here. */
    readonly fromEu: boolean
    readonly invoice: boolean
    readonly postalForm: 'CN22' | 'CN23' | null
    readonly entry: { readonly mrn: string | null } | null
  }
  /** `customs`: makes our customs papers and sees what goods cost (they say it); `entry`: opens the export declaration (it says none). */
  readonly may: { readonly note: boolean; readonly law: boolean; readonly customs: boolean; readonly entry: boolean }
}

const GONE: readonly string[] = ['SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED']

export function papersNeeded(facts: NeedFacts): PaperNeed[] {
  const out: PaperNeed[] = []
  const add = (paper: NeededPaper, state: PaperState, by: PaperMaker, more: Partial<PaperNeed> = {}) => out.push({ paper, state, by, stops: false, passable: false, mine: false, product: null, number: null, ...more })

  // The law first: it stops the leaving.
  for (const product of facts.products) {
    const of = { styleId: product.styleId, code: product.code, name: product.name, revision: product.revision }
    for (const [paper, there] of [['DECLARATION', product.declaration], ['LEAFLET', product.leaflet]] as const) {
      add(paper, there ? 'THERE' : 'MISSING', 'QUALITY', { stops: !there && facts.lawStops, passable: !there && !facts.lawStops, mine: !there && facts.may.law, product: of })
    }
  }
  if (facts.note.required || facts.note.number !== null) {
    if (facts.note.number !== null) add('NOTE', 'THERE', 'PACKING', { number: facts.note.number })
    else add('NOTE', facts.status === 'DRAFT' ? 'AFTER' : 'MISSING', 'PACKING', { stops: facts.status !== 'DRAFT', mine: facts.may.note })
  }
  const { customs } = facts
  if (customs.destination === 'EXPORT') {
    const mine = facts.may.customs && facts.status !== 'CANCELLED'
    // Our agent works from our commercial invoice: ours to give them, theirs the rest.
    const agent = customs.by === 'AGENT'
    add('CUSTOMS_INVOICE', customs.invoice ? 'THERE' : 'MISSING', 'CUSTOMS', { mine: !customs.invoice && mine })
    if (customs.postalForm) add('POSTAL_FORM', 'THERE', 'CUSTOMS', { number: customs.postalForm === 'CN22' ? 'CN 22' : 'CN 23' })
    else if (!agent) add('POSTAL_FORM', facts.status === 'DRAFT' ? 'AFTER' : 'MISSING', 'CUSTOMS', { mine: mine && facts.status !== 'DRAFT' })
    if (customs.entry?.mrn) add('EXPORT_ENTRY', 'THERE', agent ? 'AGENT' : 'CUSTOMS', { number: customs.entry.mrn })
    else if (agent || !customs.fromEu) add('EXPORT_ENTRY', 'AGENT', 'AGENT')
    else add('EXPORT_ENTRY', 'MISSING', 'CUSTOMS', { mine: facts.may.entry && facts.status !== 'CANCELLED' })
  }
  // What left has nothing to wait for any more, but for the law at the door of our warehouse.
  const over = (need: PaperNeed): boolean => !(facts.goesOn && need.by === 'QUALITY')
  return GONE.includes(facts.status) ? out.map((need) => (over(need) ? { ...need, stops: false, passable: false } : need)) : out
}

/** How many papers stop it now. */
export const stopping = (needs: readonly PaperNeed[]): number => needs.filter((need) => need.stops).length

/** What may be asked of somebody, and whom: the makers of the law's papers, or who makes our customs papers. */
export const askable = (need: Pick<PaperNeed, 'state' | 'mine' | 'by'>): boolean => need.state === 'MISSING' && !need.mine && (need.by === 'QUALITY' || need.by === 'CUSTOMS')

const PAPER_WORDS: Readonly<Record<'DECLARATION' | 'LEAFLET' | 'CUSTOMS_INVOICE' | 'POSTAL_FORM' | 'EXPORT_ENTRY' | 'NOTE', { readonly en: string; readonly it: string }>> = Object.freeze({
  NOTE: { en: 'delivery note', it: 'documento di trasporto' },
  DECLARATION: { en: 'EU declaration of conformity', it: 'dichiarazione UE di conformità' },
  LEAFLET: { en: 'paper for the user', it: 'nota informativa per l’utente' },
  CUSTOMS_INVOICE: { en: 'commercial invoice for customs', it: 'fattura commerciale per la dogana' },
  POSTAL_FORM: { en: 'postal customs form', it: 'modulo doganale postale' },
  EXPORT_ENTRY: { en: 'export declaration', it: 'dichiarazione di esportazione' },
})

/** The task "Ask …" makes: its title and words, in the asked person's language. `box`: the shipment, or the orders the window packs. */
export function askWords(locale: string | null | undefined, input: { readonly paper: NeededPaper; readonly product: string | null; readonly box: string; readonly customer: string }): { readonly title: string; readonly description: string } {
  const it = (locale ?? '').toLowerCase().startsWith('it')
  const paper = PAPER_WORDS[input.paper][it ? 'it' : 'en']
  const of = input.product ? (it ? ` di ${input.product}` : ` of ${input.product}`) : ''
  return it
    ? { title: `Manca: ${paper}${of}`.slice(0, 200), description: `La spedizione ${input.box} per ${input.customer} aspetta questo documento.` }
    : { title: `Missing: ${paper}${of}`.slice(0, 200), description: `The shipment ${input.box} to ${input.customer} waits for this paper.` }
}
