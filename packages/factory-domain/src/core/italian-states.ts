/**
 * How a thing stands, as a person says it, inside an Italian refusal: "La stampante ZEB-1 è in pausa: …". An unknown state (a new one, before its word is
 * here) says "in un altro stato", never the code. A work order: production/work-orders/status-words.ts; an inspection: quality/final/rules.ts.
 */
const said = (words: Readonly<Record<string, string>>) => (state: string | null | undefined): string => (state && Object.hasOwn(words, state) ? words[state]! : 'in un altro stato')

export const printerIs = said({ ACTIVE: 'attiva', PAUSED: 'in pausa', ARCHIVED: 'archiviata' })
export const printJobIs = said({ QUEUED: 'in coda', SENT: 'già partita', PRINTED: 'già stampata', FAILED: 'non riuscita' })
export const countIs = said({ DRAFT: 'ancora in bozza', COUNTING: 'in conteggio', SUBMITTED: 'già consegnato', APPROVED: 'già approvato', APPLIED: 'già registrato', SIGNED_OFF: 'già firmato', CANCELLED: 'annullato' })
export const purchaseOrderIs = said({
  DRAFT: 'ancora in bozza',
  PENDING_APPROVAL: 'in attesa di approvazione',
  SENT: 'inviato',
  CONFIRMED: 'confermato',
  DECLINED: 'rifiutato dal fornitore',
  CHANGES_PROPOSED: 'in attesa: il fornitore propone modifiche',
  PARTLY_RECEIVED: 'ricevuto in parte',
  RECEIVED: 'ricevuto',
  CLOSED: 'chiuso',
  CANCELLED: 'annullato',
})

/** An order of the cutting, one of its lays, its ticket ("il buono"), a roll of fabric. */
export const cutOrderIs = said({ PLANNED: 'in pianificazione', RELEASED: 'rilasciato', IN_PROGRESS: 'in taglio', CUT: 'già tagliato', RECONCILED: 'già riconciliato', CANCELLED: 'annullato' })
export const layIs = said({ PLANNED: 'ancora da stendere', SPREADING: 'in stesura', CHECKED: 'già contato', CUT: 'già tagliato', CANCELLED: 'annullato' })
export const cutTicketIs = said({ OPEN: 'ancora da iniziare', STARTED: 'già iniziato', DONE: 'finito', VOID: 'annullato' })
export const rollIs = said({ FULL: 'intero', PARTIAL: 'già iniziato', END: 'uno scampolo', CONSUMED: 'finito', SCRAPPED: 'scartato', RETURNED: 'reso' })
/** A version of a work instruction; a time off piece rate ("il periodo"). */
export const instructionVersionIs = said({ DRAFT: 'ancora in bozza', PUBLISHED: 'pubblicata', SUPERSEDED: 'sostituita da una più nuova', DISCARDED: 'scartata' })
export const offStandardIs = said({ OPEN: 'ancora in corso', PENDING: 'in attesa di approvazione', APPROVED: 'approvato', REJECTED: 'rifiutato' })

const REPLACEMENT: Readonly<Record<string, string>> = { OPEN: 'apert', APPROVED: 'approvat', REFUSED: 'rifiutat', DONE: 'già fatt', CANCELLED: 'annullat' }
/** A request for a replacement ("la richiesta è approvata"), or its recut ("il ritaglio è approvato"). */
export const replacementIs = (state: string, gender: 'f' | 'm' = 'f'): string => (Object.hasOwn(REPLACEMENT, state) ? `${REPLACEMENT[state]}${gender === 'f' ? 'a' : 'o'}` : 'in un altro stato')

const MATERIALS: Readonly<Record<string, string>> = {
  LEATHER: 'pelle',
  TEXTILE: 'tessuto',
  LINING: 'fodera',
  MEMBRANE: 'membrana',
  PADDING: 'imbottitura',
  THREAD: 'filo',
  TRIM: 'accessori',
  HARDWARE: 'minuteria',
  PROTECTOR: 'protettori',
  LABEL: 'etichette',
  PACKAGING: 'imballi',
  COMPONENT: 'componenti',
  FINISHED: 'capi finiti',
}
/** The kind of a material: "pelle", "filo". */
export const materialIs = (kind: string | null | undefined): string => (kind && Object.hasOwn(MATERIALS, kind) ? MATERIALS[kind]! : 'un altro tipo di materiale')
