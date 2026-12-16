'use client'

/**
 * "Needs a look" › Units on a parent: own units booked on a parent row. No tile counts them and no table lists them
 * (both show the products that are sold), so this list is the one place to find them. It adds no write: the units go to
 * a size in the product window (Adjust), then the parent's own count goes to 0 with the same "Set the count" dialog.
 */
import { useState } from 'react'
import { Banner, Modal, SummaryTable, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { windowHref } from '../../_area/window/windowParam'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { STOCK_ROOT } from '../_lib/stockRoutes'
import { AdjustDialog, type AdjustResult } from '../_window/WindowDialogs'
import { savedWords, staleWords } from './countModel'
import { parentUnitRow, type ParentUnitsAnswer } from './parentUnitsModel'
import s from './overview.module.css'

const READ = '/api/stock?parents=1&locationType=WAREHOUSE&pageSize=200'

export function ParentUnits({ phone, held, onClose, onWritten }: { phone: boolean; held: string | null; onClose: () => void; onWritten: () => void }) {
  const { toast } = useToast()
  const list = useAreaLive<ParentUnitsAnswer>({ url: READ, stream: 'none', invalidationTypes: ['stock.adjusted', 'inventory.stock_changed'] })
  const [editing, setEditing] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ title: string; line: string } | null>(null)
  const items = list.data?.items ?? []
  const edit = items.find((r) => r.id === editing)
  const onDone = ({ answer, where, seen, typed, reasonId }: AdjustResult) => {
    setEditing(null)
    if (answer.kind === 'saved') { setProblem(null); toast(savedWords(where, seen, typed, reasonId), 'success') }
    else if (answer.kind === 'stale') setProblem(staleWords(where, seen, typed, answer.current))
    else setProblem({ title: answer.sentence, line: answer.kind === 'refused' ? `${where}: nothing was saved (${answer.code}).` : '' })
    list.refresh()
    onWritten()
  }
  const size = phone ? 'md' : 'sm'
  return (
    <>
      <Modal open sheet size={phone ? 'md' : 'lg'} onClose={onClose} title="Units on a parent"
        subtitle="These units are booked on the product itself, not on a size. No tile and no table counts them."
        footer={<Button touch={phone} onClick={onClose}>Close</Button>}>
        <div className={s.parentUnits}>
          {problem && <Banner tone="warning" title={problem.title}>{problem.line}</Banner>}
          <ol className={s.parentSteps}>
            <li><b>Open the sizes</b>, then the size the units belong to. Adjust: add the units there.</li>
            <li><b>Set the count</b> of the parent to 0 here, so the units are not booked twice.</li>
          </ol>
          {list.readFailed ? <Banner tone="danger" title="The list could not be read">Close it and open it again.</Banner>
            : !list.data ? <p className={s.muted}>Reading…</p>
              : items.length === 0 ? <p>No units on a parent now.</p>
                : (
                  <SummaryTable
                    label="Units on a parent"
                    density="roomy"
                    stackOnPhone
                    columns={['Product', 'Place', 'Units', 'Move them']}
                    align={[undefined, undefined, 'right', 'right']}
                    widths={[undefined, '16%', '10%', '44%']}
                    rows={items.map((r) => ({
                      id: r.id,
                      cells: [
                        <span key="p">{r.product.sku}<span className="nds-summary-sub">{r.product.name}</span></span>,
                        r.location.code,
                        <span key="u">{r.quantity}{r.reserved > 0 && <span className="nds-summary-sub">{r.reserved} reserved</span>}</span>,
                        <span key="m" className={s.parentMove}>
                          <Button size={size} touch={phone} asChild><Link href={windowHref(PRODUCT_WINDOW, STOCK_ROOT, r.product.sku, undefined, 'sizes')}>Open the sizes</Link></Button>
                          <Button size={size} touch={phone} heldReason={held} onClick={() => setEditing(r.id)}>Set the count…</Button>
                        </span>,
                      ],
                    }))}
                  />
                )}
          {list.data && list.data.total > items.length && <p className={s.muted}>The first {items.length} of {list.data.total} are shown.</p>}
        </div>
      </Modal>
      {edit && <AdjustDialog productId={edit.product.id} sku={edit.product.sku} rows={[parentUnitRow(edit)]} start={parentUnitRow(edit)} onClose={() => setEditing(null)} onDone={onDone} />}
    </>
  )
}
