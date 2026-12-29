/**
 * A change in a record's conversation ("Wanted by: 3 May → 10 May"), in words. The history keeps a change as the command wrote it: the field's inner name and
 * its value as data. A person reads neither "desiredDate" nor `[{"seq":10,…`: the field has a name in both languages here (one that has none is
 * "something else"), and a value is said only when it is words, a number, a day, yes or no.
 */
type Said = { readonly en: string; readonly it: string }
const say = (en: string, it: string): Said => ({ en, it })

const FIELDS: Readonly<Record<string, Said>> = {
  accessUntil: say('May come in until', 'Può entrare fino al'),
  accountOwner: say('Owner', 'Responsabile'),
  address: say('Address', 'Indirizzo'),
  allocations: say('Set aside', 'Assegnazioni'),
  amount: say('Amount', 'Importo'),
  approvalTask: say('Approval', 'Approvazione'),
  approvedAt: say('Approved on', 'Approvato il'),
  archivedAt: say('Put away on', 'Archiviato il'),
  assignee: say('Given to', 'Affidato a'),
  baseSize: say('Base size', 'Taglia base'),
  batchNumber: say('Lot number', 'Numero di lotto'),
  billToAddress: say('Billing address', 'Indirizzo di fatturazione'),
  blockReason: say('Why it is blocked', 'Motivo del blocco'),
  byPartner: say('Done by the customer', 'Fatto dal cliente'),
  cancellation: say('Cancelled by', 'Annullato con'),
  closedAt: say('Closed on', 'Chiuso il'),
  code: say('Code', 'Codice'),
  colour: say('Colour', 'Colore'),
  colourway: say('Colour', 'Colore'),
  contact: say('Contact', 'Contatto'),
  country: say('Country', 'Paese'),
  cover: say('Cover', 'Copertura'),
  creditAmount: say('Credit', 'Credito'),
  creditWithoutReturn: say('Credit without the goods', 'Credito senza reso'),
  currency: say('Currency', 'Valuta'),
  customerNote: say('Note of the customer', 'Nota del cliente'),
  customerPo: say('Their order number', 'Loro numero d’ordine'),
  customerRef: say('Their number', 'Loro riferimento'),
  ddt: say('Delivery note', 'DDT'),
  decidedAt: say('Decided on', 'Deciso il'),
  decidedBy: say('Decided by', 'Deciso da'),
  decidedVia: say('How it was decided', 'Come è stato deciso'),
  decision: say('Decision', 'Decisione'),
  decisionComments: say('Words of the decision', 'Parole della decisione'),
  declineReason: say('Why it was declined', 'Motivo del rifiuto'),
  deliveredOn: say('Delivered on', 'Consegnato il'),
  deliveryTerms: say('Delivery terms', 'Condizioni di consegna'),
  description: say('Description', 'Descrizione'),
  desiredDate: say('Wanted by', 'Richiesto per'),
  discountPct: say('Discount', 'Sconto'),
  disposition: say('What happens with it', 'Che cosa se ne fa'),
  draftInvoice: say('Invoice drafts', 'Bozze di fattura'),
  dueAt: say('Due by', 'Entro il'),
  dueDate: say('Due by', 'Entro il'),
  email: say('E-mail', 'E-mail'),
  files: say('Files', 'File'),
  grade: say('Grade', 'Grado'),
  inboundDdtDate: say('Date of their delivery note', 'Data del loro DDT'),
  inboundDdtNumber: say('Their delivery note', 'Loro DDT'),
  internalNote: say('Office note', 'Nota d’ufficio'),
  invoiceLine: say('Invoice line', 'Riga di fattura'),
  kind: say('Kind', 'Tipo'),
  language: say('Language', 'Lingua'),
  leadTimeDays: say('Days it takes', 'Giorni necessari'),
  lines: say('Lines', 'Righe'),
  linked: say('Papers that belong to it', 'Documenti collegati'),
  location: say('Place', 'Posto'),
  material: say('Material', 'Materiale'),
  name: say('Name', 'Nome'),
  note: say('Note', 'Nota'),
  number: say('Number', 'Numero'),
  officeNote: say('Office note', 'Nota d’ufficio'),
  outcome: say('Outcome', 'Esito'),
  outcomeWanted: say('What they want', 'Che cosa vogliono'),
  overridden: say('Done anyway', 'Fatto comunque'),
  owner: say('Owner', 'Responsabile'),
  party: say('Customer', 'Cliente'),
  paymentTerms: say('Payment terms', 'Condizioni di pagamento'),
  phone: say('Phone', 'Telefono'),
  pieces: say('Pieces', 'Pezzi'),
  plannedEnd: say('Planned end', 'Fine pianificata'),
  plannedStart: say('Planned start', 'Inizio pianificato'),
  price: say('Price', 'Prezzo'),
  priority: say('Priority', 'Priorità'),
  productionAnswer: say('Answer of production', 'Risposta della produzione'),
  productionNotBefore: say('Not before', 'Non prima del'),
  promiseDate: say('Promised for', 'Promesso per'),
  protective: say('Protective garment', 'Capo protettivo'),
  quantity: say('Pieces', 'Pezzi'),
  quote: say('Quote', 'Offerta'),
  reason: say('Reason', 'Motivo'),
  reasonCode: say('Reason', 'Motivo'),
  reasonNote: say('Reason in words', 'Motivo a parole'),
  receivedAt: say('Received on', 'Ricevuto il'),
  revision: say('Version', 'Versione'),
  salesOrder: say('Order', 'Ordine'),
  salesOrderLine: say('Order line', 'Riga d’ordine'),
  sentAt: say('Sent on', 'Inviato il'),
  seq: say('Line number', 'Numero di riga'),
  serial: say('Serial number', 'Matricola'),
  shippedAt: say('Sent on', 'Spedito il'),
  shipToAddress: say('Delivery address', 'Indirizzo di consegna'),
  site: say('Site', 'Sede'),
  size: say('Size', 'Taglia'),
  sizes: say('Sizes', 'Taglie'),
  source: say('How it came', 'Come è arrivata'),
  stage: say('Step', 'Fase'),
  status: say('State', 'Stato'),
  style: say('Model', 'Modello'),
  subject: say('Subject', 'Oggetto'),
  summary: say('Problem', 'Problema'),
  supplier: say('Supplier', 'Fornitore'),
  takenBack: say('Taken back', 'Ripreso'),
  targetPrice: say('Target price', 'Prezzo obiettivo'),
  title: say('Title', 'Titolo'),
  tradeName: say('Name', 'Nome'),
  unitPrice: say('Unit price', 'Prezzo unitario'),
  unrepaired: say('Not repaired', 'Non riparato'),
  validUntil: say('Valid until', 'Valido fino al'),
  vatNumber: say('VAT number', 'Partita IVA'),
  warehouse: say('Warehouse', 'Magazzino'),
}

/** A field that has no name here: the list is of both languages, so an inner name is never shown in either. */
const OTHER = say('Something else', 'Un altro dato')

/** The field's name for a reader: `ownerId` is the owner. */
export function fieldSaid(field: string, locale: 'en' | 'it'): string {
  return (FIELDS[field] ?? FIELDS[field.replace(/Ids?$/, '')] ?? OTHER)[locale]
}

/** States that the records keep as one inner word, in words. Any other inner word is not shown: the line says only that the field changed. */
const STATES: Readonly<Record<string, Said>> = {
  ACCEPTED: say('accepted', 'accettato'),
  APPROVED: say('approved', 'approvato'),
  CANCELLED: say('cancelled', 'annullato'),
  CLOSED: say('closed', 'chiuso'),
  DECLINED: say('declined', 'rifiutato'),
  DRAFT: say('draft', 'bozza'),
  HIGH: say('high', 'alta'),
  LOW: say('low', 'bassa'),
  NORMAL: say('normal', 'normale'),
  OFFICE: say('the office', 'l’ufficio'),
  OPEN: say('open', 'aperto'),
  PORTAL: say('the portal', 'il portale'),
  REJECTED: say('rejected', 'respinto'),
  URGENT: say('urgent', 'urgente'),
}
/** Fields where capitals are the value itself: a code, a size, a currency, a number, what a person wrote. */
const AS_WRITTEN: ReadonlySet<string> = new Set(['address', 'baseSize', 'batchNumber', 'code', 'colour', 'colourway', 'contact', 'country', 'currency', 'customerNote', 'customerPo', 'customerRef', 'ddt', 'decisionComments', 'description', 'email', 'grade', 'inboundDdtNumber', 'internalNote', 'location', 'material', 'name', 'note', 'number', 'officeNote', 'party', 'phone', 'reasonNote', 'revision', 'serial', 'site', 'size', 'style', 'subject', 'summary', 'supplier', 'title', 'tradeName', 'vatNumber', 'warehouse'])
const INNER_WORD = /^[A-Z][A-Z\d]*(_[A-Z\d]+)*$/

const INNER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The value for a reader: an inner word that has words here is said in them. */
export const valueSaid = (field: string, value: string, locale: 'en' | 'it'): string => (AS_WRITTEN.has(field) ? value : (STATES[value]?.[locale] ?? value))

/** Whether a person can read the value: words, a number, yes or no, or nothing. A list, an object, an inner id and an inner word without words here are data. */
export const valueCanBeSaid = (value: unknown, field = ''): boolean => {
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') return true
  if (typeof value !== 'string' || INNER_ID.test(value) || /^[[{]/.test(value.trim())) return false
  return AS_WRITTEN.has(field) || !INNER_WORD.test(value) || value in STATES
}
