import { describe, expect, it } from 'vitest'
import type { DoorNote, LooseChoices, LooseItem } from './api'
import { amountOf, draftOfNote, isNewName, lineOf, looseBody, looseHeld, looseRefusal, keepFor, newLine, noteBody, onlyWords, usualPlace, withKind, type LooseDraft } from './loose-model'
import { stockWordsFor } from '../words'

const place = (id: string, name: string) => ({ id, code: id.toUpperCase(), name })
const lining: LooseItem = { id: 'i-1', code: 'SEED-LIN', name: 'Seed lining', kind: 'LINING', tracking: 'LOT', baseUom: 'M', uoms: ['M'], placeId: 'p-2', colours: [{ id: 'c-1', code: 'GRY', name: 'Grey' }, { id: 'c-2', code: 'BLK', name: 'Black' }] }
const choices: LooseChoices = {
  may: { keep: true, newSupplier: true, newMaterial: true, photos: true, takeBack: true },
  places: [place('p-1', 'Seed store'), place('p-2', 'Seed rack')],
  usual: [{ kind: 'LEATHER', placeId: 'p-1' }],
  site: place('s-1', 'Seed plant'),
  waitsAt: place('h-1', 'Seed hold'),
  suppliers: [],
  items: [lining],
}
const draft = (extra: Partial<LooseDraft> = {}): LooseDraft => ({ siteId: 's-1', choices, supplier: { id: null, name: 'Seed tannery' }, lines: [], paper: '', word: '', note: null, keep: true, ...extra })

describe('goods without an order', () => {
  it('a new thing says what it is by its name; its unit follows, and stays when the other kind has it too', () => {
    expect(newLine('Pelle  nera ', 'a')).toMatchObject({ item: null, name: 'Pelle nera', kind: 'LEATHER', uom: 'FT2' })
    expect(newLine('Articolo 7', 'a')).toMatchObject({ kind: null, uom: null })
    expect(withKind(newLine('Fodera', 'a'), 'TEXTILE').uom).toBe('M')
    expect(withKind(newLine('Fodera', 'a'), 'TRIM').uom).toBe('M')
    expect(withKind(newLine('Fodera', 'a'), 'LEATHER').uom).toBe('FT2')
  })

  it('counts and measures: a sum with its hides, or each hide on its own', () => {
    const hides = newLine('Pelle', 'a')
    expect(amountOf({ ...hides, quantity: '520,5', hides: '12' })).toEqual({ quantity: '520.5', hides: 12 })
    expect(amountOf({ ...hides, areas: '44,5 43  45.2' })).toEqual({ quantity: '132.7000', hides: 3 })
    expect(amountOf({ ...hides, areas: '44,5 x' })).toEqual({ quantity: null, hides: null })
    expect(amountOf({ ...hides, areas: '' })).toEqual({ quantity: null, hides: null })
    expect(amountOf({ ...hides, quantity: '0', hides: '0' })).toEqual({ quantity: null, hides: null })
  })

  it('says one thing that is missing, in both languages', () => {
    const steps: [Partial<LooseDraft>, string | null][] = [
      [{ supplier: null }, 'loose.held.who'],
      [{}, 'loose.held.what'],
      [{ lines: [newLine('Articolo 7', 'a')] }, 'loose.held.kind'],
      [{ lines: [newLine('Zip', 'a')] }, 'came.held.number'],
      [{ lines: [{ ...newLine('Pelle', 'a'), quantity: '9' }] }, 'came.held.hides'],
      [{ lines: [{ ...newLine('Pelle', 'a'), areas: '4 x' }] }, 'loose.held.areas'],
      [{ lines: [{ ...lineOf(lining, 'a'), quantity: '9' }] }, 'loose.held.colour'],
      [{ lines: [{ ...newLine('Zip', 'a'), quantity: '9' }] }, null],
    ]
    for (const [over, key] of steps) {
      const held = looseHeld(draft(over))
      expect(held?.key ?? null).toBe(key)
      if (held) for (const locale of ['en', 'it'] as const) expect(stockWordsFor(locale)(held.key, held.params)).not.toContain('loose.')
    }
  })

  it('sends new names to be made, the place only when it was chosen, each hide only when it goes in stock', () => {
    const lines = [{ ...newLine('Pelle', 'a'), areas: '44,5 43' }, { ...lineOf(lining, 'b'), colourId: 'c-2', quantity: '7', placeId: 'p-1' }]
    expect(looseBody(draft({ lines, paper: ' 77 ' }))).toEqual({
      siteId: 's-1',
      newSupplier: { name: 'Seed tannery' },
      keep: true,
      supplierDdtNumber: '77',
      note: null,
      lines: [
        { newItem: { name: 'Pelle', kind: 'LEATHER', uom: 'FT2' }, quantity: '87.5000', uom: 'FT2', hideCount: 2, hideAreas: ['44.5000', '43.0000'] },
        { itemId: 'i-1', itemColourId: 'c-2', quantity: '7', uom: 'M', hideCount: null, locationId: 'p-1' },
      ],
    })
    const aside = looseBody(draft({ lines, keep: false, supplier: { id: 's-9', name: 'Known' } }))
    expect(aside.supplierId).toBe('s-9')
    expect(aside.lines.some((line) => 'hideAreas' in line || 'locationId' in line)).toBe(false)
  })

  it('knows the usual place of a known thing and of a new one, and when a name is new', () => {
    expect([usualPlace(lineOf(lining, 'a'), choices), usualPlace(newLine('Pelle', 'a'), choices), usualPlace(newLine('Zip', 'a'), choices)]).toEqual(['p-2', 'p-1', null])
    expect([isNewName(' seed  LINING', choices.items), isNewName('Seed lining 2', choices.items), isNewName(' ', [])]).toEqual([false, true, false])
  })

  it('is ours beforehand only when no order of theirs waits here', () => {
    const order = [{ id: 'po-1', number: 'SEED-PO-1' }]
    expect([keepFor({ id: null, name: 'New' }, true), keepFor({ id: 's', name: 'Known', openOrders: [] }, true), keepFor({ id: 's', name: 'Known', openOrders: order }, true), keepFor({ id: null, name: 'New' }, false)]).toEqual([true, true, false, false])
  })

  it('has its own words for every refusal it knows', () => {
    for (const [path, key] of [['body/newSupplier/BLOCKED', 'loose.refused.BLOCKED'], ['body/newSupplier/ARCHIVED', 'loose.refused.ARCHIVED'], ['body/newSupplier/NO_SUPPLIER', 'loose.refused.NO_SUPPLIER'], ['body/lines/0/locationId', 'loose.refused.place'], ['body/lines/0/hideCount', 'loose.refused.hides'], ['body/lines/1/newItem/OTHER', 'loose.refused.thingOTHER'], ['body/lines/1/newItem/ARCHIVED', 'loose.refused.thingARCHIVED'], ['body/lines/1/newItem/PRODUCT', 'loose.refused.thingPRODUCT'], ['body/lines', 'loose.refused.tooMany'], ['body/x', 'loose.problem']] as const) {
      const said = looseRefusal([path], 'Seed tannery')
      expect(said.key).toBe(key)
      for (const locale of ['en', 'it'] as const) expect(stockWordsFor(locale)(said.key, said.params)).not.toMatch(/loose\.|\{name\}/)
    }
  })

  it('who may not add a name writes it down as it is; who may add both never does', () => {
    const lines = [{ ...newLine('Pelle rossa', 'a'), quantity: '90', hides: '2' }]
    const mayNot = { ...choices, may: { ...choices.may, newSupplier: false, newMaterial: false } }
    expect([onlyWords(draft({ lines })), onlyWords(draft({ lines, choices: mayNot })), onlyWords(draft({ choices: mayNot, supplier: { id: 's', name: 'Known' }, lines: [{ ...lineOf(lining, 'a'), colourId: 'c-1', quantity: '1' }] }))]).toEqual([false, true, false])
    // One of the two is enough: a supplier of ours with a thing nobody knows.
    expect(onlyWords(draft({ choices: mayNot, supplier: { id: 's', name: 'Known' }, lines }))).toBe(true)
    expect(noteBody(draft({ lines, paper: ' 12 ', word: 'Two bales' }))).toEqual({ siteId: 's-1', supplierName: 'Seed tannery', supplierId: null, paper: '12', word: 'Two bales', lines: [{ name: 'Pelle rossa', itemId: null, itemColourId: null, kind: 'LEATHER', uom: 'FT2', quantity: '90', hides: 2 }] })
  })

  it('opens filled in from a note: what is ours by now is found again, the rest are new names, and the press names the note', () => {
    const note: DoorNote = {
      id: 'n-1',
      version: 1,
      status: 'WAITING',
      site: place('s-9', 'Other plant'),
      supplier: { id: null, name: 'seed TANNERY' },
      lines: [
        { name: 'Seed lining', itemId: null, itemColourId: null, kind: 'LINING', uom: 'M', quantity: '7.5000', hides: null },
        { name: 'Something', itemId: null, itemColourId: null, kind: null, uom: 'KG', quantity: '4.0000', hides: null },
        { name: 'Pelle rossa', itemId: null, itemColourId: null, kind: 'LEATHER', uom: 'M2', quantity: '9.0000', hides: 2 },
      ],
      paper: '12',
      word: null,
      writtenAt: '2027-01-02T08:00:00.000Z',
      by: null,
      mine: false,
      photos: [],
      receipt: null,
      endedAt: null,
      endedBy: null,
      endedWord: null,
      may: { use: true, close: true },
    }
    const known = { id: 's-1', code: 'T', name: 'Seed tannery', openOrders: [] }
    const filled = draftOfNote(note, { suppliers: [known], items: [lining] }, true)
    expect(filled).toMatchObject({ siteId: 's-9', supplier: { id: 's-1' }, paper: '12' })
    expect(filled.lines.map((line) => [line.item?.id ?? null, line.kind, line.uom, line.quantity, line.hides])).toEqual([['i-1', null, 'M', '7,5', ''], [null, null, null, '4', ''], [null, 'LEATHER', 'M2', '9', '2']])
    const lines = filled.lines.map((line) => (line.name === 'Something' ? withKind(line, 'TRIM') : line.item ? { ...line, colourId: 'c-1' } : line))
    expect(looseBody(draft({ ...filled, lines }))).toMatchObject({ doorNoteId: 'n-1', supplierId: 's-1', siteId: 's-9', lines: [{ itemId: 'i-1' }, { newItem: { name: 'Something', kind: 'TRIM', uom: 'PCS' } }, { hideCount: 2 }] })
  })
})
