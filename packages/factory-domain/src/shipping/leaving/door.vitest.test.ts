import { describe, expect, it } from 'vitest'
import type { CheckResult } from '../../core/overrides'
import { boxLabelsCheck, courierLabelCheck, doorRefusal, inDoorOrder, labelsOwedCheck, noteNotOutCheck, withBoxAnswer, withPackAnswer } from './door'

const papers: CheckResult = { code: 'PPE_PAPERS_NOT_ON_FILE', words: 'The declaration is not on file.', overridable: false }
const fetched: CheckResult = { code: 'COLLECTION_INCOMPLETE', words: 'Who took it?', overridable: true }

describe('what is asked where goods leave', () => {
  it('garments without a label, and a box label that is not true any more; nothing where all is well', () => {
    expect([labelsOwedCheck(0), labelsOwedCheck(1)?.words, labelsOwedCheck(2)?.said?.it]).toEqual([null, '1 garment has no label yet.', '2 capi non hanno ancora l’etichetta.'])
    // Printed is not on the garment yet: a label that nobody looked at is asked about in the same line.
    expect([labelsOwedCheck(0, 1)?.words, labelsOwedCheck(1, 3)?.words, labelsOwedCheck(0, 2)?.said?.it, labelsOwedCheck(0, 2)?.code]).toEqual(['Nobody has looked at the label of 1 garment yet.', '1 garment has no label yet. Nobody has looked at the labels of 3 garments yet.', 'Nessuno ha ancora guardato le etichette di 2 capi.', 'GARMENT_LABELS_OWED'])
    // A box nobody printed a label for is not asked about.
    expect(boxLabelsCheck([{ seq: 1, printedBefore: false }])).toEqual([])
    expect(boxLabelsCheck([{ seq: 1, printedBefore: true }, { seq: 2, printedBefore: false }])[0]?.words).toMatch(/^The label of box 1 must be printed again/)
    expect(boxLabelsCheck([{ seq: 3, printedBefore: true }, { seq: 1, printedBefore: true }])[0]?.words).toMatch(/^The labels of boxes 1, 3 must be printed again/)
    // One that never came out says so, beside one that is not true any more.
    expect(boxLabelsCheck([{ seq: 2, printedBefore: true, neverCame: true }])[0]?.words).toBe('The label of box 2 did not come out of the printer.')
    // Each has a code of its own: a word about the one passes nothing of the other.
    expect(boxLabelsCheck([{ seq: 2, printedBefore: true, neverCame: true }, { seq: 1, printedBefore: true }]).map((check) => [check.code, check.said?.it])).toEqual([
      ['BOX_LABEL_AGAIN', 'L’etichetta della scatola 1 va stampata di nuovo: quello che dice non è più vero.'],
      ['BOX_LABEL_NOT_OUT', 'L’etichetta della scatola 2 non è uscita dalla stampante.'],
    ])
  })

  it('an old label on the box while the new one is lost is a question of its own', () => {
    expect(boxLabelsCheck([{ seq: 1, printedBefore: true, newSent: true }]).map((check) => [check.code, check.words])).toEqual([['BOX_LABEL_OLD_ON', 'The new label of box 1 has not come out of the printer. What the old one says is not true any more.']])
    expect(boxLabelsCheck([{ seq: 1, printedBefore: true, newSent: true }, { seq: 2, printedBefore: true }, { seq: 3, printedBefore: true, neverCame: true }]).map((check) => check.code)).toEqual(['BOX_LABEL_AGAIN', 'BOX_LABEL_OLD_ON', 'BOX_LABEL_NOT_OUT'])
  })

  it('a delivery note that never came out of the printer stands after the labels, and names itself', () => {
    const note = noteNotOutCheck('154/2026')
    expect([note.code, note.said?.en, note.said?.it]).toEqual(['NOTE_NOT_OUT', 'Delivery note 154/2026 did not come out of the printer.', 'Il documento di trasporto 154/2026 non è uscito dalla stampante.'])
    expect(inDoorOrder([fetched, note, ...boxLabelsCheck([{ seq: 1, printedBefore: true }]), papers]).map((stop) => stop.code)).toEqual(['PPE_PAPERS_NOT_ON_FILE', 'BOX_LABEL_AGAIN', 'NOTE_NOT_OUT', 'COLLECTION_INCOMPLETE'])
  })

  it('an old label is passed only by an answer about the label', () => {
    const codes = (...named: string[]) => withBoxAnswer({ reason: 'The customer puts the labels on', codes: named }).codes
    // The codes of the questions beside any reason pass nothing.
    expect(codes('GARMENT_LABELS_OWED', 'BOX_LABEL_AGAIN', 'BOX_LABEL_OLD_ON')).toEqual(['GARMENT_LABELS_OWED'])
    expect(codes('BOX_LABEL_BY_HAND')).toEqual(['BOX_LABEL_AGAIN', 'BOX_LABEL_OLD_ON'])
    // "The new label is on the box" says nothing of a box that no new one was sent for.
    expect(codes('BOX_LABEL_NEW_ON', 'BOX_LABEL_NOT_OUT')).toEqual(['BOX_LABEL_OLD_ON', 'BOX_LABEL_NOT_OUT'])
    // Nor does a reason pass a delivery note that never came out: only the word that it is with the goods.
    expect([codes('NOTE_NOT_OUT', 'GARMENT_LABELS_OWED'), codes('NOTE_WITH_GOODS')]).toEqual([['GARMENT_LABELS_OWED'], ['NOTE_NOT_OUT']])
    expect(withBoxAnswer(null)).toBeNull()
  })

  it('the tag, the paper and the bag are passed by an answer about them, never by the reason for something else', () => {
    const labels = { reason: 'The customer puts the labels on', codes: ['GARMENT_LABELS_OWED', 'PACK_POINTS_NOT_TICKED'] }
    expect(withPackAnswer(labels).codes).toEqual(['GARMENT_LABELS_OWED'])
    expect(withPackAnswer({ ...labels, codes: ['GARMENT_LABELS_OWED', 'PACK_POINTS_SAID'] }).codes).toEqual(['GARMENT_LABELS_OWED', 'PACK_POINTS_NOT_TICKED'])
    expect([withPackAnswer(undefined), withPackAnswer({ reason: 'Tick', codes: ['PACK_WITHOUT_WEIGHTS'] }).codes]).toEqual([undefined, ['PACK_WITHOUT_WEIGHTS']])
  })

  it('the papers of the law first, then the labels, then what the door asks', () => {
    expect(inDoorOrder([fetched, ...boxLabelsCheck([{ seq: 1, printedBefore: true }]), labelsOwedCheck(1)!, papers]).map((stop) => stop.code)).toEqual(['PPE_PAPERS_NOT_ON_FILE', 'GARMENT_LABELS_OWED', 'BOX_LABEL_AGAIN', 'COLLECTION_INCOMPLETE'])
  })

  it('one refusal names all of it; what was passed is not in it; nothing left is no refusal', () => {
    const labels = labelsOwedCheck(2)!
    const asked = { stops: [labels, fetched], warnings: ['PRICE_TO_FOLLOW', 'PAYMENT_DUE_AT_SHIP'] as const }
    const paths = (refusal: ReturnType<typeof doorRefusal>) => refusal?.issues?.map((issue) => issue.path) ?? null
    expect(paths(doorRefusal(asked, {}))).toEqual(['override/GARMENT_LABELS_OWED', 'override/COLLECTION_INCOMPLETE', 'warning/PAYMENT_DUE_AT_SHIP', 'warning/PRICE_TO_FOLLOW'])
    // The labels need words: a tick is not enough.
    expect(paths(doorRefusal(asked, { override: { reason: '', codes: ['GARMENT_LABELS_OWED', 'COLLECTION_INCOMPLETE'] }, overrides: ['PAYMENT_DUE_AT_SHIP', 'PRICE_TO_FOLLOW'] }))).toEqual(['override/GARMENT_LABELS_OWED', 'override/COLLECTION_INCOMPLETE'])
    expect(doorRefusal(asked, { override: { reason: 'The customer sews them', codes: ['GARMENT_LABELS_OWED', 'COLLECTION_INCOMPLETE'] }, overrides: ['PAYMENT_DUE_AT_SHIP', 'PRICE_TO_FOLLOW'] })).toBeNull()
    // A paper of the law is a stop: no words pass it.
    expect(paths(doorRefusal({ stops: [papers], warnings: [] }, { override: { reason: 'It comes later', codes: ['PPE_PAPERS_NOT_ON_FILE'] } }))).toEqual(['check/PPE_PAPERS_NOT_ON_FILE'])
  })
})

describe('a box that goes by courier without its label', () => {
  it('says how many; none: nothing is asked; it stands after what is on the box and with it', () => {
    expect([courierLabelCheck(0), courierLabelCheck(1)?.words, courierLabelCheck(2)?.said]).toEqual([null, '1 box has no courier label.', { en: '2 boxes have no courier label.', it: '2 scatole non hanno l’etichetta del corriere.' }])
    expect(inDoorOrder([courierLabelCheck(2)!, noteNotOutCheck('7'), labelsOwedCheck(1)!]).map((stop) => stop.code)).toEqual(['GARMENT_LABELS_OWED', 'NOTE_NOT_OUT', 'COURIER_LABEL_MISSING'])
  })
})
