import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { OwnHurtLines } from './view/OwnHurtLines'

/**
 * Who called for a person hurt reads on every page how their call stands, in each language of the floor. In Urdu a word of the floor may be two
 * lines (the word, and its short English under it): a part of a page, not a text. Joined into a text it reads "[object Object]".
 */
type Own = ComponentProps<typeof OwnHurtLines>['own'][number]
const NOBODY = { id: 'call-1', status: 'SENT', sentAt: new Date().toISOString(), place: 'Sewing', comers: [], heard: { at: 'FLOOR', now: false, names: [] } } as unknown as Own
const draw = (locale: 'en' | 'it' | 'ur', own: readonly Own[]) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale: locale === 'it' ? 'it' : 'en', messages: messagesFor(locale, [...FLOOR_NAMESPACES]) } as never, createElement(FloorWordsProvider, { locale } as never, createElement(OwnHurtLines, { own, onOpen: () => undefined }))))
const said = (locale: string) => (JSON.parse(readFileSync(new URL(`../../../messages/${locale}/floor-calls.json`, import.meta.url), 'utf8')) as { heard: { nobody: string } }).heard.nobody

describe('my own call for a person hurt, on every page', () => {
  it.each(['en', 'it', 'ur'] as const)('%s: that nobody has answered yet stands there in words', (locale) => {
    for (const own of [[NOBODY], [NOBODY, { ...NOBODY, id: 'call-2', place: 'Packing' }]]) {
      const html = draw(locale, own)
      expect(html).not.toContain('[object Object]')
      expect(html).toContain(said(locale).replaceAll("'", '&#x27;'))
      expect(html.includes('Sewing: ')).toBe(own.length > 1)
    }
  })

  it('no page of the floor joins its two-line words into a text', () => {
    const root = resolve(__dirname, '..')
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : []))
    const joined = files(root).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, at) => (/\$\{[^}]*\bfw\(/.test(line) || /\bfw\([^;]*\]\s*\.join\(/.test(line) ? [`${relative(root, file)}:${at + 1}`] : [])),
    )
    expect(joined).toEqual([])
  })
})
