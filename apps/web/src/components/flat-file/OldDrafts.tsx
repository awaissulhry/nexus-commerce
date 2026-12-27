'use client'

/** "Unsaved rows of before …, business not known. Look at them": the offer of `oldDrafts.ts` on the two file pages. */
import { useMemo, useState } from 'react'
import { Banner } from '@/design-system/components/Banner'
import { Modal } from '@/design-system/components/Modal'
import { Button } from '@/design-system/primitives/Button'
import { Checkbox } from '@/design-system/primitives/Checkbox'
import { useProfileScope } from '@/app/_shared/ProfileScope'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import type { BaseRow } from './FlatFileGrid.types'
import { compareOld, forgetOld, putIn, type OldDraft, type OldRow } from './oldDrafts'
import s from './oldDrafts.module.css'

const SHOWN = 200
const CELLS = 6
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const rowsWords = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'row' : 'rows'}`

const put = (n: number) => `Put ${n ? rowsWords(n) : 'rows'} into the sheet`

export interface OldDraftsProps {
  draft: OldDraft
  skuId: 'sku' | 'item_sku'
  /** Columns that are always the server's. */
  skip?: ReadonlySet<string>
  /** The rows of the sheet at the moment of the look. */
  sheet: () => readonly BaseRow[]
  label: (columnId: string) => string
  /** The sheet with the chosen rows in it. */
  onPut: (rows: BaseRow[]) => void
  /** Read again what is left. */
  onChanged: () => void
}

export function OldDrafts({ draft, skuId, skip, sheet, label, onPut, onChanged }: OldDraftsProps) {
  const [later, setLater] = useState(false)
  const [rows, setRows] = useState<OldRow[] | null>(null)
  const from = draft.savedAt === null ? 'the day is not known' : `from ${DAY.format(draft.savedAt).replace(',', '')}`
  if (later) return null
  return (
    <>
      <Banner tone="warning" onDismiss={() => setLater(true)} title="Unsaved rows of before" action={<Button size="sm" onClick={() => setRows(compareOld(draft.rows, sheet(), skuId, skip))}>Look at them</Button>}>
        {rowsWords(draft.rows.length)}, {from}. Nexus does not know of which business they are, so they are not in this sheet.
      </Banner>
      {rows && <Look rows={rows} total={draft.rows.length} from={from} label={label} onClose={() => setRows(null)}
        onPut={(chosen) => { onPut(putIn(sheet(), chosen, skip)); forgetOld(draft, chosen); setRows(null); onChanged() }}
        onThrow={() => { forgetOld(draft, null); setRows(null); onChanged() }} />}
    </>
  )
}

function Look({ rows, total, from, label, onClose, onPut, onThrow }: { rows: OldRow[]; /** Also those that say the same as the sheet. */ total: number; from: string; label: (id: string) => string; onClose: () => void; onPut: (rows: OldRow[]) => void; onThrow: () => void }) {
  const business = useProfileScope().activeProfile?.name ?? 'this business'
  // A SKU that this business does not have is the sign of another one: such a row is ticked only by hand.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const [sure, setSure] = useState(false)
  const chosen = useMemo(() => rows.filter((row) => ticked.has(row.key)), [rows, ticked])
  const known = rows.filter((row) => row.here)
  const tick = (keys: readonly string[], on: boolean) => setTicked((old) => { const next = new Set(old); for (const key of keys) { if (on) next.add(key); else next.delete(key) } return next })
  const all = known.length > 0 && known.every((row) => ticked.has(row.key))
  return (
    <Modal open onClose={onClose} size="xl" title="Unsaved rows of before" subtitle={`${from.charAt(0).toUpperCase()}${from.slice(1)}. You are in ${business}. Tick only the rows of this business.`}
      footer={sure ? (
        <><span className={s.sure}>Throw {rowsWords(total)} away? They cannot come back.</span><Button onClick={() => setSure(false)}>No, keep them</Button><Button variant="danger" onClick={onThrow}>Throw them away</Button></>
      ) : (
        <><Button variant="danger-outline" onClick={() => setSure(true)}>Throw all away</Button><Button onClick={onClose}>Not now</Button><Button variant="primary" heldReason={chosen.length ? null : 'Tick a row first'} onClick={() => onPut(chosen)}><SteadyWords now={put(chosen.length)} all={[put(0), put(rows.length)]} /></Button></>
      )}>
      {rows.length === 0 ? <p className={s.note}>Every old row says the same as the sheet of today. You can throw them away.</p> : (
        <>
          <p className={s.note}>They go into the sheet as edits that are not saved yet. Nothing is sent before you press Save.</p>
          {known.length > 1 && <Checkbox className={s.all} checked={all} onChange={(event) => tick(known.map((row) => row.key), event.target.checked)} label={`All ${rowsWords(known.length)} with a SKU of this sheet`} />}
          <ul className={s.rows}>
            {rows.slice(0, SHOWN).map((row) => (
              <li key={row.key}>
                <Checkbox checked={ticked.has(row.key)} onChange={(event) => tick([row.key], event.target.checked)} label={row.sku || 'No SKU'} />
                {!row.here && <p className={s.stranger}>This SKU is not in the sheet of {business}. It would come in as a new row.</p>}
                <dl>
                  {row.cells.slice(0, CELLS).map((cell) => <div key={cell.id}><dt>{label(cell.id)}</dt><dd>{row.here && <><s>{cell.now || 'empty'}</s> → </>}<b>{cell.then}</b></dd></div>)}
                </dl>
                {row.cells.length > CELLS && <p className={s.note}>and {row.cells.length - CELLS} more {row.cells.length - CELLS === 1 ? 'field' : 'fields'}</p>}
              </li>
            ))}
          </ul>
          {rows.length > SHOWN && <p className={s.note}>The first {SHOWN} of {rowsWords(rows.length)}. Put these in or throw them away, then the next ones come.</p>}
        </>
      )}
    </Modal>
  )
}
