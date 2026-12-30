import { inWords } from '../core/errors'
import type { MinorUnits } from '../core/money'
import type { ViesState } from '../parties/vies'
import { ORDER_STOP_WORDS } from '../sales/orders/order-stops'
import { amountText, DOC_TYPE_WORDS, type InvoiceDocType } from './invoices'

/**
 * What an invoice asks, or says no to, before it is issued, in both languages of the office: `message` stays the English sentence (the tests, the
 * history), `said` has both, and a window says the reader's own (core/overrides `said`, core/errors `words`). The sentences only: who asks them,
 * and when, is ./checks.ts and apps/factory-api modules/invoicing (facts.ts, abroad.ts, from-shipment/checks.ts).
 */
export interface Said {
  readonly en: string
  readonly it: string
}

/** A check's problem with its sentence in both languages. */
export const problemSaid = (code: string, path: string, said: Said): { readonly code: string; readonly path: string; readonly message: string; readonly said: Said } => ({ code, path, ...inWords(said.en, said.it), said })

/** The document in an Italian sentence, with its article. */
const DOC_IT: Readonly<Record<InvoiceDocType, string>> = Object.freeze({
  TD01: 'la fattura',
  TD02: 'la fattura di acconto',
  TD04: 'la nota di credito',
  TD24: 'la fattura differita',
  TD05: 'la nota di debito',
  TD16: "l'integrazione per il reverse charge",
  TD17: "l'autofattura per servizi dall'estero",
  TD18: "l'autofattura per beni dalla UE",
  TD19: "l'autofattura per beni in Italia",
})
const docEn = (docType: InvoiceDocType): string => DOC_TYPE_WORDS[docType].toLowerCase()
const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`
const amountIt = (amount: MinorUnits, currency: string): string => amountText(amount, currency).replace('.', ',')
const AGAIN: Said = { en: 'Delete this draft and make it again from the goods: the deposit comes off by itself.', it: "Elimina questa bozza e rifalla dalla merce: l'acconto si toglie da solo." }

/** What the customer's VIES check says, and what to do then: a number never checked and one that is not valid need different acts. */
const VIES_IT: Readonly<Record<ViesState, string>> = Object.freeze({
  UNCHECKED: "La partita IVA del cliente non è mai stata controllata: fai il controllo VIES, oppure metti l'IVA italiana sulle righe.",
  INVALID: "Il VIES dice che la partita IVA del cliente non è valida: chiedi al cliente il numero giusto, oppure metti l'IVA italiana sulle righe.",
  EXPIRED: "L'ultimo controllo valido è troppo vecchio: rifai il controllo VIES, oppure metti l'IVA italiana sulle righe.",
  HELD: "Il VIES non ha dato una risposta: rifai il controllo, oppure metti l'IVA italiana sulle righe.",
  NOT_APPLICABLE: "Per i dati fiscali di questo cliente il VIES non vale: guarda i suoi dati, oppure metti l'IVA italiana sulle righe.",
  VALID: "Rifai il controllo VIES, oppure metti l'IVA italiana sulle righe.",
})

/** The questions a person may answer with "Do it anyway" (./checks ISSUE_WARNING_CODES); the one on the VAT of the order is ./order-vat. */
export const ISSUE_QUESTIONS = Object.freeze({
  partyBlocked: (party: string, docType: InvoiceDocType): Said => ({
    en: `${party} is blocked: the ${docEn(docType)} is issued to it only with your reason (or unblock it first, if that is right).`,
    it: `${party} è bloccato: ${DOC_IT[docType]} si emette solo con un tuo motivo (oppure prima sbloccalo, se è giusto).`,
  }),
  poToFollow: (order: string): Said => ({ en: ORDER_STOP_WORDS.poToFollow(order), it: `Ordine ${order}: il numero d'ordine del cliente deve ancora arrivare.` }),
  /** `line`: the only one at zero; else how many. */
  priceZero: (zero: { readonly line: { readonly seq: number; readonly description: string } } | { readonly count: number }): Said =>
    'line' in zero
      ? {
          en: `Line ${zero.line.seq} (${zero.line.description.slice(0, 80)}) is invoiced at 0.00: a gift, or a price nobody typed?`,
          it: `La riga ${zero.line.seq} (${zero.line.description.slice(0, 80)}) è fatturata a 0,00: un omaggio, o un prezzo che nessuno ha scritto?`,
        }
      : { en: `${zero.count} lines are invoiced at 0.00: a gift, or a price nobody typed?`, it: `${zero.count} righe sono fatturate a 0,00: un omaggio, o un prezzo che nessuno ha scritto?` },
  depositTwice: {
    en: "The goods left or were invoiced before this money: their invoice asks for the whole price, and this one would ask for the same money again. Delete this draft: the money goes onto the goods' invoice.",
    it: "La merce è partita o è stata fatturata prima che arrivassero questi soldi: la sua fattura chiede il prezzo intero, e questa chiederebbe gli stessi soldi un'altra volta. Elimina questa bozza: i soldi vanno sulla fattura della merce.",
  } satisfies Said,
  vatZeroHome: (ddts: readonly string[]): Said => ({
    en: `The goods of ${ddts.join(', ')} were delivered in Italy, and this invoice has VAT 0 on them: ask the adviser, or say why it is right.`,
    it: `La merce di ${ddts.join(', ')} è stata consegnata in Italia, e questa fattura ha IVA 0: chiedi al consulente, oppure scrivi perché va bene così.`,
  }),
  /** `terms`: the code of each, null: an order without. */
  termsDiffer: (terms: readonly (string | null)[]): Said => ({
    en: `Its orders are paid by different terms (${terms.map((name) => name ?? 'none').join(', ')}): this invoice falls due by the customer's own. Look at the day.`,
    it: `I suoi ordini hanno termini di pagamento diversi (${terms.map((name) => name ?? 'nessuno').join(', ')}): questa fattura scade secondo quelli del cliente. Guarda il giorno.`,
  }),
  depositWaits: (amount: MinorUnits, currency: string): Said => ({
    en: `${amountText(amount, currency)} of the deposit is paid and not taken off this invoice: its own invoice is still to come. ${AGAIN.en}`,
    it: `Dell'acconto sono pagati ${amountIt(amount, currency)}, e questa fattura non li toglie: la fattura dell'acconto deve ancora uscire. ${AGAIN.it}`,
  }),
  depositNotOff: (numbers: readonly string[]): Said => ({
    en: `Deposit invoice ${numbers.join(', ')} is not taken off this invoice: the customer would be asked for it twice. ${AGAIN.en}`,
    it: `${numbers.length === 1 ? `La fattura di acconto ${numbers[0]} non è tolta` : `Le fatture di acconto ${numbers.join(', ')} non sono tolte`} da questa fattura: il cliente pagherebbe l'acconto due volte. ${AGAIN.it}`,
  }),
  bankMissing: {
    en: 'The invoice does not say where to pay: the company has no bank account yet. Type its IBAN, or the account number with the bank.',
    it: "La fattura non dice dove pagare: l'azienda non ha ancora un conto bancario. Scrivi il suo IBAN, oppure il numero del conto con la banca.",
  } satisfies Said,
  noTaxNumber: {
    en: "The customer's tax number is missing: the invoice names it. Type it with the customer (in Italy the VAT number, IT and 11 digits), or say that they have none.",
    it: "Manca il numero fiscale del cliente: sta sulla fattura. Scrivilo nella scheda del cliente (in Italia la partita IVA, IT e 11 cifre), oppure scrivi che non ce l'ha.",
  } satisfies Said,
})

/** What stops an invoice for good until it is repaired, where the sentence is this module's own. */
export const ISSUE_STOPS = Object.freeze({
  partyArchived: (party: string): Said => ({ en: `${party} is archived: reactivate the customer before invoicing it.`, it: `${party} è archiviato: riattiva il cliente prima di fatturare.` }),
  /** Where the customer stands with VIES (parties/vies): its state, and its English sentence. */
  noViesProof: (vies: { readonly state: ViesState; readonly message: string }): Said => ({
    en: `A sale to a business in another EU state is zero-rated only with a current VIES proof (art. 41 DL 331/1993). ${vies.message} Run the VIES check, or charge Italian VAT on the lines.`,
    it: `Una vendita a un'azienda di un altro Stato UE è senza IVA solo con una prova VIES valida oggi (art. 41 DL 331/1993). ${VIES_IT[vies.state]}`,
  }),
  vatChanged: (party: string): Said => ({
    en: `These lines have VAT 0 as for a business in another EU state, and ${party} is none by its tax details of today: make the draft again from the goods, or give the lines their VAT.`,
    it: `Queste righe hanno IVA 0 come per un'azienda di un altro Stato UE, ma secondo i dati fiscali di oggi ${party} non lo è: rifai la bozza dalla merce, oppure metti l'IVA sulle righe.`,
  }),
  noLines: (docType: InvoiceDocType): Said => ({ en: `The ${docEn(docType)} has no line: add what it bills.`, it: `${capital(DOC_IT[docType])} non ha righe: aggiungi che cosa si fattura.` }),
  totals: (docType: InvoiceDocType, stored: MinorUnits, computed: MinorUnits, currency: string): Said => ({
    en: `The totals do not add up: the ${docEn(docType)} says ${amountText(stored, currency)} in total, its lines make ${amountText(computed, currency)}. Save its lines again to compute them.`,
    it: `I totali non tornano: ${DOC_IT[docType]} dice ${amountIt(stored, currency)} in totale, le sue righe fanno ${amountIt(computed, currency)}. Salva di nuovo le righe per ricalcolarli.`,
  }),
  depositMissing: { en: 'A deposit invoice invoices a deposit request; this one names none.', it: 'Una fattura di acconto fattura una richiesta di acconto; questa non ne indica nessuna.' } satisfies Said,
  /** `status`: the request's own, as the database names it. */
  depositState: (status: string): Said => ({
    en: `The deposit request is ${status}: a deposit invoice is issued only for an OPEN or PAID request.`,
    it: "La richiesta di acconto non è né aperta né pagata: la fattura di acconto si emette solo per una richiesta aperta o pagata.",
  }),
  depositCurrency: (asked: string, invoice: string): Said => ({ en: `The deposit request is in ${asked}, the invoice in ${invoice}.`, it: `La richiesta di acconto è in ${asked}, la fattura in ${invoice}.` }),
  depositOver: (asked: MinorUnits, invoiced: MinorUnits, currency: string, now: MinorUnits, invoiceCurrency: string): Said => ({
    en: `The deposit request asks for ${amountText(asked, currency)} and ${amountText(invoiced, currency)} of it is invoiced already: this deposit invoice of ${amountText(now, invoiceCurrency)} would pass it.`,
    it: `La richiesta di acconto chiede ${amountIt(asked, currency)}, e ${amountIt(invoiced, currency)} sono già fatturati: questa fattura di acconto di ${amountIt(now, invoiceCurrency)} la supererebbe.`,
  }),
  depositZero: { en: 'A deposit invoice has a total above 0.', it: 'Una fattura di acconto ha un totale maggiore di 0.' } satisfies Said,
})
