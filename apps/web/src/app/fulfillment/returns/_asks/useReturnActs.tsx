'use client'

/**
 * What a press on a return does, for every place that shows one: To do, All returns, the window, the order window and the station. One
 * hook, one set of questions, so a return is paid, answered and swapped in the same way everywhere.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import type { ReturnRow } from '@nexus/shared/returns'
import { useRouter } from '@/lib/workspaces/navigation'
import { returnsHref, stationAddress } from '../_lib/returnsRoutes'
import { Approve, Decline } from './Answer'
import type { AskKind, AskProps } from './ask'
import { Compare } from './Compare'
import { FindOrder, FindParcel } from './Find'
import { Many, type ManyAct } from './Many'
import { NewReturn } from './NewReturn'
import { Pay } from './Pay'
import { ClaimAsk, CloseAsk, LabelAsk, PostedAsk } from './Small'
import { Swap } from './Swap'
import { SwapAsks } from './SwapAsks'

const WINDOWS: Record<AskKind, (props: AskProps & { about?: string }) => ReactNode> = {
  pay: Pay, answer: Approve, approve: Approve, decline: Decline, swap: Swap, swap_asks: SwapAsks, compare: Compare, find_parcel: FindParcel, find_order: FindOrder, label: LabelAsk, claim: ClaimAsk, close: CloseAsk, posted: PostedAsk,
}
export interface ReturnActs {
  /** The one button of a row. */
  press: (row: ReturnRow) => void
  ask: (kind: AskKind, row: ReturnRow, about?: string) => void
  station: (row: Pick<ReturnRow, 'id'>) => void
  many: (act: ManyAct, rows: readonly ReturnRow[], onDone: () => void) => void
  make: (orderId?: string | null) => void
  windows: ReactNode
}
/** `onMade`: a new return stands; the page opens it. */
export function useReturnActs({ onMade }: { onMade: (returnId: string) => void }): ReturnActs {
  const router = useRouter()
  const [open, setOpen] = useState<{ kind: AskKind; row: ReturnRow; about?: string } | null>(null)
  const [many, setMany] = useState<{ act: ManyAct; rows: readonly ReturnRow[]; onDone: () => void } | null>(null)
  const [make, setMake] = useState<{ orderId: string | null } | null>(null)
  const station = useCallback((row: Pick<ReturnRow, 'id'>) => router.push(stationAddress(row.id)), [router])
  const acts = useMemo(() => ({
    station,
    ask: (kind: AskKind, row: ReturnRow, about?: string) => setOpen({ kind, row, about }),
    press: (row: ReturnRow) => {
      const verb = row.verb
      if (!verb || verb.held) return
      if (verb.id === 'check') station(row)
      else if (verb.id === 'claim') router.push(returnsHref('claims', { for: row.id }))
      else if (verb.id === 'pay_there' || verb.id === 'pay_other') setOpen({ kind: 'pay', row })
      else if (verb.id === 'answer_there') setOpen({ kind: 'answer', row })
      else setOpen({ kind: verb.id, row, about: verb.about })
    },
    many: (act: ManyAct, rows: readonly ReturnRow[], onDone: () => void) => setMany({ act, rows, onDone }),
    make: (orderId: string | null = null) => setMake({ orderId }),
  }), [station, router])
  const close = () => setOpen(null)
  const Window = open && WINDOWS[open.kind]
  const windows = (
    <>
      {Window && open && <Window key={`${open.kind}${open.row.id}`} row={open.row} about={open.about} onClose={close} onNext={(kind, about) => setOpen({ kind, row: open.row, about })} />}
      {many && <Many act={many.act} rows={many.rows} onClose={() => setMany(null)} onDone={() => { many.onDone(); setMany(null) }} />}
      {make && <NewReturn orderId={make.orderId} onClose={() => setMake(null)} onMade={(id, here) => { setMake(null); if (here) station({ id }); else onMade(id) }} />}
    </>
  )
  return { ...acts, windows }
}
