import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider, useT } from '../../../lib/i18n/provider'
import { EmergencyLine, type EmergencyModel } from './view/IncidentParts'

/** Every step of an accident report keeps the emergency number, and one press rings it. */

function Line({ number, injury }: { readonly number: string | null; readonly injury: boolean }) {
  return createElement(EmergencyLine, { model: { number, firstAiders: null } as unknown as EmergencyModel, t: useT('floor-incident'), injury })
}
const draw = (number: string | null, injury = true) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-incident', 'floor-tasks']) }, createElement(Line, { number, injury })))

describe('the emergency number on a step of the report', () => {
  it('is a link that rings, with the whole sentence in it', () => {
    expect(draw('112')).toMatch(/<a class="fw-emergency-line" href="tel:112">/)
    expect(draw('112')).toMatch(/112[^<]*<\/span><\/a>/)
    expect(draw('112', false)).toContain('href="tel:112"')
  })
  it('a site whose number is not known says to call the ambulance, and rings nothing', () => {
    expect(draw(null)).not.toContain('href')
    expect(draw(null)).toContain('ambulance')
  })
})
