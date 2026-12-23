import type { Permission } from '../../core/permissions'
import type { BusinessDate } from '../../core/time'
import { CERTIFICATES_MANAGE } from '../certificates/permissions'
import { DECLARATIONS_GENERATE } from '../declarations/permissions'
import { LABELS_MANAGE } from '../labels/permissions'
import { USER_INFORMATION_GENERATE } from '../user-information/permissions'
import { DECLARATIONS_MANAGE } from '../../product/compliance/permissions'

/**
 * The papers that are missing for the products people ordered, said BEFORE the day they are needed: which paper, what it will stop, from
 * when, and who adds it. The rules that stop the work are the compliance step's own (product/compliance: a certificate stops the start, the
 * label and the shipment; the declaration and the leaflet the shipment); nothing here loosens or repeats them. Pure.
 */

export const PAPERS = ['LABEL_TEMPLATE', 'CERTIFICATE', 'DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] as const
export type MissingPaper = (typeof PAPERS)[number]
export const isPaper = (code: string): code is MissingPaper => (PAPERS as readonly string[]).includes(code)

/** Who keeps each paper: the right that adds it. */
export const PAPER_KEEPER: Readonly<Record<MissingPaper, Permission>> = Object.freeze({
  LABEL_TEMPLATE: LABELS_MANAGE,
  CERTIFICATE: CERTIFICATES_MANAGE,
  DECLARATION_OF_CONFORMITY: DECLARATIONS_MANAGE,
  USER_INFORMATION: DECLARATIONS_MANAGE,
})

/** The papers the app fills in by itself, and the right to let it. */
export const PAPER_MAKER: Readonly<Partial<Record<MissingPaper, Permission>>> = Object.freeze({ DECLARATION_OF_CONFORMITY: DECLARATIONS_GENERATE, USER_INFORMATION: USER_INFORMATION_GENERATE })

/**
 * What the reader may do about a missing paper:
 *   MAKE        the declaration or the leaflet, filled in by the app, ready to be signed (it stops the goods until the signed one is here)
 *   ADD_SIGNED  put the signed paper here
 *   ADD         open the page where the certificate or the label text is added
 *   ASK         ask who may
 */
export const PAPER_ACTS = ['MAKE', 'ADD_SIGNED', 'ADD', 'ASK'] as const
export type PaperAct = (typeof PAPER_ACTS)[number]

export function paperActs(input: { readonly paper: MissingPaper; readonly made: boolean; readonly may: (permission: Permission) => boolean; readonly mayAsk: boolean; readonly someoneKeeps: boolean }): PaperAct[] {
  const { paper, made, may } = input
  if (may(PAPER_KEEPER[paper])) {
    const maker = PAPER_MAKER[paper]
    if (!maker) return ['ADD']
    return made || !may(maker) ? ['ADD_SIGNED'] : ['MAKE', 'ADD_SIGNED']
  }
  return input.mayAsk && input.someoneKeeps ? ['ASK'] : []
}

/** The day a style's papers are needed: the first day somebody waits for its goods; past days count as today. */
export function neededOn(days: readonly (BusinessDate | null)[], today: BusinessDate): BusinessDate | null {
  const known = days.filter((day): day is BusinessDate => day !== null).sort()
  if (known.length === 0) return null
  return known[0]! < today ? today : known[0]!
}

export type Urgency = 'NOW' | 'SOON' | 'LATER'
/** How soon: a paper that stops a start of work is needed now; one for the shipment within two weeks is soon. */
export function urgencyOf(input: { readonly stops: readonly string[]; readonly day: BusinessDate | null; readonly today: BusinessDate; readonly lacksToday: boolean }): Urgency {
  if (input.lacksToday && input.stops.includes('PRODUCTION')) return 'NOW'
  if (input.day === null) return 'LATER'
  const days = Math.round((Date.parse(`${input.day}T00:00:00Z`) - Date.parse(`${input.today}T00:00:00Z`)) / 86_400_000)
  return days <= 2 ? 'NOW' : days <= 14 ? 'SOON' : 'LATER'
}

const NAMES: Readonly<Record<MissingPaper, { readonly en: string; readonly it: string }>> = Object.freeze({
  LABEL_TEMPLATE: { en: 'the text of the sewn-in label', it: 'il testo dell’etichetta cucita' },
  CERTIFICATE: { en: 'the certificate', it: 'il certificato' },
  DECLARATION_OF_CONFORMITY: { en: 'the signed EU declaration', it: 'la dichiarazione UE firmata' },
  USER_INFORMATION: { en: 'the leaflet for the user', it: 'il foglio informativo per l’utente' },
})

/** The task the keeper gets, in their language: what is missing, for what, and by when. */
export function askWords(input: { readonly paper: MissingPaper; readonly style: string; readonly day: BusinessDate | null; readonly locale: string }): { readonly title: string; readonly description: string } {
  const italian = input.locale === 'it'
  const name = NAMES[input.paper][italian ? 'it' : 'en']
  const day = input.day ? input.day.split('-').reverse().join('/') : null
  return italian
    ? { title: `Manca ${name}: ${input.style}`, description: `Senza questo foglio la merce non può andare avanti.${day ? ` Serve entro il ${day}.` : ''} Aggiungilo in Certificati e carte.` }
    : { title: `Missing: ${name} for ${input.style}`, description: `Without this paper the goods cannot go on.${day ? ` It is needed by ${day}.` : ''} Add it on Certificates & papers.` }
}
