import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { heldByNotice } from '../model'
import { designScreen } from './fixtures'
import { EnrolView } from './view/EnrolView'

/** The first day of a new factory: a tablet that has no station yet, and a company that has published no letter to its workers. */
const page = (id: string, locale: 'en' | 'it'): string => {
  const model = designScreen.cases.find((one) => one.id === id)!.model
  const drawn = renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor']) }, createElement(EnrolView, { model } as never)) }))
  return drawn.replaceAll('<!-- -->', '').replaceAll('&amp;', '&')
}

describe('a tablet with no station', () => {
  it('says that it has none yet, what it does until then, and what the office presses; it never calls itself the warehouse', () => {
    const en = page('binding-no-station', 'en')
    expect(en).toContain('It has no station yet: until then it works for the warehouse.')
    expect(en).toContain('Admin › Devices & printers › Palmare magazzino 1 › Station & mode')
    expect(en).not.toContain('· Warehouse')
    expect(page('binding-no-station', 'it')).toContain('Non ha ancora una postazione')
  })

  it('one that the office said stands at the warehouse says so, and asks for nothing', () => {
    for (const [locale, word, asks] of [['en', 'Warehouse', 'It has no station yet'], ['it', 'Magazzino', 'Non ha ancora una postazione']] as const) {
      expect(page('binding-warehouse', locale)).toContain(`>${word}<`)
      expect(page('binding-warehouse', locale)).not.toContain(asks)
    }
  })

  it('one with a station says what its station does, as before', () => {
    expect(page('binding', 'en')).toContain('Station tablet · Cutting')
    expect(page('binding', 'en')).not.toContain('It has no station yet')
  })
})

describe('scans held by the letter to the workers', () => {
  it('one rule says which sentence is true, and no page writes it by itself', () => {
    expect(heldByNotice({ blocksScans: true, due: true })).toBe('tile.held.notice')
    expect(heldByNotice({ blocksScans: true, due: false })).toBe('tile.held.noNotice')
    expect(heldByNotice({ blocksScans: false, due: true })).toBeNull()
    const root = fileURLToPath(new URL('..', import.meta.url))
    const files = (folder: string): string[] => readdirSync(folder).flatMap((name) => (statSync(join(folder, name)).isDirectory() ? files(join(folder, name)) : [join(folder, name)]))
    const own = files(root).filter((file) => file.endsWith('.tsx') && !file.includes('.test.') && /\(\s*'tile\.held\.notice'\s*\)/.test(readFileSync(file, 'utf8')))
    expect(own).toEqual([])
  })
})
