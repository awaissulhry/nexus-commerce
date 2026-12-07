import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../i18n/provider'
import { messagesFor } from '../i18n/messages'
import { textOf } from '../record-thread/parts/testing'
import { SendDesignDoor } from '../../areas/sales/orders/record/view/overview/FlowParts'

// gh-s1-mail-links (BUILD-C's catch on #2885): the office layouts load ONLY `shell`; each screen names its own catalogues. The link box
// brings its own ('link-once'), so a caller drawn as the office draws it shows words, never the raw keys "label", "said", "copy".
// (The design index and the usual test render load every catalogue — that is how the raw keys hid.)
describe('LinkOnce on an office page (only the shell catalogue loaded)', () => {
  it('the order page’s design door with a link once: its words, no raw key (en + it)', () => {
    const door = createElement(SendDesignDoor, { design: { state: 'WAITS', may: true, held: null, busy: false, problem: null, linkOnce: 'https://example.test/approve/abc' } })
    const en = textOf(renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, door)))
    expect(en).toContain('Not sent by e-mail: this company has no sending address yet.')
    expect(en).toContain('Copy the link')
    for (const raw of ['label', 'said', 'copy', 'link-once.']) expect(en.split(/\s+/), raw).not.toContain(raw)
    const it = textOf(renderToStaticMarkup(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['shell']) }, door)))
    expect(it).not.toMatch(/\b(label|said|copy)\b/)
    expect(renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, door))).toContain('aria-label="The link"')
  })
})
