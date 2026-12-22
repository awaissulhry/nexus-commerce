import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api/errors'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { labelProblems, labelsHref, mayMakeLabel, STANDARD_LABEL_NS } from './model'
import { StandardLabelView, type StandardLabelModel } from './view/StandardLabelView'

/** "Make the standard label": who gets the button, and what is said when a fact of the product is missing. */
const refused = (kind: 'conflict' | 'forbidden' | 'invalid', paths: readonly string[] = []) => new ApiError(kind, 409, 'invalid_state', 'The label cannot be made yet.', null, paths.map((path) => ({ path, message: path })))

describe('the standard label of a product', () => {
  it('names what is missing, each thing once', () => {
    expect(labelProblems(refused('conflict', ['makerName', 'makerAddress']))).toEqual(['makerName'])
    expect(labelProblems(refused('conflict', ['makerAddress', 'style/ppeClass']))).toEqual(['makerAddress', 'ppeClass'])
    expect(labelProblems(refused('conflict', ['composition/0/fibres']))).toEqual(['other'])
    expect(labelProblems(refused('conflict'))).toEqual(['started'])
    expect(labelProblems(refused('forbidden'))).toEqual(['forbidden'])
    expect(labelProblems(new Error('no answer'))).toEqual(['failed'])
  })

  const view = (extra: Partial<StandardLabelModel>, locale: 'en' | 'it' = 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [STANDARD_LABEL_NS]) }, createElement(StandardLabelView, { model: { may: true, busy: false, problems: [], href: labelsHref('/w/SEED', 'style-1'), ...extra }, onMake: () => undefined })))

  it('is one button for who keeps the labels; anybody else reads who makes it', () => {
    expect([mayMakeLabel(['compliance.labels.manage']), mayMakeLabel(['quality.garments.release'])]).toEqual([true, false])
    expect(view({})).toContain('Make the standard label')
    expect(view({}, 'it')).toContain('Crea l&#x27;etichetta standard')
    expect(view({ may: false })).not.toContain('<button')
    expect(view({ may: false })).toContain('Who keeps the labels makes it')
  })

  it('a label that cannot be made says why, with the way to its page', () => {
    const html = view({ problems: ['makerAddress'] })
    expect(html).toContain('The maker&#x27;s address is missing')
    expect(html).toContain('href="/w/SEED/compliance/labels?new=1&amp;style=style-1"')
  })
})
