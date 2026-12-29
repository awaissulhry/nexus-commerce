import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { FactoryClient } from '@nexus/factory-db'
import { officeTaskLabelsOf } from './office-label'
import { approvalRestOf, partnerLabelsOf, partnerTaskLabelsOf } from './partner-label'
import type { TaskRow } from './store'
import { partnerTaskView, taskView } from './views'

/**
 * owr-s3-21 — a task's label in the READER's language. An approval's task keeps ONE label, written in the language the office asked
 * in ("Ordine modificato · SO-2026-0042 · revisione 1"); it filled both languages of the task's words, so an English reader read
 * Italian (and the other way round). The label is now built in both languages from its facts: the approval's kind, the record, the
 * numbers — a partner's with its OWN numbers (./partner-label.ts), the office's with the office's (./office-label.ts).
 *
 * The walls these cases keep (common rules § 5): the customer's label never carries the office's series (SO-, QT-, NCR-); a row of
 * another party is never read, whatever a task names (every read names the party); the office's label is never the partner's.
 * A fake client holds the rows and records each read; no database. Every name and number is made up. Written, not run (Owner rule).
 */

const A = '0193a1b2-0000-7000-8000-0000000000a1' // customer A
const B = '0193a1b2-0000-7000-8000-0000000000b1' // customer B
const id = (n: number): string => `0193a1b2-0000-7000-8000-${String(n).padStart(12, '0')}`

const ORDER = { number: 'SO-2026-0042', customerSeq: 11 }
const ORDER_NEW = { number: 'SO-2026-0099', customerSeq: null } // no number of its own yet
const ORDER_B = { number: 'SO-2026-0077', customerSeq: 3 }
const O11 = id(1)
const Q3 = id(2)
const AM1 = id(3)
const AM_NEW = id(4)
const AM_B = id(5)
const L30 = id(6)
const CO2 = id(7)
const CR1 = id(8)
const STYLE = id(9)
const GONE = id(10)
const PO = id(11)
const ROUND = id(12)
const ROUND_B = id(13)
const SWATCH = id(14)
const ITEM = id(15)
const COLOUR = id(16)
// owr-s1-r5-1: Draft / Sent orders (PortalOrderRequest) — A's Sent one, A's draft never sent, A's draft taken back (it keeps its number), B's Sent one.
const RQ_SENT = id(17)
const RQ_DRAFT = id(18)
const RQ_TAKEN = id(19)
const RQ_B = id(20)

type Row = { readonly id: string; readonly partyId?: string } & Record<string, unknown>
interface Read {
  readonly table: string
  readonly where: { readonly id: { readonly in: string[] }; readonly partyId?: string }
}

const TABLES: Readonly<Record<string, readonly Row[]>> = {
  salesOrder: [
    { id: O11, partyId: A, ...ORDER },
  ],
  quote: [{ id: Q3, partyId: A, number: 'QT-2026-0007', customerSeq: 3 }],
  inquiry: [],
  shipment: [],
  salesOrderLine: [{ id: L30, partyId: A, seq: 30, order: ORDER }],
  salesOrderAmendment: [
    { id: AM1, partyId: A, revision: 1, order: ORDER },
    { id: AM_NEW, partyId: A, revision: 2, order: ORDER_NEW },
    { id: AM_B, partyId: B, revision: 4, order: ORDER_B },
  ],
  ncrConcession: [{ id: CO2, partyId: A, seq: 2, ncr: { number: 'NCR-2026-0031' } }],
  orderChangeRequest: [{ id: CR1, partyId: A, order: ORDER }],
  // A sample round and a swatch (./sample-label.ts), and the codes a swatch's label says.
  sampleRound: [
    { id: ROUND, partyId: A, number: 'SR-2026-0012', kind: 'PRE_PRODUCTION', roundNo: 2 },
    { id: ROUND_B, partyId: B, number: 'SR-2026-0020', kind: 'PROTO', roundNo: 1 },
  ],
  sampleSwatch: [{ id: SWATCH, partyId: A, kind: 'FABRIC', styleId: STYLE, itemId: ITEM, itemColourId: COLOUR, lotId: null }],
  style: [{ id: STYLE, code: 'JKT-RACE' }],
  item: [{ id: ITEM, code: 'LIN-200' }],
  itemColour: [{ id: COLOUR, code: 'GRY' }],
  lot: [],
  portalOrderRequest: [
    { id: RQ_SENT, partyId: A, number: 'RQ-2026-0005', customerSeq: 7, status: 'SENT' },
    { id: RQ_DRAFT, partyId: A, number: null, customerSeq: null, status: 'DRAFT' },
    { id: RQ_TAKEN, partyId: A, number: 'RQ-2026-0006', customerSeq: 8, status: 'DRAFT' },
    { id: RQ_B, partyId: B, number: 'RQ-2026-0009', customerSeq: 2, status: 'SENT' },
  ],
}

const approval = (n: number, kind: string, recordType: string, recordId: string, partyId = A): Row => ({ id: id(100 + n), partyId, kind, recordType, recordId })
const AP = {
  revised: approval(1, 'REVISED_ORDER', 'SalesOrderAmendment', AM1),
  proof: approval(2, 'PROOF', 'SalesOrderLine', L30),
  concession: approval(3, 'CONCESSION', 'NcrConcession', CO2),
  counter: approval(4, 'COUNTER_OFFER', 'OrderChangeRequest', CR1),
  newDate: approval(5, 'REPROMISE', 'SalesOrder', O11),
  quoteSample: approval(6, 'SAMPLE', 'Quote', Q3),
  styleSample: approval(7, 'SAMPLE', 'Style', STYLE),
  noNumberYet: approval(8, 'REVISED_ORDER', 'SalesOrderAmendment', AM_NEW),
  recordGone: approval(9, 'REVISED_ORDER', 'SalesOrderAmendment', GONE),
  // A's request that names B's amendment (it cannot be made; the read must still never follow it).
  namesTheirs: approval(10, 'REVISED_ORDER', 'SalesOrderAmendment', AM_B),
  ofB: approval(11, 'REVISED_ORDER', 'SalesOrderAmendment', AM_B, B),
  round: approval(12, 'SAMPLE', 'SampleRound', ROUND),
  swatch: approval(13, 'FABRIC', 'SampleSwatch', SWATCH),
  // A's request that names B's sample round (it cannot be made; the read must still never follow it).
  roundOfB: approval(14, 'SAMPLE', 'SampleRound', ROUND_B),
  // owr-s1-r5-1: the design of a Draft / Sent order, asked before Confirm.
  sentDesign: approval(15, 'ARTWORK', 'PortalOrderRequest', RQ_SENT),
  draftDesign: approval(16, 'ARTWORK', 'PortalOrderRequest', RQ_DRAFT),
  takenDesign: approval(17, 'ARTWORK', 'PortalOrderRequest', RQ_TAKEN),
  // A's request that names B's Sent order (it cannot be made; the read must still never follow it).
  designOfB: approval(18, 'ARTWORK', 'PortalOrderRequest', RQ_B),
} as const

/** A client that answers `findMany({ where: { id: { in }, partyId? } })` from the rows above and records each read. */
function fake(): { client: FactoryClient; reads: Read[] } {
  const reads: Read[] = []
  const tables: Record<string, readonly Row[]> = { ...TABLES, approvalRequest: Object.values(AP) }
  const table = (name: string) => ({
    findMany: async (args: { where: Read['where'] }) => {
      reads.push({ table: name, where: args.where })
      return (tables[name] ?? []).filter((row) => args.where.id.in.includes(row.id) && (args.where.partyId === undefined || row.partyId === args.where.partyId))
    },
  })
  // No order's gate waits for these rounds (./sample-label.ts ordersOfRounds): a round reads its own words.
  const orderGate = { findMany: async (args: { where: Read['where'] }) => (reads.push({ table: 'orderGate', where: args.where }), []) }
  return { client: { ...Object.fromEntries(Object.keys(tables).map((name) => [name, table(name)])), orderGate } as unknown as FactoryClient, reads }
}

let made = 0
const task = (recordType: string, recordId: string, recordLabel: string, partyId = A) => ({ id: id(1000 + ++made), partyId, recordType, recordId, recordLabel })
const asked = (request: Row, recordLabel: string, partyId = A) => task('ApprovalRequest', request.id, recordLabel, partyId)

const OFFICE_SERIES = /SO-|QT-|NCR-|INQ-|RQ-/

describe('owr-s3-21 — the partner reads a task’s label in its own language (partner-label.ts)', () => {
  it('an approval asked in ITALIAN reads in each language, by the customer’s own number — and the same when asked in English', async () => {
    const italian = asked(AP.revised, 'Ordine modificato · SO-2026-0042 · versione 1')
    const english = asked(AP.revised, 'Revised order · SO-2026-0042 · version 1')
    const labels = await partnerTaskLabelsOf(fake().client, A, [italian, english])
    const expected = {
      words: { it: 'Ordine modificato · #11 · versione 1', en: 'Revised order · #11 · version 1' },
      yours: { kind: 'ORDER', seq: 11, words: { it: 'Il vostro ordine 11', en: 'Your order 11' } },
      detail: { it: 'versione 1', en: 'version 1' },
      approval: 'REVISED_ORDER', // owr-s3-22: the approval's kind, from the party's own approval row
    }
    // The language it was asked in decides nothing: both tasks read the same.
    expect(labels.get(italian.id)).toEqual(expected)
    expect(labels.get(english.id)).toEqual(expected)
    // Both languages differ, each in its own words.
    const words = labels.get(italian.id)!.words
    expect(words.it).not.toBe(words.en)
    expect(words.en).not.toMatch(/Ordine modificato|versione/)
    expect(words.it).not.toMatch(/Revised order|version /)
  })

  it('every approval of a customer’s record: the kind’s name and the record, each in the language read', async () => {
    const tasks = {
      proof: asked(AP.proof, 'Bozza del design · SO-2026-0042 · riga 30'),
      concession: asked(AP.concession, 'Concessione · NCR-2026-0031 · concessione 2'),
      counter: asked(AP.counter, 'Controproposta · SO-2026-0042'),
      newDate: asked(AP.newDate, 'Nuova data · SO-2026-0042'),
      quoteSample: asked(AP.quoteSample, 'Campione · QT-2026-0007'),
    }
    const labels = await partnerTaskLabelsOf(fake().client, A, Object.values(tasks))
    const order = { kind: 'ORDER', seq: 11, words: { it: 'Il vostro ordine 11', en: 'Your order 11' } }
    expect(labels.get(tasks.proof.id)).toEqual({ words: { it: 'Bozza del design · #11 · riga 30', en: 'Design proof · #11 · line 30' }, yours: order, detail: { it: 'riga 30', en: 'line 30' }, approval: 'PROOF' })
    // A concession: never the office's NCR number, and no number of the customer's own.
    expect(labels.get(tasks.concession.id)).toEqual({ words: { it: 'Concessione · concessione 2', en: 'Concession · concession 2' }, yours: null, detail: { it: 'concessione 2', en: 'concession 2' }, approval: 'CONCESSION' })
    expect(labels.get(tasks.counter.id)).toEqual({ words: { it: 'Controproposta · #11', en: 'Counter-offer · #11' }, yours: order, detail: null, approval: 'COUNTER_OFFER' })
    expect(labels.get(tasks.newDate.id)).toEqual({ words: { it: 'Nuova data · #11', en: 'New date · #11' }, yours: order, detail: null, approval: 'REPROMISE' })
    // A quote's own number is a QUOTE's, not an order's.
    expect(labels.get(tasks.quoteSample.id)).toEqual({ words: { it: 'Campione · #3', en: 'Sample · #3' }, yours: { kind: 'QUOTE', seq: 3, words: { it: 'La vostra offerta 3', en: 'Your quote 3' } }, detail: null, approval: 'SAMPLE' })
  })

  it('a task on a customer’s record itself (no approval): its own number, the words after it in each language', async () => {
    const onLine = task('SalesOrderLine', L30, 'SO-2026-0042 · line 30')
    const onOrder = task('SalesOrder', O11, 'SO-2026-0042')
    const onPurchaseOrder = task('PurchaseOrder', PO, 'PO-2026-0101')
    const labels = await partnerTaskLabelsOf(fake().client, A, [onLine, onOrder, onPurchaseOrder])
    expect(labels.get(onLine.id)).toEqual({ words: { it: '#11 · riga 30', en: '#11 · line 30' }, yours: { kind: 'ORDER', seq: 11, words: { it: 'Il vostro ordine 11', en: 'Your order 11' } }, detail: { it: 'riga 30', en: 'line 30' } })
    expect(labels.get(onOrder.id)).toEqual({ words: { it: '#11', en: '#11' }, yours: { kind: 'ORDER', seq: 11, words: { it: 'Il vostro ordine 11', en: 'Your order 11' } }, detail: null })
    // Any other record keeps its label (a supplier's order its own number): not listed.
    expect(labels.has(onPurchaseOrder.id)).toBe(false)
  })

  it('an approval of any other record (a style): its label as it was asked; only the kind’s name follows the reader', async () => {
    const italian = asked(AP.styleSample, 'Campione · JKT-RACE Made-up jacket')
    const english = asked(AP.styleSample, 'Sample · JKT-RACE Made-up jacket')
    const nameAlone = asked(AP.styleSample, 'Campione')
    const otherWords = asked(AP.styleSample, 'Made-up artwork · proof 1')
    const labels = await partnerTaskLabelsOf(fake().client, A, [italian, english, nameAlone, otherWords])
    const expected = { words: { it: 'Campione · JKT-RACE Made-up jacket', en: 'Sample · JKT-RACE Made-up jacket' }, yours: null, detail: null, approval: 'SAMPLE' }
    expect(labels.get(italian.id)).toEqual(expected)
    expect(labels.get(english.id)).toEqual(expected)
    expect(labels.get(nameAlone.id)).toEqual({ words: { it: 'Campione', en: 'Sample' }, yours: null, detail: null, approval: 'SAMPLE' })
    // A label that is not "<kind's name> · <record>" stays as it is (its own words in both languages); owr-s3-22: it still carries its kind.
    expect(labels.get(otherWords.id)).toEqual({ words: { it: 'Made-up artwork · proof 1', en: 'Made-up artwork · proof 1' }, yours: null, detail: null, approval: 'SAMPLE' })
    expect(approvalRestOf('Concessione · NCR-1', { it: 'Concessione', en: 'Concession' })).toBe('NCR-1')
    expect(approvalRestOf('Concession · NCR-1', { it: 'Concessione', en: 'Concession' })).toBe('NCR-1')
    expect(approvalRestOf('Concession', { it: 'Concessione', en: 'Concession' })).toBe('')
    expect(approvalRestOf('Concessions · NCR-1', { it: 'Concessione', en: 'Concession' })).toBeNull()
  })

  it('a sample round and a swatch asked in ITALIAN: their own words in each language too ("giro" / "round", "tessuto" / "fabric")', async () => {
    const round = asked(AP.round, 'Campione · SR-2026-0012 · Pre-produzione · giro 2')
    const swatch = asked(AP.swatch, 'Tessuto · JKT-RACE · tessuto LIN-200 GRY')
    const roundOfB = asked(AP.roundOfB, 'Campione · SR-2026-0020 · Prototipo · giro 1')
    const { client, reads } = fake()
    const labels = await partnerTaskLabelsOf(client, A, [round, swatch, roundOfB])
    // A round says what it is; our own number of it is never the customer's.
    expect(labels.get(round.id)).toEqual({ words: { it: 'Campione · Pre-produzione · giro 2', en: 'Sample · Pre-production · round 2' }, yours: null, detail: { it: 'Pre-produzione · giro 2', en: 'Pre-production · round 2' }, approval: 'SAMPLE' })
    expect(labels.get(swatch.id)).toEqual({ words: { it: 'Tessuto · JKT-RACE · tessuto LIN-200 GRY', en: 'Fabric · JKT-RACE · fabric LIN-200 GRY' }, yours: null, detail: null, approval: 'FABRIC' })
    // The Italian reads as the task keeps it (the adapters' own words); the English has no Italian word.
    expect(labels.get(swatch.id)!.words.it).toBe(swatch.recordLabel)
    expect(`${labels.get(round.id)!.words.en} ${labels.get(swatch.id)!.words.en}`).not.toMatch(/Campione|giro|Pre-produzione|Tessuto|tessuto/)
    // BRAND WALL: B's round is never read for A (the round and the swatch are asked for by A's party only): A's request that names it says only what
    // kind of thing it is, in each language.
    expect(labels.get(roundOfB.id)).toEqual({ words: { it: 'Campione', en: 'Sample' }, yours: null, detail: null, approval: 'SAMPLE' })
    for (const table of ['approvalRequest', 'sampleRound', 'sampleSwatch']) expect(reads.find((read) => read.table === table)!.where.partyId, table).toBe(A)
    // The office reads our number too; a swatch has one label for every reader.
    const office = await officeTaskLabelsOf(fake().client, [round, swatch])
    expect(office.get(round.id)).toEqual({ it: round.recordLabel, en: 'Sample · SR-2026-0012 · Pre-production · round 2' })
    expect(office.get(swatch.id)).toEqual(labels.get(swatch.id)!.words)
  })

  it('WALL: never the office’s series; a number not given yet reads "—"; a record no longer found reads the kind’s name alone', async () => {
    const tasks = [
      asked(AP.revised, 'Ordine modificato · SO-2026-0042 · versione 1'),
      asked(AP.proof, 'Design proof · SO-2026-0042 · line 30'),
      asked(AP.concession, 'Concession · NCR-2026-0031 · concession 2'),
      asked(AP.counter, 'Counter-offer · SO-2026-0042'),
      asked(AP.newDate, 'New date · SO-2026-0042'),
      asked(AP.quoteSample, 'Sample · QT-2026-0007'),
      task('SalesOrderLine', L30, 'SO-2026-0042 · line 30'),
      task('SalesOrder', O11, 'SO-2026-0042'),
    ]
    const noNumberYet = asked(AP.noNumberYet, 'Revised order · SO-2026-0099 · version 2')
    const recordGone = asked(AP.recordGone, 'Revised order · SO-2026-0042 · version 3')
    const labels = await partnerTaskLabelsOf(fake().client, A, [...tasks, noNumberYet, recordGone])
    // Every task here is of a customer's record: each has its label, and none says an office number in either language.
    for (const one of [...tasks, noNumberYet, recordGone]) {
      expect(labels.has(one.id), one.recordLabel).toBe(true)
      expect(JSON.stringify(labels.get(one.id)), one.recordLabel).not.toMatch(OFFICE_SERIES)
    }
    expect(labels.get(noNumberYet.id)).toEqual({ words: { it: 'Ordine modificato · — · versione 2', en: 'Revised order · — · version 2' }, yours: null, detail: { it: 'versione 2', en: 'version 2' }, approval: 'REVISED_ORDER' })
    expect(labels.get(recordGone.id)).toEqual({ words: { it: 'Ordine modificato', en: 'Revised order' }, yours: null, detail: null, approval: 'REVISED_ORDER' })
    // One language's labels (an order's own asks): the English words, the same rule.
    const english = await partnerLabelsOf(fake().client, A, tasks)
    expect(english.get(tasks[0]!.id)).toBe('Revised order · #11 · version 1')
    expect(english.get(tasks[7]!.id)).toBe('#11')
    expect(JSON.stringify([...english.values()])).not.toMatch(OFFICE_SERIES)
  })

  it('BRAND WALL: a row of another party is never read — every read names the party; B’s task is not labelled for A', async () => {
    const mine = asked(AP.revised, 'Revised order · SO-2026-0042 · version 1')
    const namesTheirs = asked(AP.namesTheirs, 'Revised order · SO-2026-0077 · version 4')
    const theirTask = asked(AP.ofB, 'Revised order · SO-2026-0077 · version 4', B)
    const theirOrderTask = task('SalesOrderAmendment', AM_B, 'SO-2026-0077 · version 4')
    const { client, reads } = fake()
    const labels = await partnerTaskLabelsOf(client, A, [mine, namesTheirs, theirTask, theirOrderTask])
    // A's request that names B's amendment: the kind's name alone — never B's order number ("#3") nor its revision.
    expect(labels.get(namesTheirs.id)).toEqual({ words: { it: 'Ordine modificato', en: 'Revised order' }, yours: null, detail: null, approval: 'REVISED_ORDER' })
    // A's own task that names B's amendment as its record: "—", nothing of B's.
    expect(labels.get(theirOrderTask.id)).toEqual({ words: { it: '—', en: '—' }, yours: null, detail: null })
    // B's task in the list is not A's: no label for it, and its request is never asked for.
    expect(labels.has(theirTask.id)).toBe(false)
    expect(reads.find((read) => read.table === 'approvalRequest')!.where.id.in).not.toContain(AP.ofB.id)
    expect(reads.length).toBeGreaterThan(1)
    for (const read of reads) expect(read.where.partyId, read.table).toBe(A)
    expect(JSON.stringify([...labels.values()])).not.toMatch(/#3|version 4|versione 4|SO-/)
    // B reads its own in its own numbers (the same rule for every party).
    const forB = await partnerTaskLabelsOf(fake().client, B, [mine, theirTask])
    expect(forB.get(theirTask.id)?.words).toEqual({ it: 'Ordine modificato · #3 · versione 4', en: 'Revised order · #3 · version 4' })
    expect(forB.has(mine.id)).toBe(false)
    // owr-s3-22: the kind rides only on a party's OWN approvals: B's comes for B, never for A; a task that is no approval has none.
    expect(forB.get(theirTask.id)?.approval).toBe('REVISED_ORDER')
    expect(labels.get(theirOrderTask.id)).not.toHaveProperty('approval')
  })
})

describe('owr-s1-r5-1 — the design of a Draft / Sent order (PortalOrderRequest)', () => {
  it('the customer reads its own number once Sent, "Draft order" before (a draft taken back too), never the office’s series nor B’s', async () => {
    const sent = asked(AP.sentDesign, 'Grafica · RQ-2026-0005')
    const draft = asked(AP.draftDesign, 'Grafica · Bozza d’ordine')
    const taken = asked(AP.takenDesign, 'Artwork · RQ-2026-0006')
    const namesTheirs = asked(AP.designOfB, 'Artwork · RQ-2026-0009')
    const { client, reads } = fake()
    const labels = await partnerTaskLabelsOf(client, A, [sent, draft, taken, namesTheirs])
    expect(labels.get(sent.id)).toEqual({ words: { it: 'Grafica · #7', en: 'Artwork · #7' }, yours: { kind: 'ORDER', seq: 7, words: { it: 'Il vostro ordine 7', en: 'Your order 7' } }, detail: null, approval: 'ARTWORK' })
    const asDraft = { words: { it: 'Grafica · Bozza d’ordine', en: 'Artwork · Draft order' }, yours: null, detail: null, approval: 'ARTWORK' }
    expect(labels.get(draft.id)).toEqual(asDraft)
    expect(labels.get(taken.id)).toEqual(asDraft)
    // BRAND WALL: B's order is never read for A — the kind's name alone.
    expect(labels.get(namesTheirs.id)).toEqual({ words: { it: 'Grafica', en: 'Artwork' }, yours: null, detail: null, approval: 'ARTWORK' })
    expect(JSON.stringify([...labels.values()])).not.toMatch(/RQ-|#2\b/)
    for (const read of reads) expect(read.where.partyId, read.table).toBe(A)
    // The office: its number once Sent, "Draft order" in each language before — never the language it was asked in.
    const office = await officeTaskLabelsOf(fake().client, [sent, draft, taken])
    expect(office.get(sent.id)).toEqual({ it: 'Grafica · RQ-2026-0005', en: 'Artwork · RQ-2026-0005' })
    expect(office.get(draft.id)).toEqual({ it: 'Grafica · Bozza d’ordine', en: 'Artwork · Draft order' })
    expect(office.get(taken.id)).toEqual({ it: 'Grafica · RQ-2026-0006', en: 'Artwork · RQ-2026-0006' })
  })
})

describe('owr-s3-21 — the office reads an approval’s task in its own language, with the office’s numbers (office-label.ts)', () => {
  it('an approval asked in ITALIAN reads in both languages; the language it was asked in reads as the task keeps it', async () => {
    const italian = asked(AP.revised, 'Ordine modificato · SO-2026-0042 · versione 1')
    const english = asked(AP.revised, 'Revised order · SO-2026-0042 · version 1')
    const labels = await officeTaskLabelsOf(fake().client, [italian, english])
    const expected = { it: 'Ordine modificato · SO-2026-0042 · versione 1', en: 'Revised order · SO-2026-0042 · version 1' }
    expect(labels.get(italian.id)).toEqual(expected)
    expect(labels.get(english.id)).toEqual(expected)
    // The rebuilt label of the asked language IS the label the task keeps (the adapters' own words).
    expect(labels.get(italian.id)!.it).toBe(italian.recordLabel)
    expect(labels.get(english.id)!.en).toBe(english.recordLabel)
  })

  it('a proof, a concession (the office’s NCR number), a counter-offer, a new date, a style: the kind and the record’s words per language', async () => {
    const tasks = {
      proof: asked(AP.proof, 'Bozza del design · SO-2026-0042 · riga 30'),
      concession: asked(AP.concession, 'Concessione · NCR-2026-0031 · concessione 2'),
      counter: asked(AP.counter, 'Controproposta · SO-2026-0042'),
      newDate: asked(AP.newDate, 'New date · SO-2026-0042'),
      styleSample: asked(AP.styleSample, 'Campione · JKT-RACE Made-up jacket'),
    }
    const labels = await officeTaskLabelsOf(fake().client, Object.values(tasks))
    expect(labels.get(tasks.proof.id)).toEqual({ it: 'Bozza del design · SO-2026-0042 · riga 30', en: 'Design proof · SO-2026-0042 · line 30' })
    expect(labels.get(tasks.concession.id)).toEqual({ it: 'Concessione · NCR-2026-0031 · concessione 2', en: 'Concession · NCR-2026-0031 · concession 2' })
    expect(labels.get(tasks.counter.id)).toEqual({ it: 'Controproposta · SO-2026-0042', en: 'Counter-offer · SO-2026-0042' })
    expect(labels.get(tasks.newDate.id)).toEqual({ it: 'Nuova data · SO-2026-0042', en: 'New date · SO-2026-0042' })
    expect(labels.get(tasks.styleSample.id)).toEqual({ it: 'Campione · JKT-RACE Made-up jacket', en: 'Sample · JKT-RACE Made-up jacket' })
    // The Italian asks read back as the tasks keep them.
    for (const one of [tasks.proof, tasks.concession, tasks.counter, tasks.styleSample]) expect(labels.get(one.id)!.it).toBe(one.recordLabel)
  })

  it('what stays as it is: a task that is no approval, a label that is not "<kind> · <record>", a record no longer found', async () => {
    const byHand = task('SalesOrder', O11, 'SO-2026-0042')
    const otherWords = asked(AP.styleSample, 'Made-up artwork · proof 1')
    const recordGone = asked(AP.recordGone, 'Ordine modificato · SO-2026-0042 · versione 3')
    const nameAlone = asked(AP.revised, 'Ordine modificato')
    const { client, reads } = fake()
    const labels = await officeTaskLabelsOf(client, [byHand, otherWords, recordGone, nameAlone])
    expect(labels.has(byHand.id)).toBe(false)
    expect(labels.has(otherWords.id)).toBe(false)
    // The record is gone: the kind's name in each language, the record as the label says it.
    expect(labels.get(recordGone.id)).toEqual({ it: 'Ordine modificato · SO-2026-0042 · versione 3', en: 'Revised order · SO-2026-0042 · versione 3' })
    expect(labels.get(nameAlone.id)).toEqual({ it: 'Ordine modificato', en: 'Revised order' })
    expect(reads.map((read) => read.table)).toContain('approvalRequest')
    // No approval among the tasks: nothing is read.
    const none = fake()
    expect((await officeTaskLabelsOf(none.client, [byHand])).size).toBe(0)
    expect(none.reads).toEqual([])
  })

  it('WALL: the office’s numbers stay the office’s — only the office routes use this builder; no portal read, no notification', () => {
    const tasks = fileURLToPath(new URL('.', import.meta.url))
    const sources = [tasks, join(tasks, '../notifications'), join(tasks, '../home')]
      .flatMap((folder) => readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((name) => join(folder, name)))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    expect(sources.length).toBeGreaterThan(10)
    const users = sources.filter((file) => /from '[^']*office-label'/.test(readFileSync(file, 'utf8'))).map((file) => basename(file))
    expect(users).toEqual(['office.ts'])
    // The portal's reads and the notices take the partner's labels.
    for (const name of ['portal.ts', join('..', 'notifications', 'rules', 'tasks.ts')]) expect(readFileSync(join(tasks, name), 'utf8')).toContain('partnerTaskLabelsOf')
  })
})

describe('owr-s3-21 — the task views carry the label of each language (views.ts)', () => {
  const now = new Date('2026-12-01T09:00:00.000Z')
  const TASK = id(2000)
  const row = (over: Partial<TaskRow> = {}): TaskRow => ({
    id: TASK,
    companyId: id(2001),
    partyId: A,
    kind: 'RECONFIRM_ORDER',
    recordType: 'ApprovalRequest',
    recordId: AP.revised.id,
    recordLabel: 'Ordine modificato · SO-2026-0042 · versione 1',
    sourceKey: `ApprovalRequest:${AP.revised.id}`,
    dueAt: new Date('2026-12-05T09:00:00.000Z'),
    askedByName: 'Made-up sales',
    status: 'OPEN',
    closedAt: null,
    doneById: null,
    remindedAt: null,
    assigneeId: null,
    version: 1,
    createdAt: new Date('2026-11-30T09:00:00.000Z'),
    updatedAt: new Date('2026-11-30T09:00:00.000Z'),
    ...over,
  })

  it('the office: each language of the words in its own words; record.words both; record.label as the task keeps it', async () => {
    const stored = row()
    const label = (await officeTaskLabelsOf(fake().client, [stored])).get(stored.id)
    const view = taskView(stored, now, 'Europe/Rome', undefined, label)
    expect(view.words).toEqual({ it: "Riconferma l'ordine modificato Ordine modificato · SO-2026-0042 · versione 1", en: 'Re-confirm the changed order Revised order · SO-2026-0042 · version 1' })
    expect(view.record).toEqual({ type: 'ApprovalRequest', id: AP.revised.id, label: stored.recordLabel, words: { it: 'Ordine modificato · SO-2026-0042 · versione 1', en: 'Revised order · SO-2026-0042 · version 1' } })
    expect(view.words.en).not.toMatch(/Ordine modificato|versione/)
    // Without a label of its own (a request by hand: a number, a code): the one label the task keeps, in both.
    const plain = taskView(row({ kind: 'UPLOAD_DOCUMENT', recordType: 'SalesOrder', recordId: O11, recordLabel: 'SO-2026-0042', sourceKey: 'Ask:x' }), now, 'Europe/Rome')
    expect(plain.words).toEqual({ it: 'Carica il documento richiesto per SO-2026-0042', en: 'Upload the document we asked for on SO-2026-0042' })
    expect(plain.record).toEqual({ type: 'SalesOrder', id: O11, label: 'SO-2026-0042', words: { it: 'SO-2026-0042', en: 'SO-2026-0042' } })
  })

  it('the partner: an Italian ask, an ENGLISH reader — record.label in the reader’s language, both title languages differ, never SO-', async () => {
    const stored = row()
    const labels = await partnerTaskLabelsOf(fake().client, A, [stored])
    const facts = { zone: 'Europe/Rome', partyCode: 'PA1', personId: id(2002), preview: false, labels }
    const english = partnerTaskView(stored, now, { ...facts, locale: 'en' })
    expect(english.record).toEqual({ type: 'ApprovalRequest', id: AP.revised.id, label: 'Revised order · #11 · version 1', words: { it: 'Ordine modificato · #11 · versione 1', en: 'Revised order · #11 · version 1' } })
    // Videos 2026-12-20 PR-5 (#1618): the partner's Italian says "voi" (the office's above keeps "tu").
    expect(english.words).toEqual({ it: "Riconfermate l'ordine modificato Ordine modificato · #11 · versione 1", en: 'Re-confirm the changed order Revised order · #11 · version 1' })
    expect(english.words.it).not.toBe(english.words.en)
    // The title of the reader's language says the record as `record.label` says it (the page shows it once).
    expect(english.words.en).toContain(english.record.label)
    expect(english.yours).toEqual({ kind: 'ORDER', seq: 11, words: { it: 'Il vostro ordine 11', en: 'Your order 11' } })
    expect(english.detail).toEqual({ it: 'versione 1', en: 'version 1' })
    // The same task for an Italian reader: the Italian label; the words of both languages are the same answer.
    const italian = partnerTaskView(stored, now, { ...facts, locale: 'it' })
    expect(italian.record.label).toBe('Ordine modificato · #11 · versione 1')
    expect(italian.words).toEqual(english.words)
    expect(italian.words.it).toContain(italian.record.label)
    // WALL: the office's label the task keeps never reaches the partner, in any field.
    for (const view of [english, italian]) expect(JSON.stringify(view)).not.toMatch(OFFICE_SERIES)
  })

  it('the partner: a task with no label of its own (a supplier’s order) keeps the task’s label; no parts', () => {
    const stored = row({ kind: 'CONFIRM_PO', recordType: 'PurchaseOrder', recordId: PO, recordLabel: 'PO-2026-0101', sourceKey: `PurchaseOrder:${PO}:r1` })
    const view = partnerTaskView(stored, now, { zone: 'Europe/Rome', partyCode: 'PS1', personId: id(2002), preview: false, locale: 'it', labels: new Map() })
    expect(view.record).toEqual({ type: 'PurchaseOrder', id: PO, label: 'PO-2026-0101', words: { it: 'PO-2026-0101', en: 'PO-2026-0101' } })
    expect(view.words).toEqual({ it: "Confermate l'ordine PO-2026-0101", en: 'Confirm order PO-2026-0101' })
    expect(view.yours).toBeNull()
    expect(view.detail).toBeNull()
  })
})
