import { describe, expect, it, vi } from 'vitest'
import { fieldHistorySelection } from './fieldHistorySelection'
import { fieldName } from './panes/HistoryPane'
import { fetchFieldHistory } from './useFieldHistory'

const scope = { kind: 'master' as const, marketplace: 'IT', locale: 'it', label: 'Shared · IT' }

describe('drawer field-history coordinate', () => {
  it('uses the widened column language with the cell’s canonical write field', () => {
    expect(fieldHistorySelection('title@de', 'title', scope)).toEqual({
      fieldKey: 'title',
      scope: { ...scope, locale: 'de' },
    })
  })

  it('strips the language suffix when an empty cell has no write field', () => {
    expect(fieldHistorySelection('bulletPoints@nl', undefined, scope)).toEqual({
      fieldKey: 'bulletPoints',
      scope: { ...scope, locale: 'nl' },
    })
  })

  it('keeps the selected scope locale for an ordinary column', () => {
    expect(fieldHistorySelection('sku', 'sku', scope)).toEqual({ fieldKey: 'sku', scope })
  })
})

describe('the history request', () => {
  const asked = async (at: Parameters<typeof fetchFieldHistory>[0]['scope']) => {
    const fetched = vi.fn(async (_url: string) => new Response(JSON.stringify({ entries: [] })))
    vi.stubGlobal('fetch', fetched)
    try { await fetchFieldHistory({ productId: 'p', fieldKey: 'brand', scope: at, rowId: 'p' }) } finally { vi.unstubAllGlobals() }
    return new URL(String(fetched.mock.calls[0][0]), 'http://x').searchParams
  }
  it('names no market for the shared product (its changes belong to every market), and one for a channel', async () => {
    expect((await asked(scope)).has('marketplace')).toBe(false)
    expect((await asked({ kind: 'channel', channel: 'EBAY', marketplace: 'IT', locale: 'it' })).get('marketplace')).toBe('IT')
  })
})

describe('a stored field by its column name', () => {
  const columns = [{ key: 'material', writeField: 'attr_material', label: 'Material' }, { key: 'description', writeField: 'description', label: 'Description' }]
  it('drops the language and the prefix', () => {
    expect(fieldName(columns, 'attr_material')).toBe('Material')
    expect(fieldName(columns, 'it.description')).toBe('Description')
    expect(fieldName(columns, 'attr_care_label')).toBe('care label')
  })
})
