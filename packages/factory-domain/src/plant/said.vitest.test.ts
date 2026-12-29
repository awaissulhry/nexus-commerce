import { describe, expect, it } from 'vitest'
import { lockDescription } from './requests/lock'
import { handBackReason, problemOf, unsafeReason } from './rules'
import { cancelledJobReason, downReason, machineWordsIn, retiredByJobReason, retiredReason } from './said'
import { jobProblemOf, lockWordsOf } from './statutory/rules'

const ITALIAN: Readonly<Record<string, string>> = { 'Guard missing': 'Manca il riparo', 'Thread breaks': 'Il filo si rompe', 'Yearly check': 'Controllo annuale' }
const URDU: Readonly<Record<string, string>> = { 'Guard missing': 'گارڈ غائب ہے' }
const it_ = (text: string) => machineWordsIn(text, 'it', (english) => ITALIAN[english] ?? null)
const AT = '09 Nov, 13:15'

describe('what the app wrote of a machine, in the language of who reads it', () => {
  /** Every writer of such a sentence, with what an Italian reads. */
  const said: readonly (readonly [string, string])[] = [
    [unsafeReason('Guard missing', AT), 'Segnata come non sicura: Manca il riparo (segnalata 09 nov, 13:15); non usarla finché un tecnico non la firma sicura.'],
    [unsafeReason(null, AT), 'Segnata come non sicura (segnalata 09 nov, 13:15); non usarla finché un tecnico non la firma sicura.'],
    [downReason('Thread breaks', '01 May, 07:00'), 'Ferma: Il filo si rompe (segnalata 01 mag, 07:00).'],
    [downReason('fuma (molto)', AT), 'Ferma: fuma (molto) (segnalata 09 nov, 13:15).'],
    [downReason(null, AT), 'Ferma: è stato segnalato un problema (09 nov, 13:15).'],
    [cancelledJobReason('MJ-2026-0007'), 'Ferma: il lavoro MJ-2026-0007 è stato annullato prima che la macchina fosse riconsegnata.'],
    [retiredReason('venduta'), 'Dismessa: venduta'],
    [retiredByJobReason('MJ-2026-0007'), 'Dismessa: riconsegnata come dismessa (lavoro MJ-2026-0007).'],
    [handBackReason('MJ-2026-0007', 'RETIRED', 'albero rotto'), 'Da dismettere (lavoro MJ-2026-0007): albero rotto'],
    [handBackReason('MJ-2026-0007', 'DO_NOT_USE', 'albero rotto'), 'Riconsegnata come da non usare (lavoro MJ-2026-0007): albero rotto'],
    [problemOf('Thread breaks', 'on heavy leather'), 'Il filo si rompe: on heavy leather'],
    [problemOf('Thread breaks', null), 'Il filo si rompe'],
    [problemOf(null, null), 'Problema della macchina segnalato dalla postazione.'],
    [lockDescription('Guard missing', 'riparo davanti'), 'Bloccata come non sicura dall’ufficio dopo la segnalazione “Manca il riparo”: riparo davanti'],
    [lockDescription(null, null), 'Bloccata come non sicura dall’ufficio'],
    [problemOf('Guard missing', lockDescription('Guard missing', null)), 'Manca il riparo: Bloccata come non sicura dall’ufficio dopo la segnalazione “Manca il riparo”'],
    [lockWordsOf({ typeLabel: 'Yearly check', performedOn: '2026-11-09' as never, remarks: 'cavo', note: 'subito' }), 'Bloccata come non sicura dopo il controllo non superato “Controllo annuale” del 09/11/2026: cavo (subito)'],
    [jobProblemOf({ outcome: 'FAILED', typeLabel: 'Yearly check', performedOn: '2026-11-09' as never, remarks: 'cavo' }), 'Controllo non superato “Controllo annuale” del 09/11/2026: cavo'],
    [jobProblemOf({ outcome: 'PASSED_WITH_REMARKS' as never, typeLabel: 'Yearly check', performedOn: '2026-11-09' as never, remarks: null }), 'Controllo “Controllo annuale” del 09/11/2026 superato con osservazioni'],
  ]

  it('an Italian reads every sentence in Italian; an English reader reads the record as it is', () => {
    for (const [record, italian] of said) {
      expect(it_(record), record).toBe(italian)
      expect(machineWordsIn(record, 'en', () => 'never asked')).toBe(record)
    }
  })

  it('what a person typed, and a symptom that is no longer in the list, stay as they are', () => {
    for (const text of ['Il motore fuma', 'Old symptom: on heavy leather', 'It is Down: again', '']) expect(it_(text)).toBe(text)
    // Cut at the end by its length: not known any more, so the record speaks.
    const long = unsafeReason('x'.repeat(480), AT)
    expect(it_(long)).toBe(long)
  })

  it('on the floor in Urdu the symptom is said, where the factory gave it a word', () => {
    const ur = (text: string) => machineWordsIn(text, 'ur', (english) => URDU[english] ?? null)
    expect([ur(problemOf('Guard missing', null)), ur(problemOf('Guard missing', 'left side')), ur('Thread breaks')]).toEqual(['گارڈ غائب ہے', 'گارڈ غائب ہے: left side', 'Thread breaks'])
  })
})
