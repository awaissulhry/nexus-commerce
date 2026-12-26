import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Excel ends every copy with a line end; the grid read it as one more row and emptied the cell under the pasted block. So every
 * table that takes a paste says `suppressLastEmptyLineOnPaste`, and one that reads the block itself reads it through
 * `withoutClipboardEnd` (its header says why). A table takes a paste when it edits its own cells.
 */
const APP = fileURLToPath(new URL('../../', import.meta.url))
const NOT_HERE = /marketing\/(ads|advertising)\/|settings\/advertising\/|^design(-system)?\/|^proto\/|\.test\.tsx?$/
const code = (file: string) => readFileSync(`${APP}${file}`, 'utf8')
const takesPaste = (src: string) => /\{\.\.\.SHEET_GRID_OPTIONS\}|\bcellSelection=|\bprocessDataFromClipboard[:=]/.test(src)
  || (/<NexusGrid/.test(src) && /\beditable: (true|\(|p\b)/.test(src))
const tables = readdirSync(APP, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx') && !NOT_HERE.test(f) && takesPaste(code(f)))
  .sort()

const STUDIO = 'products/[id]/edit/_studio'

describe('every table that takes a paste', () => {
  it('is known here by name', () => {
    expect(tables).toEqual([
      'bulk-operations/_sheet/useCatalogueChannelAdapter.tsx',
      'bulk-operations/_sheet/useCatalogueSheetAdapter.tsx',
      'channels/mapping/MappingClient.tsx',
      `${STUDIO}/matrix/MatrixSurface.tsx`,
      `${STUDIO}/sheet/channel/useChannelSheetAdapter.tsx`,
      `${STUDIO}/sheet/master/useMasterSheetAdapter.tsx`,
      `${STUDIO}/variants/channel/ChannelProjection.tsx`,
      `${STUDIO}/variants/family/FamilyVariants.tsx`,
      'products/_sheet/MasterSheet.tsx',
      'products/next/InventoryGrid.tsx',
    ])
  })

  it('🔴 does not empty the cell under a block copied from Excel', () => {
    expect(tables.filter((f) => !/^\s+suppressLastEmptyLineOnPaste(: true,)?$/m.test(code(f)))).toEqual([])
  })

  it('🔴 reads the block without its line end when it reads the block itself', () => {
    expect(tables.filter((f) => /\bprocessDataFromClipboard[:=]/.test(code(f)) && !/withoutClipboardEnd\(/.test(code(f)))).toEqual([])
  })
})
