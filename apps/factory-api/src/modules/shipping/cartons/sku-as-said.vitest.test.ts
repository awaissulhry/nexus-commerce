import { describe, expect, it } from 'vitest'
import type { CommandTx } from '../../../core/command'
import { pieceNamed } from './garments'

/** Two garments that a careless question would mix up: colour 39 in size 42, and the size "39-42" kept as 39_42. */
const VARIANTS = [
  { sku: 'SOCK-39_42', size: '39_42' },
  { sku: 'SOCK-39-42', size: '42' },
  { sku: 'SOCK-BLK-43_46', size: '43_46' },
]
const garment = { colourway: { id: 'c', code: 'BLK', style: { id: 's', code: 'SOCK' } } }
type Asked = { where: { sku?: { in: string[] }; OR?: { sku?: { in: string[] } }[] } }
const tx = {
  garmentSerial: { findFirst: async () => null },
  bundle: { findFirst: async () => null },
  workOrder: { findMany: async () => [] },
  variant: {
    findFirst: async ({ where }: Asked) => {
      const skus = [...(where.sku?.in ?? []), ...(where.OR ?? []).flatMap((part) => part.sku?.in ?? [])]
      const found = VARIANTS.find((row) => skus.includes(row.sku))
      return found ? { ...garment, size: found.size } : null
    },
  },
} as unknown as CommandTx
const sizeOf = async (code: string) => {
  const piece = await pieceNamed(tx, [code], null, [])
  return piece?.kind === 'SKU' ? piece.size : null
}

describe('a scanned SKU', () => {
  it('names the garment that has exactly it, whatever order the rows come in', async () => {
    expect([await sizeOf('SOCK-39-42'), await sizeOf('SOCK-39_42')]).toEqual(['42', '39_42'])
  })
  it('with its size as the shop writes it is found too, when nothing has it exactly', async () => {
    expect([await sizeOf('SOCK-BLK-43-46'), await sizeOf('SOCK-BLK-43/46'), await sizeOf('SOCK-BLK-43-47')]).toEqual(['43_46', '43_46', null])
  })
})
