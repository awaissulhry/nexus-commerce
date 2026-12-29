import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { copilotOnPage } from './copilotPages'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

it('is on every page of the people who work here, the studio too, and on no page of a buyer or a supplier', () => {
  for (const page of ['/', '/products', '/products/p1/edit/studio', '/fulfillment/returns', '/r2']) expect(copilotOnPage(page), page).toBe(true)
  for (const page of ['/track/123', '/unsubscribed', '/login', '/po/ack/x', '/r/x/positive']) expect(copilotOnPage(page), page).toBe(false)
})
it('one button: the top bar has it, and the floating one stands only where there is no top bar', () => {
  expect(read('../app/_shared/AppTopBar.tsx')).toContain('OPEN_COPILOT_EVENT')
  expect(read('./AiCopilot.tsx')).toContain('{!open && !inTopBar && (')
})
