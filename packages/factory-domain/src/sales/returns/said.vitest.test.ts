import { describe, expect, it } from 'vitest'
import { FINISH_REASONS, finishWordsOf, FINISH_REASON_WORDS } from '../returns-outcomes/rules'
import { cancelledByCustomer, returnReasonIn } from './said'

describe('why a return is over, in the language of its reader', () => {
  it('the sentences of the app are said in Italian; the words a person typed stay', () => {
    expect(returnReasonIn(cancelledByCustomer(''), 'it')).toBe('Annullato dal cliente.')
    expect(returnReasonIn(cancelledByCustomer('It fits after all: thank you.'), 'it')).toBe('Annullato dal cliente: It fits after all: thank you.')
    for (const reason of FINISH_REASONS) expect(returnReasonIn(finishWordsOf(reason, null), 'it')).toBe(FINISH_REASON_WORDS[reason].it)
    for (const typed of ['The brand cancelled by phone.', 'Il brand ha telefonato.', finishWordsOf('OTHER', 'Two pieces were lost.')]) expect(returnReasonIn(typed, 'it')).toBe(typed)
  })

  it('in English the record is read as it was written', () => {
    for (const text of [cancelledByCustomer(''), cancelledByCustomer('Too small.'), finishWordsOf('COMPLETED', null)]) expect(returnReasonIn(text, 'en')).toBe(text)
    expect(cancelledByCustomer('Too small.')).toBe('Cancelled by the customer: Too small.')
  })
})
