import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GRID_LOCALE_TEXT, selectAllWords } from '@nexus/ui/grid/locale'
import { gridTextFor, useGridWords } from './grid-parts'
import { messagesFor } from './messages'
import { I18nProvider } from './provider'

describe('the grid speaks the language of the page', () => {
  it('in English it says what the design system says, for each reach of the tick over the list', () => {
    for (const reach of ['all', 'filtered', 'currentPage'] as const) {
      const said = gridTextFor('en', 'office', reach)
      expect(said).toMatchObject({ ...GRID_LOCALE_TEXT, ...selectAllWords({ selectAll: reach }) })
    }
  })

  it('in Italian no word of it is English, in the office and outside', () => {
    for (const reader of ['office', 'outside'] as const)
      for (const reach of ['all', 'filtered', 'currentPage'] as const) {
        const [english, italian] = [gridTextFor('en', reader, reach), gridTextFor('it', reader, reach)]
        expect(Object.keys(italian).sort()).toEqual(Object.keys(english).sort())
        expect(Object.keys(italian).filter((key) => italian[key] === english[key])).toEqual([])
      }
  })

  it('an empty table says so in the language of the page, unless the page has its own word', () => {
    const says = (locale: 'en' | 'it', props: Parameters<typeof useGridWords>[0]) => {
      const Table = () => createElement('p', null, (useGridWords(props).noRowsOverlayComponentParams as { title: string }).title)
      return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['ds-words']), children: createElement(Table) }))
    }
    expect([says('it', {}), says('en', {})]).toEqual(['<p>Niente qui</p>', '<p>Nothing here</p>'])
    expect(says('it', { localeText: { noRowsToShow: 'Nessuna riga' } })).toBe('<p>Nessuna riga</p>')
    expect(says('it', { noRowsOverlayComponentParams: { title: 'Ancora nessuna taglia' } })).toBe('<p>Ancora nessuna taglia</p>')
  })

  it('every table of the app takes the grid from `#table`, which gives it these words, and the tick of the loaded rows from here', () => {
    const src = fileURLToPath(new URL('../../', import.meta.url))
    const taken = (path: string) => /import \{[^}]*\b(?<!type )(?:NexusGrid|LoadedRowsSelectionHeader)\b[^}]*\} from '@nexus\/ui\/grid'/.test(readFileSync(join(src, path), 'utf8'))
    const own = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => /\.tsx?$/.test(path) && !/\.test\.|^lib\/design\/|^app\/design/.test(path.replaceAll('\\', '/')) && taken(path))
    expect(own.sort()).toEqual(['lib/i18n/grid-parts.tsx', 'lib/table/table.direct.tsx'])
    for (const table of ['table.tsx', 'table.direct.tsx']) expect(readFileSync(join(src, 'lib/table', table), 'utf8')).toMatch(/NexusGrid<T> \{\.\.\.props\} \{\.\.\.(?:words|useGridWords\(props\))\} \/>/)
  })
})
