'use client'

/** What wastes money in the chosen places. Only the wasting rows are read, but the count and the money are made by the page Negative targeting, so both pages say one number. */
import { useMemo } from 'react'
import type { Where } from '../_frame'
import { whereAsked } from '../_parts/whereAsked'
import { useWriteBlockOf } from '../_shell/WriteBlocked'
import { readRows } from '../rules-automation/negative-targeting/waste/wasteApi'
import { bySpend, fits, rowOf, stopHeld, wastedOf, type Row } from '../rules-automation/negative-targeting/waste/rows'
import type { RowsAnswer } from '../rules-automation/negative-targeting/waste/wasteTypes'
import { useOne, type One } from '../rules-automation/_searches/useOne'

export interface WasteNow {
  /** Amazon is in the choice: only Amazon tells the searches. */
  asked: boolean
  read: One<RowsAnswer & { cut: boolean }>
  /** The most expensive first; null while they are read the first time. */
  rows: Row[] | null
  money: string | null
  days: number
  waiting: number
  /** What one press can stop. */
  ready: Row[]
}
export function useWaste(where: Where, go: boolean): WasteNow {
  const { on, markets } = useMemo(() => whereAsked('amazon', where), [where]), one = markets?.length === 1 ? markets[0]! : 'all', some = markets && markets.length > 1 ? markets.join() : '', block = useWriteBlockOf()
  const asked = on && markets?.length !== 0, read = useOne(go && asked && where.list.state !== 'reading', one, () => readRows({ market: one, show: 'wasting' }))
  return useMemo(() => {
    const several = some ? some.split(',') : null, rows = read.a ? read.a.rows.filter((w) => !several || several.includes(w.market)).map((w) => rowOf(w, block([w.market]))).filter((r) => fits(r, 'wasting')).sort(bySpend) : null
    return { asked, read, rows, money: rows?.length ? wastedOf(rows) : null, days: read.a?.criteria.windowDays ?? 60, waiting: rows?.filter((r) => r.group === 'waiting').length ?? 0, ready: rows?.filter((r) => r.group === 'wasting' && !stopHeld(r)) ?? [] }
  }, [asked, read, some, block])
}
