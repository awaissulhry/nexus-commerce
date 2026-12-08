import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FLOOR_NAMESPACES } from '../../floor/tasks/routes'
import { URDU } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { useCellWords } from '../order-cells/words'
import { usePictureWords } from '../record-picture/words'
import { useWindowWords } from '../window-shell/words'
import { FloorWordsProvider } from './provider'
import { urduWordsFor } from './urdu-words'

/**
 * owr-a-gh-floor-words-3 (glitch hunt, the Urdu walk's named shared words; lead 43): the shared parts' own words — the window frame
 * (Cancel, Close, Do it anyway?), the record picture, the order cells' life words — on the floor in Urdu are Urdu; the office and an
 * Italian or English floor read them as before.
 */

describe('owr-a-gh-floor-words-3: shared words on the floor in Urdu', () => {
  it('the three are floor catalogues with every key in Urdu', () => {
    for (const ns of ['window-shell', 'record-picture', 'order-life']) {
      expect(FLOOR_NAMESPACES).toContain(ns)
      expect(Object.keys(URDU[ns] ?? {}).length, ns).toBeGreaterThan(0)
    }
    expect(urduWordsFor('window-shell')('override.title')).toBe(URDU['window-shell']!['override.title'])
    expect(urduWordsFor('order-life')('note.PARTLY_SHIPPED', { shipped: 2, total: 5 })).toContain('5')
  })

  it('the readers say Urdu on an Urdu floor, English on an English floor, Italian in the office', () => {
    function Says(): ReactElement {
      const frame = useWindowWords()
      const picture = usePictureWords()
      const cells = useCellWords()
      return createElement('p', null, [frame('close'), picture('none'), cells.life('life.IN_PRODUCTION')].join(' | '))
    }
    const floor = (spoken: 'ur' | 'en'): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, createElement(FloorWordsProvider, { locale: spoken }, createElement(Says))))
    const urdu = floor('ur')
    expect(urdu).toContain(URDU['window-shell']!.close!)
    expect(urdu).toContain(URDU['record-picture']!.none!)
    expect(urdu).toContain(URDU['order-life']!['life.IN_PRODUCTION']!)
    expect(floor('en')).toContain('Close | No picture yet | In production')
    expect(renderToString(createElement(I18nProvider, { locale: 'it', messages: {} }, createElement(Says)))).not.toMatch(/[\u0600-\u06FF]/)
  })
})
