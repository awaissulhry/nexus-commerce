import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { readPapers, type Papers } from '../papers-needed/api'
import type { ShipmentLine } from './model'

/** The boxes that wait for the driver, whose papers are looked at: their delivery note is there. The first ones only, as many as one looks at. */
export const LOOKED_AT = 24
export const toLookAt = (rows: readonly Pick<ShipmentLine, 'id' | 'version' | 'status' | 'paper' | 'held'>[]): readonly { readonly id: string; readonly version: number }[] =>
  rows.filter((row) => row.status === 'PACKED' && row.paper !== 'MISSING' && !row.held).slice(0, LOOKED_AT).map(({ id, version }) => ({ id, version }))

/** How many papers stop it now. One that may be passed with a reason is asked at the press. */
export const stopsOf = (papers: Pick<Papers, 'papers'>): number => papers.papers.filter((paper) => paper.stops && paper.passable !== true).length

/** The boxes whose number is asked again when a paper may have been filed, which moves no version of the box: those that lack one. */
export const toReadAgain = (lacks: ReadonlyMap<string, number>): string[] => [...lacks].filter(([, stops]) => stops > 0).map(([id]) => id)
/** What may bring a missing paper: Quality files it, or the certificate behind it changes. */
export const bringsPaper = (type: string): boolean => type.startsWith('style.compliance_document') || type.startsWith('certificate.')

/**
 * How many papers of the law each packed box can not leave without, known before the press. Read after the list is drawn, one after the other; a box
 * whose papers could not be read says nothing, and the press asks as ever. `again`: look anew at those that lack one; so does a page that gets the
 * focus back, for not everybody is told when Quality files a paper.
 */
export function useLacks(api: ApiClient, rows: readonly ShipmentLine[]): { readonly lacks: ReadonlyMap<string, number>; readonly again: () => void } {
  const [lacks, setLacks] = useState<ReadonlyMap<string, number>>(new Map())
  const [turn, setTurn] = useState(0)
  const read = useRef(new Map<string, number>())
  const known = useRef(lacks)
  known.current = lacks
  const again = useCallback(() => {
    const ids = toReadAgain(known.current)
    if (ids.length === 0) return
    ids.forEach((id) => read.current.delete(id))
    setTurn((now) => now + 1)
  }, [])
  useEffect(() => {
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [again])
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
  }, [api, stamp, turn])
  return { lacks, again }
}
