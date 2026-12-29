import { expect, it } from 'vitest'
import { firstPageFor } from './firstPage'

it('leads a person without the right for Today to the first page of the menu they may open', () => {
  const role = (...rights: string[]) => (permission: string) => rights.includes(permission)
  expect(firstPageFor(role('pages.fulfillment', 'pages.orders'))).toBe('/fulfillment/stock')
  expect(firstPageFor(role('pages.orders'))).toBe('/orders')
  expect(firstPageFor(role('pages.insights'))).toBe('/insights')
  // No page at all: the page says so, and nothing goes round in circles.
  expect(firstPageFor(role())).toBeNull()
})
