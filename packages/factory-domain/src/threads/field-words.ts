/**
 * A change in a record's conversation ("Wanted by: 3 May → 10 May"), in words. The history keeps a change as the command wrote it: the field's inner name and
 * its value as data. A person reads neither "desiredDate" nor `[{"seq":10,…`: the field has a name in both languages here (one that has none is said as
 * words of its inner name), and a value is said only when it is words, a number, a day, yes or no.
 */
type Said = { readonly en: string; readonly it: string }
const say = (en: string, it: string): Said => ({ en, it })

const FIELDS: Readonly<Record<string, Said>> = {
  accountOwner: say('Owner', 'Responsabile'),
  address: say('Address', 'Indirizzo'),
  allocations: say('Set aside', 'Assegnazioni'),
  amount: say('Amount', 'Importo'),
  approvedAt: say('Approved on', 'Approvato il'),
  archivedAt: say('Put away on', 'Archiviato il'),
  assignee: say('Given to', 'Affidato a'),
  baseSize: say('Base size', 'Taglia base'),
  billToAddress: say('Billing address', 'Indirizzo di fatturazione'),
  blockReason: say('Why it is blocked', 'Motivo del blocco'),
  closedAt: say('Closed on', 'Chiuso il'),
  code: say('Code', 'Codice'),
  colour: say('Colour', 'Colore'),
  colourway: say('Colour', 'Colore'),
  contact: say('Contact', 'Contatto'),
  country: say('Country', 'Paese'),
  cover: say('Cover', 'Copertura'),
  currency: say('Currency', 'Valuta'),
  customerNote: say('Note of the customer', 'Nota del cliente'),
  customerPo: say('Their order number', 'Loro numero d’ordine'),
  customerRef: say('Their number', 'Loro riferimento'),
  decision: say('Decision', 'Decisione'),
  declineReason: say('Why it was declined', 'Motivo del rifiuto'),
  deliveredOn: say('Delivered on', 'Consegnato il'),
  deliveryTerms: say('Delivery terms', 'Condizioni di consegna'),
  description: say('Description', 'Descrizione'),
  desiredDate: say('Wanted by', 'Richiesto per'),
  discountPct: say('Discount', 'Sconto'),
  dueAt: say('Due by', 'Entro il'),
  dueDate: say('Due by', 'Entro il'),
  email: say('E-mail', 'E-mail'),
  files: say('Files', 'File'),
  grade: say('Grade', 'Grado'),
  internalNote: say('Office note', 'Nota d’ufficio'),
  kind: say('Kind', 'Tipo'),
  language: say('Language', 'Lingua'),
  lines: say('Lines', 'Righe'),
  location: say('Place', 'Posto'),
  material: say('Material', 'Materiale'),
  name: say('Name', 'Nome'),
  note: say('Note', 'Nota'),
  number: say('Number', 'Numero'),
  officeNote: say('Office note', 'Nota d’ufficio'),
  outcome: say('Outcome', 'Esito'),
  owner: say('Owner', 'Responsabile'),
  party: say('Customer', 'Cliente'),
  paymentTerms: say('Payment terms', 'Condizioni di pagamento'),
  phone: say('Phone', 'Telefono'),
  plannedEnd: say('Planned end', 'Fine pianificata'),
  plannedStart: say('Planned start', 'Inizio pianificato'),
  price: say('Price', 'Prezzo'),
  priority: say('Priority', 'Priorità'),
  productionAnswer: say('Answer of production', 'Risposta della produzione'),
  promiseDate: say('Promised for', 'Promesso per'),
  quantity: say('Pieces', 'Pezzi'),
  reason: say('Reason', 'Motivo'),
  receivedAt: say('Received on', 'Ricevuto il'),
  revision: say('Version', 'Versione'),
  sentAt: say('Sent on', 'Inviato il'),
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
  targetPrice: say('Target price', 'Prezzo obiettivo'),
  title: say('Title', 'Titolo'),
  tradeName: say('Name', 'Nome'),
  unitPrice: say('Unit price', 'Prezzo unitario'),
  validUntil: say('Valid until', 'Valido fino al'),
  vatNumber: say('VAT number', 'Partita IVA'),
  warehouse: say('Warehouse', 'Magazzino'),
}

/** The field's name for a reader: `ownerId` is the owner; a field without a name here is said as the words of its inner name ("Lead time days"). */
export function fieldSaid(field: string, locale: 'en' | 'it'): string {
  const plain = field.replace(/(Ids?)$/, '')
  const known = FIELDS[field] ?? FIELDS[plain]
  if (known) return known[locale]
  const words = (plain || field).replace(/_/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const INNER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Whether a person can read the value: words, a number, yes or no, or nothing. A list, an object and an inner id are data. */
export const valueCanBeSaid = (value: unknown): boolean =>
  value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && !INNER_ID.test(value) && !/^[[{]/.test(value.trim()))
