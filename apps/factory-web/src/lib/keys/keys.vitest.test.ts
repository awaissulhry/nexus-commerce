import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isMacOf, keyWords } from './model'

const SRC = join(__dirname, '../..')
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx$/.test(entry.name) && !/\.test\.|fixtures/.test(entry.name) ? [join(dir, entry.name)] : []))

describe('the keys of this machine', () => {
  it('a Mac keeps its signs; every other machine says Ctrl', () => {
    const words = ['⌘S salva.', '⌘⇧Z la rifà', 'Annulla (⇧⌘Z)', '⌘-clic: nuova scheda', '⌘ Invio invia', '⌘↵', '⌘', 'Salva']
    expect(words.map((text) => keyWords(text, true))).toEqual(words)
    expect(words.map((text) => keyWords(text, false))).toEqual(['Ctrl+S salva.', 'Ctrl+Shift+Z la rifà', 'Annulla (Ctrl+Shift+Z)', 'Ctrl-clic: nuova scheda', 'Ctrl Invio invia', 'Ctrl+↵', 'Ctrl', 'Salva'])
    expect([isMacOf('MacIntel'), isMacOf('iPad'), isMacOf('Win32'), isMacOf('Linux armv8l')]).toEqual([true, true, false, false])
  })
  it('no page draws the design system’s key itself: it would say ⌘ on every machine, and on a phone', () => {
    const raw = files(SRC).filter((file) => !file.endsWith('lib/keys/keys.tsx') && /import \{[^}]*\bKbd\b[^}]*\} from '@nexus\/ui/.test(readFileSync(file, 'utf8')))
    expect(raw.map((file) => relative(SRC, file))).toEqual([])
  })
  it('a list of keys goes through it too', () => {
    const raw = files(SRC).filter((file) => !file.endsWith('lib/keys/keys.tsx') && /<kbd[^>]*>\{|<(?:b|dt)>\{entry\.keys/.test(readFileSync(file, 'utf8')))
    expect(raw.map((file) => relative(SRC, file))).toEqual([])
  })
})
