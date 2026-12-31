import { describe, expect, it } from 'vitest'
import { bothOf } from '../../core/errors'
import {
  aboveSoldWords,
  AGREED_ABOVE_VALUE_WORDS,
  agreedCutWords,
  agreedForReceived,
  closeWarningsOf,
  canMove,
  decisionProblems,
  defaultCredit,
  effectWithAmount,
  effectWords,
  expectedPieces,
  expectsGoods,
  followUpOf,
  freightPayerNow,
  freightPayerOf,
  goodsDueByOf,
  isSafetyReturn,
  LAST_LIVE_ROW_WORDS,
  leftOf,
  NO_GOODS_EXPECTED_WORDS,
  OUTCOMES_BY_DISPOSITION,
  policyInForce,
  policyProblems,
  RETURN_CAUSES,
  RETURN_GRADES,
  contradictsItself,
  heldForSafety,
  namesFault,
  noFaultOpens,
  restockAsksWhy,
  restockHeldWords,
  returnActions,
  RETURN_MOVES,
  RETURN_STATUSES,
  statusWords,
  saysFault,
  suggestedOutcome,
  suggestionFor,
  treatedAsProtective,
  takenOutTwinWords,
  trackingOf,
  valueOf,
  windowWarning,
  wordsBeside,
  type GoodsOutcome,
  type GradedLine,
} from './rules'

describe('the RMA moves (the …_sales_w2a_guards trigger’s)', () => {
  it('starts authorised in the office, receives, inspects and closes; final states never move', () => {
    expect(canMove('AUTHORISED', 'RECEIVED')).toBe(true)
    expect(canMove('RECEIVED', 'INSPECTED')).toBe(true)
    expect(canMove('INSPECTED', 'RECEIVED')).toBe(true)
    expect(canMove('INSPECTED', 'CLOSED')).toBe(true)
    expect(canMove('RECEIVED', 'CANCELLED')).toBe(false)
    for (const final of ['CLOSED', 'REJECTED', 'CANCELLED'] as const) expect(RETURN_MOVES[final]).toEqual([])
    expect(Object.keys(RETURN_MOVES)).toEqual([...RETURN_STATUSES])
  })
})

describe('the return policy', () => {
  it('takes each field from the company, else from the tenant', () => {
    expect(policyInForce({ windowDays: 14, goodsDueDays: null }, { windowDays: 30, goodsDueDays: 15, freightPaidBy: 'BY_CAUSE', restockingFeePct: '10', conditions: 'Unworn' })).toEqual({
      windowDays: 14,
      goodsDueDays: 15,
      freightPaidBy: 'BY_CAUSE',
      restockingFeePct: '10',
      conditions: 'Unworn',
    })
  })
  it('refuses days outside 1–365 and a fee outside (0, 100]', () => {
    expect(policyProblems({ windowDays: 0, goodsDueDays: 366, freightPaidBy: null, restockingFeePct: '0', conditions: null }).map((problem) => problem.path)).toEqual(['windowDays', 'goodsDueDays', 'restockingFeePct'])
    expect(policyProblems({ windowDays: 30, goodsDueDays: 15, freightPaidBy: 'COMPANY', restockingFeePct: '12.5', conditions: 'x' })).toEqual([])
  })
  it('dates the goods from the authorisation and warns (never refuses) past the window', () => {
    expect(goodsDueByOf('2026-11-05', { goodsDueDays: 15 })).toBe('2026-11-20')
    expect(goodsDueByOf('2026-11-05', { goodsDueDays: null })).toBeNull()
    expect(windowWarning('2026-10-01', '2026-10-31', { windowDays: 30 })).toBeNull()
    expect(windowWarning('2026-10-01', '2026-11-15', { windowDays: 30 })).toBe('Delivered 45 days ago (2026-10-01); the return window is 30 days.')
  })
  it('lets the cause decide who pays the freight when the policy says so', () => {
    expect(freightPayerOf({ freightPaidBy: 'BY_CAUSE' }, 'OUR_DEFECT')).toBe('COMPANY')
    expect(freightPayerOf({ freightPaidBy: 'BY_CAUSE' }, 'NO_FAULT')).toBe('CUSTOMER')
    expect(freightPayerOf({ freightPaidBy: 'BY_CAUSE' }, null)).toBeNull()
    // Garments with causes of their own: one payer for all of them, or it differs.
    expect(freightPayerNow({ freightPaidBy: 'BY_CAUSE' }, ['OUR_DEFECT', null, 'TRANSIT'])).toBe('COMPANY')
    expect(freightPayerNow({ freightPaidBy: 'BY_CAUSE' }, ['OUR_DEFECT', 'NO_FAULT'])).toBe('DIFFERS')
    expect(freightPayerNow({ freightPaidBy: 'BY_CAUSE' }, [null, null])).toBeNull()
    expect(freightPayerNow({ freightPaidBy: 'CUSTOMER' }, ['OUR_DEFECT', 'NO_FAULT'])).toBe('CUSTOMER')
    expect(freightPayerNow({ freightPaidBy: 'COMPANY' }, [])).toBe('COMPANY')
    expect(freightPayerOf({ freightPaidBy: 'CUSTOMER' }, 'OUR_DEFECT')).toBe('CUSTOMER')
  })
})

describe('never above what was sold (SAL-335)', () => {
  it('counts other returns and the shipped bound, and says the sold number', () => {
    expect(leftOf({ sold: 2, taken: 1 })).toBe(1)
    expect(leftOf({ sold: 5, taken: 0, shippedLeft: 2 })).toBe(2)
    expect(aboveSoldWords(1, { sold: 2, taken: 1 })).toBeNull()
    expect(aboveSoldWords(2, { sold: 2, taken: 1 })).toBe('At most 1 can come back: 2 sold, 1 already on other returns.')
    expect(aboveSoldWords(1, { sold: 1, taken: 1 })).toBe('Nothing of it can come back: 1 sold, 1 already on other returns.')
    // Two rows of one item on the same return count together.
    expect(aboveSoldWords(1, { sold: 2, taken: 0, here: 1 })).toBeNull()
    expect(aboveSoldWords(2, { sold: 2, taken: 0, here: 1 })).toBe('At most 1 can come back: 2 sold, 1 on other rows of this return.')
    expect(aboveSoldWords(1, { sold: 5, taken: 0, shippedLeft: 1, here: 1 })).toBe('Nothing of it can come back: 5 sold, 1 on other rows of this return.')
  })

  it('says it in Italian too, the same to the office and to the customer', () => {
    const italian = (wanted: number, line: Parameters<typeof aboveSoldWords>[1]) => bothOf(aboveSoldWords(wanted, line)!)?.it
    expect(italian(4, { sold: 4, taken: 1 })).toBe('Ne possono tornare al massimo 3: venduti 4, già su altri resi 1.')
    expect(italian(2, { sold: 3, taken: 1, here: 1 })).toBe('Ne può tornare al massimo 1: venduti 3, già su altri resi 1, in altre righe di questo reso 1.')
    expect(italian(1, { sold: 1, taken: 1 })).toBe('Non può tornare niente: venduti 1, già su altri resi 1.')
  })
})

describe('grading and the suggested outcome (QHS-117)', () => {
  const jacket = { ppe: false, reasonCode: 'WRONG_SIZE', cause: null } as const
  const protective = { ppe: true, reasonCode: 'WRONG_SIZE', cause: null } as const
  it('restocks the new, sends the used protective garment to second quality, repairs the damaged, scraps the unusable', () => {
    expect(suggestedOutcome({ ...jacket, grade: 'LIKE_NEW' })).toBe('RESTOCK')
    expect(suggestedOutcome({ ...protective, grade: 'LIKE_NEW' })).toBe('SECOND_QUALITY')
    expect(suggestedOutcome({ ...jacket, grade: 'DAMAGED' })).toBe('REPAIR')
    expect(suggestedOutcome({ ...jacket, grade: 'UNUSABLE' })).toBe('SCRAP')
  })
  it('holds a protective garment returned for a defect for a safety check', () => {
    expect(isSafetyReturn({ ppe: true, reasonCode: 'DEFECT' })).toBe(true)
    expect(isSafetyReturn({ ppe: true, reasonCode: 'WRONG_SIZE', cause: 'MISUSE' })).toBe(true)
    expect(isSafetyReturn({ ppe: false, reasonCode: 'DEFECT' })).toBe(false)
    expect(suggestedOutcome({ ppe: true, reasonCode: 'DEFECT', cause: null, grade: 'NEW' })).toBe('QUARANTINE')
    expect(restockHeldWords({ ...protective, grade: 'LIKE_NEW' })).toBe('A used protective garment is never restocked as new: second quality, quarantine or scrap.')
    expect(restockHeldWords({ ...jacket, grade: 'NEW' })).toBeNull()
  })
  it('never suggests the stock for a garment with a named fault: an open seam, a tear, whoever said it', () => {
    const says = (over: Partial<GradedLine>) => ({ ...jacket, grade: 'NEW', ...over }) as GradedLine
    for (const line of [
      says({ reasonCode: 'DEFECT' }), says({ reasonCode: 'DAMAGED_IN_TRANSIT', grade: 'LIKE_NEW' }), says({ cause: 'OUR_DEFECT' }), says({ cause: 'TRANSIT' }), says({ cause: 'MISUSE' }),
      says({ reasonNote: 'A seam is open under the arm' }), says({ reasonNote: 'La cucitura è aperta' }), says({ reasonNote: 'uno strappo sulla manica' }), says({ conditionNote: 'Torn lining' }), says({ ownWords: 'jacket, broken seam' }),
    ]) {
      expect(suggestedOutcome(line), JSON.stringify(line)).toBe('REPAIR')
      expect(restockAsksWhy(line), JSON.stringify(line)).toBe(true)
      // A protective one waits in quarantine.
      expect(suggestedOutcome({ ...line, ppe: true }), JSON.stringify(line)).toBe('QUARANTINE')
    }
    // The words of a motorcycle garment, in English and Italian.
    for (const words of ['I had a fall', 'After a crash', 'burnt by the exhaust', 'a cut at the elbow', 'The zip does not close', 'the zip won’t close', 'cracked leather', 'damaged', 'protector missing', 'dopo una caduta', 'bruciata dallo scarico', 'un taglio, anzi due tagli', 'la zip non si chiude', 'pelle crepata', 'è danneggiata', 'manca la protezione', 'ha un difetto'])
      expect(saysFault(words), words).toBe(true)
    for (const words of ['No open seams, no holes', 'No damage, no tears', 'nessun danno', 'senza strappi o buchi', 'It fits, but the colour is another one', 'La taglia è sbagliata', 'without any signs of damage', '', null]) expect(saysFault(words), String(words)).toBe(false)
    // Words that only look like one, and an inspector who found nothing.
    for (const line of [says({}), says({ reasonNote: 'Too tight at the shoulders, nothing else' }), says({ reasonNote: 'A tearoff label, a seamless vest' }), says({ reasonCode: 'DEFECT', cause: 'NO_FAULT' })]) {
      expect(suggestedOutcome(line), JSON.stringify(line)).toBe('RESTOCK')
      expect(restockAsksWhy(line)).toBe(false)
    }
    expect(suggestedOutcome(says({ cause: 'NO_FAULT', conditionNote: 'a small hole' }))).toBe('REPAIR')
    // A worn protective garment is used, also when it still looks new.
    expect(suggestedOutcome(says({ ppe: true, cause: 'WEAR' }))).toBe('SECOND_QUALITY')
    expect(restockHeldWords(says({ ppe: true, cause: 'WEAR' }))).toMatch(/never restocked as new/)
    expect(restockHeldWords(says({ ppe: true }))).toBeNull()
    // What the product is called says nothing; the customer's own words stay, also once the row names its garment.
    expect(wordsBeside('Double-stitch jacket, black', ['Double-stitch jacket', 'black']).trim()).toBe(',')
    expect(namesFault({ ...jacket, ownWords: wordsBeside('Double-stitch jacket with a tear', ['Double-stitch jacket']) })).toBe(true)
  })
  it('one test for what is suggested, what is refused and what is sent back: every reason, cause and grade of a protective garment', () => {
    const reasons = ['WRONG_SIZE', 'DEFECT', 'DAMAGED_IN_TRANSIT', 'WRONG_ITEM', 'OTHER']
    const outcomes = ['RESTOCK', 'SECOND_QUALITY', 'QUARANTINE', 'REPAIR', 'SCRAP'] as const
    let held = 0
    for (const reasonCode of reasons)
      for (const cause of [null, ...RETURN_CAUSES])
        for (const grade of RETURN_GRADES)
          for (const conditionNote of [null, 'a seam is open', 'no damage']) {
            const line: GradedLine = { ppe: true, reasonCode, cause, grade, conditionNote }
            const at = JSON.stringify(line)
            const refused = (goodsOutcome: GoodsOutcome, outcomeReason?: string) => decisionProblems({ disposition: goodsOutcome === 'BACK_TO_CUSTOMER' ? 'RETURN_UNCHANGED' : goodsOutcome === 'REPAIR' ? 'REPAIR' : goodsOutcome === 'SCRAP' ? 'SCRAP' : 'REPLACE', goodsOutcome, outcomeReason }, { received: 1, value: 100, ...line }).map((problem) => problem.path)
            // What is suggested is never refused, and never the stock when a fault is known.
            const suggested = suggestedOutcome(line)
            expect(refused(suggested), at).toEqual(['RESTOCK', 'SECOND_QUALITY'].includes(suggested) && cause === null ? ['cause'] : [])
            if (heldForSafety(line)) {
              held += 1
              expect(['QUARANTINE', 'REPAIR', 'SCRAP'], at).toContain(suggested)
              for (const outcome of ['RESTOCK', 'SECOND_QUALITY', 'BACK_TO_CUSTOMER'] as const) expect(refused(outcome, 'It looks fine to me.'), `${at} ${outcome}`).toEqual(['goodsOutcome'])
              for (const outcome of ['QUARANTINE', 'REPAIR', 'SCRAP'] as const) expect(refused(outcome), `${at} ${outcome}`).toEqual([])
            } else {
              // Second quality and the way back are the market too: what was found is said first.
              for (const outcome of ['SECOND_QUALITY', 'BACK_TO_CUSTOMER'] as const) expect(refused(outcome), `${at} ${outcome}`).toEqual(cause === null ? ['cause'] : [])
              // Without a word it goes back into stock only when the inspector found no fault.
              const back = refused('RESTOCK')
              expect(back.length === 0, at).toBe(cause === 'NO_FAULT' && grade === 'NEW' && conditionNote !== 'a seam is open')
              // Beside "No fault found" the inspector's own words ask, they never refuse.
              if (cause === 'NO_FAULT' && grade === 'NEW') expect(refused('RESTOCK', 'A loose thread, cut off.'), at).toEqual([])
            }
            expect(outcomes.length).toBe(5)
          }
    expect(held).toBeGreaterThan(200)
    // Known faults, one by one.
    const jacketPpe = { ppe: true, reasonCode: 'WRONG_SIZE', cause: null, grade: 'NEW' } as const
    for (const line of [{ ...jacketPpe, reasonCode: 'DAMAGED_IN_TRANSIT' }, { ...jacketPpe, conditionNote: 'a seam is open' }, { ...jacketPpe, reasonNote: 'after a crash' }, { ...jacketPpe, grade: 'DAMAGED' as const }, { ...jacketPpe, grade: 'UNUSABLE' as const }, { ...jacketPpe, cause: 'TRANSIT' as const }]) expect(heldForSafety(line), JSON.stringify(line)).toBe(true)
    expect(heldForSafety({ ...jacketPpe, reasonNote: 'after a crash', cause: 'NO_FAULT' })).toBe(false) // the inspector looked
    expect(heldForSafety({ ...jacketPpe, ppe: false, reasonCode: 'DEFECT' })).toBe(false)
    expect(heldForSafety({ ...jacketPpe, grade: null })).toBe(false)
    // The way out is said where it is one: not for a garment returned for a defect, nor for one graded damaged.
    expect(noFaultOpens({ ...jacketPpe, reasonCode: 'DAMAGED_IN_TRANSIT' })).toBe(true)
    for (const line of [{ ...jacketPpe, reasonCode: 'DEFECT' }, { ...jacketPpe, grade: 'DAMAGED' as const }, { ...jacketPpe, cause: 'NO_FAULT' as const }]) expect(noFaultOpens(line)).toBe(false)
    // "No fault found" and "No open seams, no holes": nothing to ask.
    expect(decisionProblems({ disposition: 'REPLACE', goodsOutcome: 'RESTOCK' }, { received: 1, value: 100, ...jacketPpe, cause: 'NO_FAULT', conditionNote: 'No open seams, no holes' })).toEqual([])
    // Used, no cause, a note in a language no list knows: second quality is not open without a question.
    expect(decisionProblems({ disposition: 'REPLACE', goodsOutcome: 'SECOND_QUALITY' }, { received: 1, value: 100, ...jacketPpe, grade: 'GOOD', conditionNote: 'بازو کے نیچے سے کھل گئی ہے' }).map((problem) => problem.path)).toEqual(['cause'])
    // Not looked at: the cause first, and no text stands in for it.
    for (const outcomeReason of [undefined, 'Still in its bag, sealed.']) expect(decisionProblems({ disposition: 'REPLACE', goodsOutcome: 'RESTOCK', outcomeReason }, { received: 1, value: 100, ...jacketPpe })).toEqual([{ path: 'cause', message: expect.stringMatching(/No fault found/) }])
    // Two words of one look that do not agree.
    expect(contradictsItself({ cause: 'NO_FAULT', conditionNote: 'A seam is open' })).toBe(true)
    for (const look of [{ cause: 'NO_FAULT', conditionNote: 'No open seams, no holes' }, { cause: 'NO_FAULT', conditionNote: null }, { cause: 'OUR_DEFECT', conditionNote: 'A seam is open' }, { cause: null, conditionNote: 'A seam is open' }]) expect(contradictsItself(look)).toBe(false)
    // Any other garment with an open seam goes to repair, also when it was worn a little.
    expect(suggestedOutcome({ ppe: false, reasonCode: 'OTHER', cause: null, grade: 'GOOD', reasonNote: 'a seam is open' })).toBe('REPAIR')
  })
  it('a row nobody named counts as a protective garment until somebody says it is none, and gets no place in the stock', () => {
    expect(treatedAsProtective({ protective: null }, null)).toBe(true)
    expect(treatedAsProtective({}, null)).toBe(true)
    expect(treatedAsProtective({ protective: false }, null)).toBe(false)
    expect(treatedAsProtective({ protective: null }, { ppe: false })).toBe(false)
    expect(treatedAsProtective({ protective: false }, { ppe: true })).toBe(true) // the product says it, whatever was said before
    expect(suggestionFor('FREE', { ...protective, grade: 'NEW', reasonCode: 'DEFECT' })).toBe('REPAIR')
    expect(suggestionFor('FREE', { ...jacket, grade: 'NEW' })).toBeNull()
    expect(suggestionFor('FREE', { ...jacket, grade: 'UNUSABLE' })).toBe('SCRAP')
    expect(suggestionFor('SOLD', { ...jacket, grade: 'NEW' })).toBe('RESTOCK')
  })
})

describe('the decision (SAL-341)', () => {
  const facts = { received: 1, value: 42_000, grade: 'NEW', cause: 'NO_FAULT', ppe: false, reasonCode: 'WRONG_SIZE' } as const
  it('fits each disposition its outcomes; a remake scraps or quarantines the unit (B-W2b-368)', () => {
    expect(decisionProblems({ disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK' }, facts)).toEqual([])
    expect(decisionProblems({ disposition: 'RETURN_UNCHANGED', goodsOutcome: 'RESTOCK' }, facts).map((problem) => problem.path)).toEqual(['goodsOutcome'])
    expect(OUTCOMES_BY_DISPOSITION.REMAKE).toEqual(['SCRAP', 'QUARANTINE'])
    expect(decisionProblems({ disposition: 'REMAKE', goodsOutcome: 'SCRAP' }, facts)).toEqual([])
    expect(decisionProblems({ disposition: 'REMAKE', goodsOutcome: 'RESTOCK' }, facts).map((problem) => problem.message)).toEqual(['Remake: the goods are scrapped, or are held in quarantine.'])
    expect(OUTCOMES_BY_DISPOSITION.SCRAP).toEqual(['SCRAP'])
  })
  it('back into stock with a named fault asks why; a protective garment with a defect goes there with no reason at all', () => {
    const faulty = { ...facts, cause: null, reasonCode: 'DEFECT' } as const
    const back = { disposition: 'REPLACE', goodsOutcome: 'RESTOCK' } as const
    expect(decisionProblems(back, faulty)).toMatchObject([{ path: 'outcomeReason', message: 'A fault was named: say why it goes back into stock all the same.' }])
    expect(decisionProblems({ ...back, outcomeReason: '  ' }, faulty)).toHaveLength(1)
    expect(decisionProblems({ ...back, outcomeReason: 'Looked at twice: a loose thread, cut off.' }, faulty)).toEqual([])
    expect(decisionProblems({ ...back, outcomeReason: 'x'.repeat(501) }, faulty).map((problem) => problem.path)).toEqual(['outcomeReason'])
    expect(decisionProblems({ ...back, goodsOutcome: 'REPAIR' }, faulty)).toEqual([])
    // The law's gate stays: no words open it.
    expect(decisionProblems({ ...back, outcomeReason: 'It looks fine to me.' }, { ...faulty, ppe: true }).map((problem) => problem.path)).toEqual(['goodsOutcome'])
    expect(decisionProblems({ ...back, outcomeReason: 'Hardly worn.' }, { ...facts, cause: null, ppe: true, grade: 'LIKE_NEW' }).map((problem) => problem.path)).toEqual(['goodsOutcome'])
  })
  it('never credits more than what came back is worth, and a credit only needs one', () => {
    expect(decisionProblems({ disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK', creditAmount: 42_001 }, facts).map((problem) => problem.message)).toEqual(['Never more than what came back is worth.'])
    expect(decisionProblems({ disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK', creditAmount: 0 }, facts).map((problem) => problem.message)).toEqual(['A credit only needs a credit above 0.'])
    expect(defaultCredit('CREDIT_ONLY', 42_000)).toBe(42_000)
    expect(defaultCredit('REPAIR', 42_000)).toBe(0)
  })
  // s4 (N28): Accept only fills Decide's starting credit; the law's cap stays.
  it('starts a credit only from the agreed amount when it is not above the value, else from the value', () => {
    expect(defaultCredit('CREDIT_ONLY', 42_000, 40_000)).toBe(40_000)
    expect(defaultCredit('CREDIT_ONLY', 42_000, 42_000)).toBe(42_000)
    expect(defaultCredit('CREDIT_ONLY', 42_000, 45_000)).toBe(42_000)
    expect(defaultCredit('CREDIT_ONLY', 42_000, null)).toBe(42_000)
    expect(defaultCredit('CREDIT_ONLY', null, 40_000)).toBe(0)
    expect(defaultCredit('REPAIR', 42_000, 40_000)).toBe(0)
    // The decision's own check uses the same start: an agreed 0 is no credit.
    expect(decisionProblems({ disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK' }, { ...facts, agreed: 40_000 })).toEqual([])
    expect(decisionProblems({ disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK' }, { ...facts, agreed: 0 }).map((problem) => problem.message)).toEqual(['A credit only needs a credit above 0.'])
    expect(AGREED_ABOVE_VALUE_WORDS.en).toMatch(/never goes above/)
  })
  it('cuts the agreed amount to the pieces that came back, rounded down, and says so (review #15)', () => {
    expect(agreedForReceived(48_000, 3, 3)).toBe(48_000)
    expect(agreedForReceived(48_000, 1, 3)).toBe(16_000)
    expect(agreedForReceived(10_000, 2, 3)).toBe(6_666)
    expect(agreedForReceived(999_999_999, 999, 1000)).toBe(998_999_999)
    expect(agreedForReceived(48_000, 0, 3)).toBe(0)
    expect(agreedForReceived(48_000, 4, 3)).toBe(48_000)
    expect(agreedForReceived(48_000, 1, 0)).toBe(0)
    expect(agreedCutWords(1, 3)?.en).toBe('Only 1 of 3 pieces came back: the agreed amount is cut in proportion (rounded down).')
    expect(agreedCutWords(3, 3)).toBeNull()
  })
  it('refuses to restock a used protective garment and sends a safety return only to repair, quarantine or scrap', () => {
    expect(decisionProblems({ disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK' }, { ...facts, ppe: true, grade: 'GOOD' })[0]!.message).toMatch(/never restocked as new/)
    const safety = { ...facts, ppe: true, reasonCode: 'DEFECT', cause: 'OUR_DEFECT' } as const
    expect(decisionProblems({ disposition: 'CREDIT_ONLY', goodsOutcome: 'SECOND_QUALITY' }, safety)[0]!.message).toMatch(/safety check/)
    expect(decisionProblems({ disposition: 'RETURN_UNCHANGED', goodsOutcome: 'BACK_TO_CUSTOMER' }, safety)[0]!.message).toMatch(/safety check/)
    expect(decisionProblems({ disposition: 'CREDIT_ONLY', goodsOutcome: 'QUARANTINE' }, safety)).toEqual([])
  })
  it('decides only received, graded lines', () => {
    expect(decisionProblems({ disposition: 'REPAIR', goodsOutcome: 'REPAIR' }, { ...facts, received: 0 })[0]!.message).toMatch(/receive it first/)
    expect(decisionProblems({ disposition: 'REPAIR', goodsOutcome: 'REPAIR' }, { received: 1, value: null })[0]!.message).toMatch(/Grade the line first/)
  })
  it('says the effect in words, the amount only beside it', () => {
    const credit = { disposition: 'CREDIT_ONLY', goodsOutcome: 'QUARANTINE', creditAmount: 12_000 } as const
    expect(effectWords(credit, 'A1-QUA')).toBe('A credit; goods are held in quarantine at A1-QUA; a credit note to make (Finance)')
    expect(effectWithAmount(credit, 'A1-QUA', '120.00 EUR')).toBe('Credit 120.00 EUR; goods are held in quarantine at A1-QUA; a credit note to make (Finance)')
    expect(effectWords({ disposition: 'REPAIR', goodsOutcome: 'REPAIR', creditAmount: 0 })).toBe('No credit; goods go to repair; a repair order to make')
    expect(followUpOf('RETURN_UNCHANGED', 0)).toBe('RETURN_DDT')
    expect(followUpOf('SCRAP', 0)).toBeNull()
  })
  it('values the received pieces from the invoiced line, rounded once', () => {
    expect(valueOf({ netAmount: 50_000, quantity: '2.0000' }, 1, 'EUR')).toBe(25_000)
    expect(valueOf({ netAmount: 10_001, quantity: '3' }, 1, 'EUR')).toBe(3_334)
    expect(valueOf({ netAmount: null, quantity: null }, 1, 'EUR')).toBeNull()
  })
})

describe('status and tracking (SAL-362)', () => {
  const base = { requestedAt: '2026-11-05T09:00:00.000Z', authorisedAt: '2026-11-05T09:00:00.000Z', goodsDueBy: '2026-11-20', receivedAt: null, inspectedAt: null, closedAt: null, linesReceived: 0, linesDecided: 0 }
  it('shows each step with its date and what it waits for', () => {
    expect(trackingOf({ ...base, status: 'AUTHORISED' }).map((row) => [row.step, row.state])).toEqual([
      ['REQUESTED', 'DONE'],
      ['AUTHORISED', 'DONE'],
      ['GOODS_BACK', 'CURRENT'],
      ['INSPECTED', 'WAITING'],
      ['OUTCOME', 'WAITING'],
    ])
    expect(trackingOf({ ...base, status: 'AUTHORISED' })[1]!.words).toBe('Authorised: send it back by 2026-11-20')
    expect(trackingOf({ ...base, status: 'INSPECTED', receivedAt: '2026-12-01T08:15:00.000Z', inspectedAt: '2026-12-01T10:30:00.000Z', linesReceived: 1, linesDecided: 1 }).map((row) => row.state)).toEqual(['DONE', 'DONE', 'DONE', 'DONE', 'CURRENT'])
    expect(trackingOf({ ...base, status: 'CANCELLED', closedAt: '2026-11-06T00:00:00.000Z' }).at(-1)).toMatchObject({ state: 'SKIPPED', words: 'Cancelled' })
  })
  it('says a late return in its status words', () => {
    expect(statusWords({ status: 'AUTHORISED', goodsDueBy: '2026-11-20', linesReceived: 0, linesDecided: 0 }, '2026-11-25')).toBe('Goods late: due by 2026-11-20')
    expect(statusWords({ status: 'RECEIVED', goodsDueBy: null, linesReceived: 2, linesDecided: 1 }, '2026-11-25')).toBe('Received: 1 of 2 lines decided')
  })
  it('holds each action of the record with its reason', () => {
    const line: Parameters<typeof returnActions>[0]['lines'][number] = { quantity: 1, received: 1, graded: true, disposition: null, goodsOutcome: null, replaced: false }
    const byAction = (status: Parameters<typeof returnActions>[0]['status'], lines = [line]) => Object.fromEntries(returnActions({ status, lines, replacementOrder: false }).map((entry) => [entry.action, entry.held]))
    expect(byAction('AUTHORISED', [{ ...line, received: 0, graded: false }])).toMatchObject({ editLines: null, receive: null, cancel: null, close: null })
    expect(byAction('RECEIVED')).toMatchObject({ editLines: 'The goods arrived: what comes back is fixed.', cancel: 'The goods arrived: close it instead.', close: 'Decide the 1 received line(s) first.', decide: null })
    expect(byAction('INSPECTED', [{ ...line, disposition: 'REPLACE', goodsOutcome: 'RESTOCK' }])).toMatchObject({ makeReplacement: null, close: null })
    expect(byAction('CLOSED')).toMatchObject({ receive: 'The return is closed.', close: 'The return is closed.' })
  })
})

describe('closeWarningsOf (B-W2b-16: what a close leaves behind)', () => {
  const line = (over: Partial<Parameters<typeof closeWarningsOf>[0][number]>) => ({ id: 'l10', seq: 10, received: 1, disposition: null, goodsOutcome: null, replaced: false, repairs: 0, ...over })
  it('names Repair lines without a repair order for every garment received, beside the two W2a warnings', () => {
    expect(closeWarningsOf([line({ disposition: 'REPAIR', goodsOutcome: 'REPAIR' })], false)).toEqual([
      { code: 'REPAIR_WITHOUT_ORDER', path: 'repairOrder', lineIds: ['l10'], seqs: [10], message: 'Line 10 is decided Repair and no repair order was made for the garment (make it from the line, or the garment stays here unrepaired).' },
    ])
    // Two garments on the line, one repair order: still one garment without its order.
    expect(closeWarningsOf([line({ disposition: 'REPAIR', received: 2, repairs: 1 })], false)[0]).toMatchObject({ code: 'REPAIR_WITHOUT_ORDER', message: expect.stringContaining('for the garment') })
    expect(closeWarningsOf([line({ disposition: 'REPAIR', received: 2, repairs: 0 })], false)[0]!.message).toContain('for every garment')
    expect(closeWarningsOf([line({ disposition: 'REPAIR', repairs: 1 })], false)).toEqual([])
  })
  it('keeps the Replace and unchanged-goods warnings, in that order', () => {
    const lines = [line({ id: 'a', seq: 10, disposition: 'REPLACE' }), line({ id: 'b', seq: 20, disposition: 'RETURN_UNCHANGED' }), line({ id: 'c', seq: 30, disposition: 'REPAIR' })]
    expect(closeWarningsOf(lines, false).map((warning) => [warning.code, warning.seqs])).toEqual([['REPLACE_WITHOUT_ORDER', [10]], ['BACK_WITHOUT_DDT', [20]], ['REPAIR_WITHOUT_ORDER', [30]]])
    expect(closeWarningsOf(lines, true).map((warning) => warning.code)).toEqual(['REPLACE_WITHOUT_ORDER', 'REPAIR_WITHOUT_ORDER'])
    expect(closeWarningsOf([line({ id: 'a', seq: 10, disposition: 'REPLACE' }), line({ id: 'b', seq: 20, disposition: 'REPLACE' })], true)[0]!.message).toBe('Lines 10, 20 are decided Replace and no replacement order was made.')
  })
})

// s4 (N28, N29): free rows, taken-out rows and rows that expect no goods.
describe('rows of a return (s4)', () => {
  it('expects no goods for a row that only tells us (review #10), and the dock warns when they come anyway', () => {
    expect(expectsGoods({ outcomeWanted: 'NOTICE_ONLY' })).toBe(false)
    expect(expectsGoods({ outcomeWanted: 'REPLACE' })).toBe(true)
    expect(expectsGoods({ outcomeWanted: null })).toBe(true)
    expect(expectsGoods({})).toBe(true)
    expect(expectedPieces({ quantity: 2, outcomeWanted: 'NOTICE_ONLY' })).toBe(0)
    expect(expectedPieces({ quantity: 2, outcomeWanted: null })).toBe(2)
    expect(NO_GOODS_EXPECTED_WORDS.en).toMatch(/^No goods were expected for this row/)
    expect(NO_GOODS_EXPECTED_WORDS.it.length).toBeGreaterThan(10)
  })
  it('never takes out the last live row, and puts a taken-out twin back instead of adding it again (review #4)', () => {
    expect(LAST_LIVE_ROW_WORDS.en).toMatch(/never taken out/)
    expect(takenOutTwinWords(20)).toEqual({ en: 'Line 20 was taken out: put it back.', it: 'La riga 20 è stata tolta: rimetterla.' })
  })
})
