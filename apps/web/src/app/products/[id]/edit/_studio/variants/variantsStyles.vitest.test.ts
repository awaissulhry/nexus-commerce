/**
 * Every class of the Variants page's own family (`nds-vp-*`, `nds-vt-*`) that a component here draws has its rule in a
 * stylesheet a component HERE imports. Each studio tab is its own chunk, so a rule in another tab's stylesheet is absent
 * when this page is opened first: the mapped-value cell drew its value above the row line that way.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = dirname(fileURLToPath(import.meta.url))
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '')

const components = files(HERE).filter(file => file.endsWith('.tsx'))
const sources = components.map(file => ({ file, text: withoutComments(readFileSync(file, 'utf8')) }))
const styles = sources.flatMap(({ file, text }) => [...text.matchAll(/import '([^']+\.css)'/g)].map(match => resolve(dirname(file), match[1])))
const rules = new Set(styles.flatMap(file => [...withoutComments(readFileSync(file, 'utf8')).matchAll(/\.([a-zA-Z][\w-]*)/g)].map(match => match[1])))
const drawn = [...new Set(sources.flatMap(({ text }) => [...text.matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\})/g)]
  .flatMap(match => (match[1] ?? match[2]).split(/[\s${}?:']+/))))]

describe('the Variants page loads the rules it draws with', () => {
  it('has a rule for the mapped-value cell in its own stylesheet', () => {
    expect(rules).toContain('nds-vp-value')
    expect(rules).toContain('nds-vp-value-text')
  })
  it('draws no class that only another tab styles', () => {
    expect(drawn.filter(name => /^nds-(cascade|alias|channel)/.test(name))).toEqual([])
  })
})
