import { describe, expect, it } from 'vitest'
import { errorBody } from './contracts'
import { DomainError } from './errors'
import {
  refuseWhatPartnerSees,
  refuseWhatStands,
  StandsOnItError,
  standsForPartner,
  standsIssues,
  standsSaidOf,
  standsSentence,
  TAKE_BACK_WORDS,
  takeBackDoor,
  takeBackDoorOut,
  type PartnerStands,
  type StandsOn,
} from './take-back'

/** Taking an act back: what stands on it, for the office and for a partner. Made-up records. */
const SHIPMENT: StandsOn = { type: 'Shipment', id: 'shp-1', label: 'SH-12', words: { en: 'Shipment SH-12 left on 22 Dec', it: 'La spedizione SH-12 è partita il 22 dic' } }
const INVOICE: StandsOn = {
  type: 'Invoice',
  id: 'inv-1',
  label: '2026/14',
  words: { en: 'Invoice 2026/14 was issued', it: 'La fattura 2026/14 è stata emessa' },
  first: { en: 'credit it first', it: 'prima emetti la nota di credito' },
}
const WORK_ORDER: StandsOn = { type: 'WorkOrder', id: 'wo-9', label: 'WO-0412', words: { en: 'Work order WO-0412 started', it: "L'ordine di lavoro WO-0412 è iniziato" } }

const thrown = (run: () => void): unknown => {
  try {
    run()
  } catch (error) {
    return error
  }
  return null
}

describe('the door of a record', () => {
  it('nothing newer: open; something newer: held by the first one, with what to do first', () => {
    expect(takeBackDoor({ offered: true, stands: [] })).toEqual({ offered: true, held: null, stands: [], asksReason: false })
    const door = takeBackDoor({ offered: true, stands: [SHIPMENT, INVOICE], asksReason: true })
    expect(door.held).toEqual({ en: 'Shipment SH-12 left on 22 Dec: undo that first.', it: 'La spedizione SH-12 è partita il 22 dic: annulla prima quel passo.' })
    expect(door.stands).toEqual([SHIPMENT, INVOICE])
    expect(door.asksReason).toBe(true)
  })
  it('a record with its own way out says it, and a reason that is no record wins', () => {
    expect(standsSentence(INVOICE)).toEqual({ en: 'Invoice 2026/14 was issued: credit it first.', it: 'La fattura 2026/14 è stata emessa: prima emetti la nota di credito.' })
    const month = { en: 'November is closed.', it: 'Novembre è chiuso.' }
    expect(takeBackDoor({ offered: true, stands: [SHIPMENT], held: month }).held).toEqual(month)
  })
  it('the answer of a read keeps the whole door', () => {
    const door = takeBackDoor({ offered: false, stands: [INVOICE] })
    expect(takeBackDoorOut().parse(door)).toEqual(door)
  })
})

describe('the refusal of the command', () => {
  it('409 conflict: one issue for each record, stands/<Type>/<id>, with its number and both languages', () => {
    const error = thrown(() => refuseWhatStands([SHIPMENT, INVOICE]))
    expect(error).toBeInstanceOf(StandsOnItError)
    expect(error).toBeInstanceOf(DomainError)
    expect(error).toMatchObject({ code: 'conflict', message: 'Shipment SH-12 left on 22 Dec: undo that first.' })
    expect((error as DomainError).issues).toEqual(standsIssues([SHIPMENT, INVOICE]))
    expect(standsIssues([SHIPMENT])).toEqual([
      { path: 'stands/Shipment/shp-1', message: 'Shipment SH-12 left on 22 Dec: undo that first.', label: 'SH-12', words: standsSentence(SHIPMENT) },
    ])
    expect(thrown(() => refuseWhatStands([]))).toBeNull()
  })
  it('the read and the command never disagree: the same stops give the same sentence', () => {
    const error = thrown(() => refuseWhatStands([INVOICE])) as DomainError
    expect(error.message).toBe(takeBackDoor({ offered: true, stands: [INVOICE] }).held!.en)
  })
  it('a page reads the records back from the answer, and nothing from another refusal', () => {
    const issues = errorBody.parse({ error: { code: 'conflict', message: 'x', requestId: 'r', issues: standsIssues([SHIPMENT]) } }).error.issues!
    expect(standsSaidOf(issues)).toEqual([{ record: { type: 'Shipment', id: 'shp-1', label: 'SH-12' }, words: standsSentence(SHIPMENT) }])
    expect(standsSaidOf([{ path: 'refusal/STALE', message: 'x' }, { path: 'override/ORDER_LATE', message: 'y' }, {}])).toEqual([])
    // An answer without the two languages: its one sentence, as it came.
    expect(standsSaidOf([{ path: 'stands/Shipment/shp-1', message: 'It left.' }])).toEqual([{ record: { type: 'Shipment', id: 'shp-1', label: '' }, words: { en: 'It left.', it: 'It left.' } }])
  })
  it('a reason that names no record is a sentence with nothing to open', () => {
    const month = { en: 'November is closed.', it: 'Novembre è chiuso.' }
    const error = new StandsOnItError([], month)
    expect(error.message).toBe('November is closed.')
    expect(standsSaidOf(error.issues!)).toEqual([{ record: null, words: month }])
  })
})

describe('a partner in the portal: the brand wall', () => {
  /** The reader's own: their shipment by their own words, their invoice by its number. Everything else: not theirs to open. */
  const mine = (row: StandsOn): PartnerStands | null =>
    row.id === 'shp-1' ? { label: '#12', words: { en: 'A delivery of your order 12 has left', it: 'Una consegna del vostro ordine 12 è partita' } } : row.id === 'inv-1' ? { label: row.label, words: row.words, theirPaper: true } : null
  const OTHER_BRAND: StandsOn = { type: 'SalesOrder', id: 'so-other', label: 'SO-0777', words: { en: 'Order SO-0777 of Seed Rival was printed with it', it: "L'ordine SO-0777 di Seed Rival è stato stampato insieme" } }
  const said = (value: unknown): string => JSON.stringify(value)

  it('their own records are said with their own number, never the office\'s', () => {
    const seen = standsForPartner([SHIPMENT, INVOICE], mine)
    expect(seen.stands.map((row) => row.label)).toEqual(['#12', '2026/14'])
    expect(seen.held).toEqual({ en: 'A delivery of your order 12 has left: undo that first.', it: 'Una consegna del vostro ordine 12 è partita: annulla prima quel passo.' })
    expect(said(seen)).not.toContain('SH-12')
  })
  it('a work order or another brand\'s order: one neutral sentence, and not one word, number or id of it', () => {
    for (const hidden of [WORK_ORDER, OTHER_BRAND]) {
      for (const stands of [[hidden], [hidden, SHIPMENT], [SHIPMENT, hidden]]) {
        const seen = standsForPartner(stands, mine)
        expect(seen.held).toEqual(TAKE_BACK_WORDS.ask)
        const error = thrown(() => refuseWhatPartnerSees(seen)) as DomainError
        expect(error.message).toBe('The factory works on it already: ask us.')
        for (const text of [said(seen), said({ message: error.message, issues: error.issues })]) {
          for (const word of [hidden.label, hidden.id, hidden.type, 'Seed Rival', 'SH-12']) expect(text).not.toContain(word)
        }
      }
    }
  })
  it('a sentence that still holds the office\'s number by mistake is not said', () => {
    const wrong = standsForPartner([SHIPMENT], (row) => ({ label: '#12', words: row.words }))
    expect(wrong).toEqual({ stands: [], held: TAKE_BACK_WORDS.ask })
    expect(standsForPartner([SHIPMENT], (row) => ({ label: row.label, words: { en: 'It left', it: 'È partita' } }))).toEqual({ stands: [], held: TAKE_BACK_WORDS.ask })
  })
  it('nothing stands on it: nothing held, nothing refused', () => {
    const seen = standsForPartner([], mine)
    expect(seen).toEqual({ stands: [], held: null })
    expect(thrown(() => refuseWhatPartnerSees(seen))).toBeNull()
  })
})
