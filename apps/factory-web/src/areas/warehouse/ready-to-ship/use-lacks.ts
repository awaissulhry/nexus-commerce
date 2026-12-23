import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { readPapers, type Papers } from '../papers-needed/api'
import type { ShipmentLine } from './model'

/** The boxes that wait for the driver, whose papers are looked at: their delivery note is there. The first ones only, as many as one looks at. */
export const LOOKED_AT = 24
export const toLookAt = (rows: readonly Pick<ShipmentLine, 'id' | 'version' | 'status' | 'paper' | 'held'>[]): readonly { readonly id: string; readonly version: number }[] =>
  rows.filter((row) => row.status === 'PACKED' && row.paper !== 'MISSING' && !row.held).slice(0, LOOKED_AT).map(({ id, version }) => ({ id, version }))

/** How many papers stop it now. One that may be passed with a reason is asked at the press. */
export const stopsOf = (papers: Pick<Papers, 'papers'>): number => papers.papers.filter((paper) => paper.stops && paper.passable !== true).length

/**
 * How many papers of the law each packed box can not leave without, known before the press. Read after the list is drawn, one after the other; a box
 * whose papers could not be read says nothing, and the press asks as ever.
 */
export function useLacks(api: ApiClient, rows: readonly ShipmentLine[]): ReadonlyMap<string, number> {
  const [lacks, setLacks] = useState<ReadonlyMap<string, number>>(new Map())
  const read = useRef(new Map<string, number>())
  const wanted = toLookAt(rows)
  const stamp = wanted.map((row) => `${row.id}:${row.version}`).join()
  useEffect(() => {
    let live = true
    const run = async () => {
      for (const { id, version } of wanted) {
        if (!live) return
        if (read.current.get(id) === version) continue
        const stops = await readPapers(api, id).then(stopsOf, () => null)
        if (stops === null || !live) continue
        read.current.set(id, version)
        setLacks((now) => new Map(now).set(id, stops))
      }
    }
    void run()
    return () => {
      live = false
    }
    // The rows by what decides it: which boxes, in which version.
  }, [api, stamp])
  return lacks
}
