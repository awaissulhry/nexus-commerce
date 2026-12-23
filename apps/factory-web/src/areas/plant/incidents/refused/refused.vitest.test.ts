import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { openAddress } from '../../../home/notifications/model'
import { record } from '../_demo/fixtures'
import { cancelHeld, closeHeld } from '../model'
import type { RefusedReport } from './api'
import { RefusedOpenedView, RefusedView } from './RefusedView'

/** The reports that were refused on their way from the floor. Every name is made up. */

const one: RefusedReport = { id: 'r1', companyId: 'c', site: { id: 's', code: 'A1', name: 'Made-up plant' }, kind: 'INJURY', sentAt: '2026-12-01T08:00:00.000Z', hurt: true, fromOwnPhone: true, thrownAway: true, canReport: true }
const draw = <Props extends object>(locale: 'en' | 'it', node: ComponentType<Props>, props: Props) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['plant-incidents', 'plant', 'shell']) }, createElement(node, props)))

describe('a report that did not arrive', () => {
  it('waits above the list with the one press that makes it, a way to read it and a way to say why not; no name', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw(locale, RefusedView, { model: { reports: [one], more: false, busy: null, problem: null } })
      expect(html).toContain('Made-up plant')
      expect(html).not.toMatch(/refused\.|hurtCall\.|what\.|kind\./)
    }
    const html = draw('en', RefusedView, { model: { reports: [one, { ...one, id: 'r2', hurt: false, thrownAway: false, canReport: false, fromOwnPhone: false }], more: false, busy: null, problem: null } })
    expect(html).toContain('2 reports from the floor did not arrive')
    expect(html.match(/Make the report/g)).toHaveLength(1)
    expect(html.match(/Read it</g)).toHaveLength(2)
    expect(html).toContain('From an own phone')
    expect(html).toContain('Thrown off the device')
    expect(draw('en', RefusedView, { model: { reports: [], more: false, busy: null, problem: null } })).toBe('')
  })

  it('opened it says who sent it, who was hurt, where, and why it was not taken', () => {
    const value = { id: 'r1', kind: 'INJURY' as const, sentAt: one.sentAt, sender: 'Made-up Ada', where: 'Made-up yard', what: 'Made-up words', people: [{ name: 'A colleague', unnamed: true, fromOutside: false, involvement: 'INJURED' as const }, { name: 'Made-up driver', unnamed: false, fromOutside: true, involvement: 'INVOLVED' as const }], why: 'Made-up reason' }
    const html = draw('en', RefusedOpenedView, { opened: { state: 'open', value } })
    for (const words of ['Made-up Ada', 'Made-up yard', 'Made-up words', 'A colleague, not named yet', 'from outside', 'Made-up reason']) expect(html).toContain(words)
  })

  it('its bell leads to the page where it waits', () => {
    expect(openAddress({ anchor: 'refused-report:r1', record: { type: 'FloorRefusedAction', id: 'r1', label: 'Made-up plant' }, companyId: 'c' } as never, new Set(['/plant/incidents', '/production/calls']))).toBe('/plant/incidents')
  })

  it('an accident with somebody hurt who is not named cannot be closed; a report made by mistake can be cancelled all the same', () => {
    const free = record({ severity: 'FIRST_AID', actions: [], inail: { ...record().inail, deadlines: [] } })
    expect(closeHeld(free)).toBeNull()
    const unnamed = { ...free, people: { ...free.people, unnamed: 1 } }
    expect(closeHeld(unnamed)).toBe('refusal.PERSON_NOT_NAMED')
    expect(cancelHeld(unnamed)).toBeNull()
  })
})
