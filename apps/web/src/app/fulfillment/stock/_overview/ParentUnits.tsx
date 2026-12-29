'use client'

/**
 * "Needs a look" › Units on a parent, and Units on a deleted product: own units that the tiles count and that no table lists
 * (it shows the products that are sold), so this list is the place to find them. It adds no write: the units of a parent go
 * to a size in the product window (Adjust), then the count here goes to 0 with the same "Set the count" dialog; the units of
 * a deleted product stay as long as they lie there.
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
import { UNITS_ON, parentUnitRow, type ParentUnitsAnswer, type UnitsOn } from './parentUnitsModel'
import s from './overview.module.css'

export function ParentUnits({ on, phone, held, onClose, onWritten }: { on: UnitsOn; phone: boolean; held: string | null; onClose: () => void; onWritten: () => void }) {
  const { toast } = useToast()
  const words = UNITS_ON[on]
  const list = useAreaLive<ParentUnitsAnswer>({ url: words.read, stream: 'none', invalidationTypes: ['stock.adjusted', 'inventory.stock_changed'] })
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
      <Modal open sheet size={phone ? 'md' : 'lg'} onClose={onClose} title={words.title}
        subtitle={words.subtitle}
        footer={<Button touch={phone} onClick={onClose}>Close</Button>}>
        <div className={s.parentUnits}>
          {problem && <Banner tone="warning" title={problem.title}>{problem.line}</Banner>}
          {on === 'parent' ? (
            <ol className={s.parentSteps}>
              <li><b>Open the sizes</b>, then the size the units belong to. Adjust: add the units there.</li>
              <li><b>Set the count</b> of the parent to 0 here, so the units are not booked twice.</li>
            </ol>
          ) : (
            <ul className={s.parentSteps}>
              <li><b>Are they gone?</b> Set the count to 0 here.</li>
              <li><b>Are they still there?</b> Leave the count: they stay in the stock value. Nothing sells them.</li>
            </ul>
          )}
          {list.readFailed ? <Banner tone="danger" title="The list could not be read">Close it and open it again.</Banner>
            : !list.data ? <p className={s.muted}>Reading…</p>
              : items.length === 0 ? <p>{words.none}</p>
                : (
                  <SummaryTable
                    label={words.title}
                    density="roomy"
                    stackOnPhone
                    columns={['Product', 'Place', 'Units', on === 'parent' ? 'Move them' : 'Count']}
                    align={[undefined, undefined, 'right', 'right']}
                    widths={[undefined, '16%', '10%', '44%']}
                    rows={items.map((r) => ({
                      id: r.id,
                      cells: [
                        <span key="p">{r.product.sku}<span className="nds-summary-sub">{r.product.name}</span></span>,
                        r.location.code,
                        <span key="u">{r.quantity}{r.reserved > 0 && <span className="nds-summary-sub">{r.reserved} reserved</span>}</span>,
                        <span key="m" className={s.parentMove}>
                          {on === 'parent' && <Button size={size} touch={phone} asChild><Link href={windowHref(PRODUCT_WINDOW, STOCK_ROOT, r.product.sku, undefined, 'sizes')}>Open the sizes</Link></Button>}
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
