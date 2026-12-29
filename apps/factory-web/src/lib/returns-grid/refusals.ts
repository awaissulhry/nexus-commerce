import { AMOUNT_LIMITS, AMOUNT_REFUSAL_WORDS, AMOUNT_REFUSALS, type AmountRefusal } from '@nexus/factory-domain/sales/returns/amounts'
import { LAST_LIVE_ROW_WORDS } from '@nexus/factory-domain/sales/returns/rules'
import { cancelHeld, FACTORY_TOOK_OUT_WORDS, rowHeld } from '@nexus/factory-domain/sales/portal-returns/rules'
import { isApiError, issuePath, type ApiError } from '../api/errors'
import type { Door, Words } from './model'

/**
 * s4 (N28) — why something may not be done on the returns sheet, in words EN + IT: the ONE list a held cell (./api.ts `may`) and a
 * refused write (`refusalWordsOf`) both read, so a person reads the same sentence before and after. The server's sentences are
 * English and made for a log; here each is said again in the person's language, and only a sentence nobody knows here is shown as the
 * server wrote it. Italian: impersonal in the office, "voi" on the portal. The portal's words say "the factory" or "we", never a name.
 */

type ByDoor = Readonly<Record<Door, Words>>
const both = (words: Words): ByDoor => ({ office: words, portal: words })

/** The office's words of a hold (EN as messages/en/sales-returns.json `held.*` says them). */
export const HELD = Object.freeze({
  manage: { en: 'Your role can’t open or change returns (sales).', it: 'Questo ruolo non può aprire o modificare i resi (vendite).' },
  decide: { en: 'Deciding what happens to returned goods is sales’ (decide right).', it: 'Decidere cosa succede alla merce resa spetta alle vendite (permesso decidere).' },
  price: { en: 'This needs the price right.', it: 'Serve il permesso prezzi.' },
  inspect: { en: 'Grading returned goods needs the inspect right (warehouse, quality).', it: 'Valutare la merce resa richiede il permesso controllare (magazzino, qualità).' },
  filesUpload: { en: 'Your role can’t add files.', it: 'Questo ruolo non può aggiungere file.' },
  goodsArrived: { en: 'The goods arrived: what comes back is fixed.', it: 'La merce è arrivata: cosa torna è fissato.' },
  closeInstead: { en: 'The goods arrived: close the return instead.', it: 'La merce è arrivata: chiudere il reso, non annullarlo.' },
  lastRow: { en: LAST_LIVE_ROW_WORDS.en, it: LAST_LIVE_ROW_WORDS.it },
  decided: { en: 'This row is decided already: it stays on the return.', it: 'Questa riga è già decisa: resta nel reso.' },
  arrived: { en: 'Pieces of this row arrived: it stays on the return.', it: 'Pezzi di questa riga sono arrivati: resta nel reso.' },
  out: { en: AMOUNT_REFUSAL_WORDS.REMOVED.en, it: AMOUNT_REFUSAL_WORDS.REMOVED.it },
} as const satisfies Readonly<Record<string, Words>>)

/** A return that takes no change any more, by its status. */
export const FINAL_HELD: Readonly<Record<'CLOSED' | 'REJECTED' | 'CANCELLED', Words>> = Object.freeze({
  CLOSED: { en: 'The return is closed.', it: 'Il reso è chiuso.' },
  REJECTED: { en: 'The return is rejected.', it: 'Il reso è rifiutato.' },
  CANCELLED: { en: 'The return is cancelled.', it: 'Il reso è annullato.' },
})

/** The portal's words of a hold the server's read does not say. */
export const PORTAL_HELD = Object.freeze({
  lastRow: { en: 'The last row of a request is never taken out: cancel the request instead.', it: "L'ultima riga di una richiesta non si toglie mai: annullate invece la richiesta." },
  ask: { en: 'Only colleagues who may ask for returns can do this. Ask your admin.', it: 'Possono farlo solo i colleghi abilitati a chiedere resi. Chiedete al vostro amministratore.' },
  preview: { en: 'This is a preview: it reads the portal and never acts for the customer.', it: "Questa è un'anteprima: legge il portale e non agisce mai per il cliente." },
  now: { en: 'This cannot be done now.', it: 'Ora non si può fare.' },
} as const satisfies Readonly<Record<string, Words>>)

// ---- a refused write ---------------------------------------------------------------------------------------------------------------

/** Somebody changed it since it was read: it is on the screen again as it is now, and the typed value stays in the cell. */
export const CHANGED_MEANWHILE: ByDoor = Object.freeze({
  office: { en: 'Changed meanwhile: it was read again. Check it, then try again.', it: 'Cambiato nel frattempo: è stato riletto. Controllare e riprovare.' },
  portal: { en: 'Changed meanwhile: it was read again. Check it, then try again.', it: 'Nel frattempo è cambiato: lo abbiamo riletto. Controllate e riprovate.' },
})
/** The same, when the read after it failed too: never "it was read again" when it was not. */
export const CHANGED_NOT_READ: ByDoor = Object.freeze({
  office: { en: 'Changed meanwhile, and it could not be read again. Nothing was saved: try again in a moment.', it: 'Cambiato nel frattempo e non è stato possibile rileggerlo. Non è stato salvato nulla: riprovare tra un momento.' },
  portal: { en: 'Changed meanwhile, and it could not be read again. Nothing was saved: try again in a moment.', it: 'Nel frattempo è cambiato e non siamo riusciti a rileggerlo. Non è stato salvato nulla: riprovate tra un momento.' },
})

const KIND_WORDS = Object.freeze({
  unavailable: {
    office: { en: 'No connection, or the server does not answer. It may not have been saved: try again in a moment.', it: 'Nessuna connessione, o il server non risponde. Forse non è stato salvato: riprovare tra un momento.' },
    portal: { en: 'We cannot be reached right now. Try again in a moment.', it: 'Non siamo raggiungibili in questo momento. Riprovate tra un momento.' },
  },
  signed_out: {
    office: { en: 'The session ended: sign in again.', it: "La sessione è terminata: accedere di nuovo." },
    portal: { en: 'Your session ended: sign in again.', it: 'La sessione è terminata: accedete di nuovo.' },
  },
  step_up: {
    office: { en: 'Confirm with a fresh code from the authenticator app, then try again.', it: "Confermare con un nuovo codice dell'app di autenticazione, poi riprovare." },
    portal: { en: 'Confirm with a fresh code from your authenticator app, then try again.', it: "Confermate con un nuovo codice della vostra app di autenticazione, poi riprovate." },
  },
  forbidden: {
    office: HELD.manage,
    portal: { en: 'Your access does not allow this. Ask your admin.', it: 'Il vostro accesso non lo consente. Chiedete al vostro amministratore.' },
  },
  not_found: {
    office: { en: 'This row is no longer here.', it: "Questa riga non c'è più." },
    portal: { en: 'This row is no longer here.', it: "Questa riga non c'è più." },
  },
  rate_limited: {
    office: { en: 'Too many tries: wait a moment, then try again.', it: 'Troppi tentativi: attendere un momento, poi riprovare.' },
    portal: { en: 'Too many tries: wait a moment, then try again.', it: 'Troppi tentativi: aspettate un momento, poi riprovate.' },
  },
  failed: {
    office: { en: 'It did not work. Try again; if it happens again, tell the system administrator.', it: "Non è riuscito. Riprovare; se succede ancora, avvisare l'amministratore del sistema." },
    portal: { en: 'It did not work. Try again; if it happens again, write to us in the messages.', it: 'Non è riuscito. Riprovate; se succede ancora, scriveteci nei messaggi.' },
  },
} as const satisfies Readonly<Record<string, ByDoor>>)

const NOT_A_PRICE_HOLDER: ByDoor = Object.freeze({ office: HELD.price, portal: { en: 'Shown to people who see prices.', it: 'Mostrato a chi vede i prezzi.' } })

/** Which right a refused call needed: the amounts are the deciders', the rest is who changes returns. */
export type WriteKind = 'row' | 'amount' | 'photos'

/** A photo that is not there any more (404), or that the person does not see any more. */
const PHOTOS_CHANGED: ByDoor = Object.freeze({
  office: { en: 'These photos changed meanwhile. Look at them, then try again.', it: 'Nel frattempo queste foto sono cambiate. Guardarle e riprovare.' },
  portal: { en: 'These photos changed meanwhile. Look at them, then try again.', it: 'Nel frattempo queste foto sono cambiate. Guardatele e riprovate.' },
})

/** A field the server refused, by its path. */
const FIELD_WORDS: Readonly<Record<string, ByDoor>> = Object.freeze({
  'body/quantity': both({ en: 'One piece or more, in whole pieces.', it: 'Un pezzo o più, in pezzi interi.' }),
  'body/reasonCode': both({ en: 'This reason is not in use any more: pick another one.', it: 'Questo motivo non è più in uso: serve un altro motivo.' }),
  'body/reasonNote': {
    office: { en: 'This reason needs a note: say what is wrong.', it: 'Questo motivo richiede una nota: scrivere cosa non va.' },
    portal: { en: 'This reason needs a note: say what is wrong.', it: 'Questo motivo richiede una nota: scrivete cosa non va.' },
  },
  'body/description': {
    office: { en: 'Say what comes back, in 1 to 300 characters.', it: 'Scrivere cosa torna, da 1 a 300 caratteri.' },
    portal: { en: 'Say what comes back, in 1 to 300 characters.', it: 'Scrivete cosa torna, da 1 a 300 caratteri.' },
  },
  'body/reason': {
    office: { en: `Say why, in ${AMOUNT_LIMITS.reasonMin} to ${AMOUNT_LIMITS.reason} characters.`, it: `Scrivere il perché, da ${AMOUNT_LIMITS.reasonMin} a ${AMOUNT_LIMITS.reason} caratteri.` },
    portal: { en: `At most ${AMOUNT_LIMITS.reason} characters.`, it: `Al massimo ${AMOUNT_LIMITS.reason} caratteri.` },
  },
  'body/amount': both({ en: 'An amount of 0 or more, at most two decimals.', it: 'Un importo di 0 o più, con al massimo due decimali.' }),
})

/** The domain's own sentences: the server sends the English half, the pair says both. */
const DOMAIN_WORDS: readonly Words[] = [
  ...Object.values(AMOUNT_REFUSAL_WORDS),
  LAST_LIVE_ROW_WORDS,
  PORTAL_HELD.lastRow,
  FACTORY_TOOK_OUT_WORDS,
  ...(['AUTHORISED', 'CLOSED'] as const).flatMap((status) => rowHeld(status) ?? []),
  ...[cancelHeld('RECEIVED')].flatMap((words) => words ?? []),
]

/** The sentences the server makes with a number in them (apps/factory-api returns/rma.ts): said again without its 10, 20, … row number. */
const SAID: ReadonlyArray<readonly [RegExp, Words]> = [
  [/^Return \S+ is (received|inspected): /, HELD.goodsArrived],
  [/^Return \S+ is closed: /, FINAL_HELD.CLOSED],
  [/^Return \S+ is rejected: /, FINAL_HELD.REJECTED],
  [/^Return \S+ is cancelled: /, FINAL_HELD.CANCELLED],
  [/ is decided already: it stays/, HELD.decided],
  [/ is decided or closed: /, { en: 'This case is decided or closed: write to us in its messages instead.', it: 'Questa pratica è decisa o chiusa: scriveteci invece nei suoi messaggi.' }],
  [/^Pieces of line \d+ arrived/, HELD.arrived],
  [/ was credited without the goods/, { en: 'This row was credited without the goods: it stays on the return.', it: 'Questa riga è stata accreditata senza la merce: resta nel reso.' }],
  [/ waits for a yes to be credited/, { en: 'This row waits for a yes to be credited without the goods: it is not taken out while it waits.', it: 'Questa riga attende un sì per essere accreditata senza la merce: finché attende non si toglie.' }],
  [/ is taken out already/, { en: 'This row is taken out already.', it: 'Questa riga è già stata tolta.' }],
  [/ is not taken out/, { en: 'This row is back already.', it: 'Questa riga è già al suo posto.' }],
  [/ is taken out: /, HELD.out],
  [/^At most \d+ lines on one return/, { en: 'This return has the most rows it can have.', it: 'Questo reso ha già il massimo di righe.' }],
  [/^This row has no currency yet/, { en: 'This row has no currency yet (nothing sold, no currency on the customer): it takes no amount.', it: 'Questa riga non ha ancora una valuta (nulla di venduto, nessuna valuta sul cliente): non prende un importo.' }],
]

const pathOf = (issue: ApiError['issues'][number]): string => issuePath(issue).replace(/\./g, '/')

/** A row of a new case names its field as a lone row does (`body/lines/2/quantity` → `body/quantity`). */
const fieldOf = (path: string): string => path.replace(/^body\/lines\/\d+\//, 'body/')

/** `returnAmount/<CODE>`: the refusal of an amount by its code, or null. */
export function amountRefusalCode(error: unknown): AmountRefusal | null {
  if (!isApiError(error)) return null
  for (const issue of error.issues) {
    const code = /^returnAmount\/([A-Z_]+)$/.exec(pathOf(issue))?.[1]
    if (code !== undefined && (AMOUNT_REFUSALS as readonly string[]).includes(code)) return code as AmountRefusal
  }
  return null
}

/** The case moved on since it was read (409 at the path `version`): the only refusal a write may try again after a read. */
export const isStaleVersion = (error: unknown): boolean => isApiError(error) && error.kind === 'conflict' && error.issues.some((issue) => pathOf(issue) === 'version')

/** Whether the screen is behind the server after this refusal (a state, an amount or a row that changed): the case is read again. */
export const needsReading = (error: unknown): boolean => isApiError(error) && (error.kind === 'conflict' || error.kind === 'not_found')

/** "At most 1 can come back: 2 sold, 1 already on other returns." with its numbers, in both languages. */
function aboveSold(message: string): Words | null {
  const sold = /(\d+) sold/i.exec(message)?.[1]
  const taken = /(\d+) already on other returns/i.exec(message)?.[1]
  const here = /(\d+) on other rows of this return/i.exec(message)?.[1]
  const max = /at most (\d+) can come back/i.exec(message)?.[1]
  if (max === undefined) return /^Nothing of it can come back/i.test(message) ? { en: message, it: `Non ne può più tornare nulla${sold === undefined ? '' : ` (venduti: ${sold}${taken === undefined ? '' : `, già su altri resi: ${taken}`}${here === undefined ? '' : `, in altre righe di questo reso: ${here}`})`}.` } : null
  return {
    en: `At most ${max} can come back (sold: ${sold ?? '—'}${taken === undefined ? '' : `, on other returns already: ${taken}`}${here === undefined ? '' : `, in other rows of this return: ${here}`}).`,
    it: `Ne possono tornare al massimo ${max} (venduti: ${sold ?? '—'}${taken === undefined ? '' : `, già su altri resi: ${taken}`}${here === undefined ? '' : `, in altre righe di questo reso: ${here}`}).`,
  }
}

/** The sentences of a refusal (its own, then its issues') in both languages: the pair one comes from, or the first with an Italian start. */
function saidBy(error: ApiError): Words {
  if (error.message !== error.english) return { en: error.english, it: error.message }
  const messages = [error.english, ...error.issues.flatMap((issue) => (issue.message ? [issue.message] : []))]
  for (const message of messages) {
    const pair = DOMAIN_WORDS.find((words) => words.en === message) ?? SAID.find(([pattern]) => pattern.test(message))?.[1]
    if (pair) return pair
  }
  return { en: error.message, it: `Rifiutato dal sistema: “${error.message}”` }
}

/** A refused write in words: by its code, its path or its kind; only what none of them knows is the server's own message. */
export function refusalWordsOf(error: unknown, door: Door, kind: WriteKind = 'row'): Words {
  if (!isApiError(error)) return KIND_WORDS.failed[door]
  const code = amountRefusalCode(error)
  if (code !== null) return AMOUNT_REFUSAL_WORDS[code]
  if (isStaleVersion(error)) return CHANGED_MEANWHILE[door]
  switch (error.kind) {
    case 'unavailable':
    case 'signed_out':
    case 'step_up':
    case 'rate_limited':
    case 'not_found':
      return error.kind === 'not_found' && kind === 'photos' ? PHOTOS_CHANGED[door] : KIND_WORDS[error.kind][door]
    case 'forbidden':
      if (error.english === NOT_A_PRICE_HOLDER.portal.en) return NOT_A_PRICE_HOLDER[door]
      return door === 'office' && kind !== 'row' ? (kind === 'amount' ? HELD.decide : HELD.inspect) : KIND_WORDS.forbidden[door]
    case 'conflict':
    case 'invalid': {
      for (const issue of error.issues) {
        const sum = aboveSold(issue.message ?? '')
        if (sum !== null) return sum
      }
      const field = error.kind === 'invalid' ? error.issues.map((issue) => fieldOf(pathOf(issue))).find((path) => path in FIELD_WORDS) : undefined
      return field === undefined ? saidBy(error) : FIELD_WORDS[field]![door]
    }
    default:
      return KIND_WORDS.failed[door]
  }
}
