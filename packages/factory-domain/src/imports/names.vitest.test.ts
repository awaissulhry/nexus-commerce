import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mapHeaders, type MappableColumn } from './headers'

/** Every sheet the app reads: what it calls a column that is missing is a name it takes. */
interface Sheet {
  readonly key: string
  readonly columns: Readonly<Record<string, MappableColumn>>
}
const ROOT = join(import.meta.dirname, '..')
const files = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(folder, entry.name)) : entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [join(folder, entry.name)] : []))
const isSheet = (value: unknown): value is Sheet => typeof value === 'object' && value !== null && 'columns' in value && 'keyColumns' in value
const sheets = async (): Promise<Sheet[]> => {
  const found = new Set<Sheet>()
  for (const file of files(ROOT).filter((path) => /defineImporter\(/.test(readFileSync(path, 'utf8')) && !path.endsWith('importer-kit.ts'))) for (const value of Object.values((await import(file)) as Record<string, unknown>)) for (const one of Array.isArray(value) ? value : [value]) if (isSheet(one)) found.add(one)
  return [...found]
}

describe('the names of the columns of every sheet', () => {
  it('a column that is missing is named in Italian to an Italian, and the sheet is read once it has a column of that name', async () => {
    const all = await sheets()
    expect(all.length).toBeGreaterThan(20)
    for (const sheet of all) {
      const asked = mapHeaders(sheet.columns, []).issues.map((issue) => /\u00ab(.+)\u00bb/.exec(issue.words?.it ?? '')?.[1])
      const needed = Object.entries(sheet.columns).filter(([, column]) => column.required)
      expect(asked, sheet.key).toHaveLength(needed.length)
      expect(mapHeaders(sheet.columns, asked.map(String)).issues, sheet.key).toEqual([])
      for (const name of asked) expect(name, sheet.key).not.toMatch(/\b(code|type|colou?r|qty|pieces|location|name|date|price|quantity|size|style|order|customer|site)\b/i)
    }
  })

  it('a name that means a column only where no other does: the sheet that was read keeps being read the same way', () => {
    const columns = { style: { label: 'Style', aliases: ['codice'], otherwise: ['codice prodotto', 'prodotto'], required: true }, colour: { label: 'Colour', aliases: ['colore'] } }
    const read = (headers: string[], overrides = {}) => { const { columns: mapped, ignored, issues } = mapHeaders(columns, headers, overrides); return { style: mapped.filter((entry) => entry.column === 'style').map((entry) => entry.header), ignored: ignored.map((entry) => entry.header), issues: issues.length } }
    expect(read(['Prodotto', 'Colore'])).toEqual({ style: ['Prodotto'], ignored: [], issues: 0 })
    expect(read(['Prodotto', 'Codice', 'Colore'])).toEqual({ style: ['Codice'], ignored: ['Prodotto'], issues: 0 })
    expect(read(['Prodotto', 'Codice prodotto', 'Colore'])).toEqual({ style: ['Codice prodotto'], ignored: ['Prodotto'], issues: 0 })
    // What a person said about a header stands.
    expect(read(['Prodotto', 'Colore'], { Prodotto: null })).toEqual({ style: [], ignored: ['Prodotto'], issues: 1 })
    expect(read(['Prodotto', 'Nome'], { Nome: 'style' })).toEqual({ style: ['Nome'], ignored: ['Prodotto'], issues: 0 })
    expect(mapHeaders(columns, ['Prodotto', 'Colore']).columns.map((entry) => entry.index)).toEqual([0, 1])
  })
})
