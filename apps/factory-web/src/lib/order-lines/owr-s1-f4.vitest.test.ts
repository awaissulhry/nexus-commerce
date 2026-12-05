import { describe, expect, it } from 'vitest'
import { describedLine, kindsRecord } from '../../portal/customer/neworder/design-data'
import { lineRowsOfDraft, modelValueOf, pointsToMessage } from './model'

/**
 * owr-s1-f4 (the lead's A, 2026-12-05; prototype oplus.js:50 modelWord, portal.js:81): a line in the customer's words with no words of its
 * own, no product and no new-design kind points to the order's message — "As in my message" — when the order has the customer's message,
 * on the office's door; with no message (or on the customer's own table) it reads "Choose the model…", as before. It never claims a pick.
 */

const wordless = describedLine({ seq: 2, description: null, quantity: 4, pieces: 4 })
const withMessage = (custom = [wordless]) => kindsRecord({ custom, request: { note: 'Made-up: 4 team jackets, black, our logo on the back.' } }).request
const own = (rows: ReturnType<typeof lineRowsOfDraft>) => rows.find((row) => row.seq === 2)!

describe('owr-s1-f4: a wordless text line points to the order\'s message', () => {
  it('pointsToMessage: only with the message, and only for a line with no words, no product, no new-design kind', () => {
    expect(pointsToMessage({ style: null, garmentType: null, description: null }, true)).toBe(true)
    expect(pointsToMessage({ style: null, garmentType: null, description: '   ' }, true)).toBe(true)
    expect(pointsToMessage({ style: null, garmentType: null, description: null }, false)).toBe(false)
    expect(pointsToMessage({ style: null, garmentType: null, description: 'Team jackets' }, true)).toBe(false)
    expect(pointsToMessage({ style: { id: 's' }, garmentType: null, description: null }, true)).toBe(false)
    expect(pointsToMessage({ style: null, garmentType: { code: 'JACKET' }, description: null }, true)).toBe(false)
  })

  it('the office\'s table, the order has the customer\'s message: the line reads "As in my message" (the TEXT model)', () => {
    const row = own(lineRowsOfDraft(withMessage(), { toMessage: true }))
    expect(row.model.kind).toBe('TEXT')
    expect(row.model.value).toBe(modelValueOf({ kind: 'TEXT' }))
    expect(row.model.words).toBeNull() // the table draws its "As in my message" word for a TEXT model with no words
  })

  it('no message, or the customer\'s own table: "Choose the model…" as before (nothing is chosen for you)', () => {
    const noMessage = own(lineRowsOfDraft(kindsRecord({ custom: [wordless], request: { note: null } }).request, { toMessage: true }))
    expect([noMessage.model.kind, noMessage.model.value]).toEqual([null, ''])
    const portal = own(lineRowsOfDraft(withMessage()))
    expect([portal.model.kind, portal.model.value]).toEqual([null, ''])
  })

  it('a line with its own words keeps them (TEXT, its words), message or not', () => {
    const worded = own(lineRowsOfDraft(withMessage([describedLine({ seq: 2, description: 'Team jackets, black' })]), { toMessage: true }))
    expect(worded.model.kind).toBe('TEXT')
  })
})
