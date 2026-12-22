import { describe, expect, it } from 'vitest'
import type { CommandTx } from '../../../core/command'
import { readBench } from './store'

/** The bench is read in several questions. A colleague's scan that lands between two of them must not give a box with a piece that is on no line. */

const line = (id: string, parcelId: string | null) => ({ id, parcelId, size: '50', workOrderSize: { workOrder: { style: { code: 'SEED' } }, colourway: { code: 'BLK' } } })

/** A shipment whose scan number `n` lands after the lines were read, for the first `writes` readings. */
function shipmentWithScans(writes: number) {
  let version = 1
  let readings = 0
  const lines = () => Array.from({ length: version }, (_, n) => line(`line-${n}`, n === 0 ? null : 'box'))
  const db = {
    shipment: { findUnique: async () => ({ version }) },
    shipmentLine: {
      findMany: async () => {
        const answer = lines()
        readings += 1
        if (readings <= writes) version += 1
        return answer
      },
    },
    parcel: { findMany: async () => [{ id: 'box' }] },
    parcelLine: { findMany: async () => lines().slice(1).map((entry, n) => ({ id: `content-${n}`, shipmentLineId: entry.id, parcelId: 'box', quantity: 1 })) },
  }
  return { db: db as unknown as CommandTx, readings: () => readings }
}

const fits = (bench: Awaited<ReturnType<typeof readBench>>) => bench.contents.every((content) => bench.lines.some((entry) => entry.id === content.shipmentLineId))

describe('readBench', () => {
  it('nobody writes: read once', async () => {
    const quiet = shipmentWithScans(0)
    expect(fits(await readBench(quiet.db, 's'))).toBe(true)
    expect(quiet.readings()).toBe(1)
  })
  it('a scan lands in the middle: read again, and the piece is in the answer', async () => {
    const busy = shipmentWithScans(1)
    const bench = await readBench(busy.db, 's')
    expect(fits(bench)).toBe(true)
    expect(bench.contents).toHaveLength(1)
    expect(busy.readings()).toBe(2)
  })
  it('scans that never stop: an answer that fits together, not an error', async () => {
    const storm = shipmentWithScans(99)
    expect(fits(await readBench(storm.db, 's'))).toBe(true)
    expect(storm.readings()).toBe(4)
  })
})
