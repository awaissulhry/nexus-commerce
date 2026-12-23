import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { previewSchema, type PrintPreview } from './api'
import { designScreen } from './fixtures'
import { NO_ANSWERS, startBodyOf } from './asks'
import { PrintStartReady, type PrintStartViewModel } from './view/PrintStartView'

/** An order without a team goes to its site's only team when its work is printed and started: the window says so before the press. */

const caseOf = (id: string) => designScreen.cases.find((entry) => entry.id === id)!.model as PrintStartViewModel
const draw = (id: string, locale: 'en' | 'it' = 'en'): string => {
  const model = caseOf(id)
  const props = { locale, messages: messagesFor(locale, ['print-start', 'shipments']), children: createElement(PrintStartReady, { preview: model.preview!, model }) }
  return renderToString(createElement(I18nProvider, props)).replace(/<!-- -->/g, '')
}

describe('the one team an order goes to at the print', () => {
  it('is named before the press, with one press to leave the order without a team', () => {
    expect(draw('only-team')).toContain('This order has no team yet: it goes to Team Noor.')
    expect(draw('only-team')).toContain('Leave it without a team')
    expect(draw('only-team', 'it')).toContain('va a Team Noor')
    const left = draw('only-team-left')
    expect(left).toContain('The order stays without a team.')
    expect(left).toContain('Give it to Team Noor')
    expect(left).not.toContain('it goes to Team Noor')
    // An order with a team, or a site with several: nothing is said, and an older server says nothing.
    expect(draw('ready')).not.toContain('Team Noor')
    expect(previewSchema.parse({ ...caseOf('ready').preview! }).onlyTeam).toBeUndefined()
  })

  it('the start sends the no, and only a no', () => {
    const preview = caseOf('only-team').preview as PrintPreview
    expect(startBodyOf(preview, NO_ANSWERS)).toEqual({ version: preview.version })
    expect(startBodyOf(preview, NO_ANSWERS, true)).toEqual({ version: preview.version, noTeam: true })
    const short = { ...(caseOf('warn').preview as PrintPreview), onlyTeam: preview.onlyTeam }
    expect(startBodyOf(short, { ...NO_ANSWERS, ticks: { MATERIAL: true } }, true)).toEqual({ version: short.version, noTeam: true, override: { reason: '', codes: ['MATERIAL'], ticked: ['MATERIAL'] } })
    // No team was named: there is nothing to say no to.
    expect(startBodyOf({ ...preview, onlyTeam: null }, NO_ANSWERS, true)).toEqual({ version: preview.version })
  })
})

describe('a prepared work order that makes another order too', () => {
  it('is named before the press, in one line; else nothing is said', () => {
    expect(draw('divided')).toContain('WO-2026-00012 also makes another order. Only this order starts; the other one stays prepared.')
    expect(draw('divided', 'it')).toContain('WO-2026-00012 fa anche un altro ordine.')
    expect(draw('ready')).not.toContain('also makes another order')
  })
})
