import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { RECEIPT_STOPS, receiptAskedAgain, type ReceiptStop } from '@nexus/factory-domain/inventory/receipts/released'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { postProblem, WORDS_NS } from './model'
import type { HeldModel } from './use-held-receipt'
import { HeldBanner } from './view/HeldBanner'

/** Goods that have their yes and could not be posted: the receipt says that they are not in stock, why, and what to do. */
const draw = (stop: ReceiptStop, locale: (typeof LOCALES)[number] = 'en', words = 'No room.') =>
  renderToStaticMarkup(
    createElement(I18nProvider, { locale, messages: messagesFor(locale, [WORDS_NS, 'buying']) }, createElement(HeldBanner, { model: { state: 'released', receipt: { number: 'GR-1', status: 'OPEN', lines: [], stopped: { stop, words, byItself: receiptAskedAgain(stop) } }, busy: false, problem: null, done: null, actionHeld: null, dialog: null } as unknown as HeldModel })),
  )

it('says why, in both languages, for every stop', () => {
  for (const locale of LOCALES) for (const stop of RECEIPT_STOPS) expect(draw(stop, locale), `${locale} ${stop}`).not.toContain('held.stop')
  expect(draw('MONTH')).toContain('not in stock yet')
  expect(draw('MONTH')).not.toContain('posted by itself')
  expect(draw('RIGHT')).toContain('posted by itself')
  expect(draw('OTHER', 'it')).toContain('No room.')
})
it('what stays closed or came twice can be cancelled there', () => {
  expect(draw('ORDER')).toContain('Cancel this receipt')
  expect(draw('MORE_CAME')).toContain('stand in stock twice')
  expect(draw('RIGHT')).not.toContain('Cancel this receipt')
})
it('a refused press says what stops it, not that a yes was refused', () => {
  const refused = (code: string, kind: 'conflict' | 'invalid', path?: string) => postProblem(new ApiError(kind, 409, code, 'The service’s words.', null, path ? [{ path, message: 'x' }] : []))
  expect(refused('conflict', 'conflict', 'moves/0/occurredAt').key).toBe('held.problem.MONTH')
  expect(refused('validation_failed', 'invalid', 'body/locationId').key).toBe('held.problem.PLACE')
  expect(refused('conflict', 'conflict', 'lines/1/moreCame').key).toBe('held.problem.MORE_CAME')
  expect(refused('conflict', 'conflict', 'body/moves/0/occurredAt').key).toBe('held.problem.MONTH')
  expect(refused('conflict', 'conflict')).toEqual({ key: 'held.problem.OTHER', reload: true, words: 'The service’s words.' })
  expect(refused('conflict', 'conflict', 'lines/1/held').key).toBe('held.problem.held')
  expect(refused('invalid_state', 'conflict').key).toBe('held.problem.state')
})
