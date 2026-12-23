import { describe, expect, it } from 'vitest'
import { onSide, WAITING_SIDES } from '../view-gates'
import { accountKindOf, accountWallOf, answersOutside } from './account'

describe("an organisation's own conversation", () => {
  it('is for who works with it: a customer, an adviser, a maker', () => {
    expect([['CUSTOMER'], ['BRAND', 'SUPPLIER'], ['CONSULTANT'], ['CUSTOMER', 'CONSULTANT', 'SUPPLIER'], ['SUPPLIER'], ['SUBCONTRACTOR'], ['CARRIER'], []].map((roles) => accountKindOf(roles))).toEqual(['CUSTOMER', 'CUSTOMER', 'ADVISER', 'ADVISER', 'MAKER', 'MAKER', null, null])
  })

  it('an adviser’s is behind the right to the accounting; no other has a wall of its own here', () => {
    expect([['CONSULTANT'], ['CONSULTANT', 'SUPPLIER'], ['CONSULTANT', 'CUSTOMER'], ['SUPPLIER']].map((roles) => accountWallOf(roles))).toEqual(['accounting.view', 'accounting.view', 'accounting.view', null])
  })

  it('an adviser that is a supplier or a customer too waits in one list only, with its own conversation; its orders wait where they did', () => {
    const roles = ['CONSULTANT', 'SUPPLIER', 'CUSTOMER']
    expect(WAITING_SIDES.filter((side) => onSide('Party', side, roles))).toEqual(['ADVISER'])
    expect(WAITING_SIDES.filter((side) => onSide('ChangeRequest', side, roles))).toEqual(['CUSTOMER', 'SUPPLIER'])
    expect(WAITING_SIDES.filter((side) => onSide('Party', side, ['SUPPLIER', 'CUSTOMER']))).toEqual(['CUSTOMER', 'SUPPLIER'])
  })

  it('a question from outside has somebody who answers it; a customer’s is asked in the chats', () => {
    expect(answersOutside('Party', ['CONSULTANT'])).toBe('accounting.export')
    expect(answersOutside('Party', ['SUBCONTRACTOR'])).toBe('purchasing.send')
    expect(answersOutside('SubcontractOrder', ['SUBCONTRACTOR'])).toBe('purchasing.send')
    expect(answersOutside('Party', ['CUSTOMER'])).toBeNull()
    expect(answersOutside('SalesOrder', ['CUSTOMER'])).toBeNull()
  })
})
