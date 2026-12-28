'use client'

/** What the ticked returns can do. Each button says for how many of them it is possible now; the others stay ticked and the question says why. */
import type { ReactNode } from 'react'
import { Download, PackageCheck, Printer, Send, Undo2, XCircle } from 'lucide-react'
import { canOf, type ReturnRow } from '@nexus/shared/returns'
import { SelectionLabel } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { printPapers } from '../_lib/returnPaper'
import type { ManyAct } from '../_asks/Many'
import { useReturns } from '../_shell/ReturnsShell'

export function useBulk({ rows, narrow, clear, onExport, saving }: { /** The ticked rows. */ rows: readonly ReturnRow[]; narrow: boolean; clear: () => void; onExport: () => void; saving: boolean }): ReactNode {
  const { acts, has } = useReturns()
  // Amazon and Etsy hear a yes and take money only on their own pages: those returns are done one by one.
  const answers = rows.filter((row) => row.step === 'answer'), answer = answers.filter((row) => canOf(row.channel).yes === true)
  const can: Record<ManyAct, ReturnRow[]> = {
    approve: answer, decline: answer, pay: rows.filter((row) => row.step === 'pay' && (row.verb?.id === 'pay' || row.verb?.id === 'pay_other') && canOf(row.channel).pay === true),
    here: rows.filter((row) => row.step === 'way' || row.goods.code === 'not_seen'),
  }
  const button = (Icon: typeof Send, label: string, held: string | null, press: () => void, primary = false) => <Button key={label} size={narrow ? 'md' : 'sm'} touch={narrow} variant={primary ? 'primary' : 'secondary'} heldReason={held} onClick={press}><Icon size={13} aria-hidden /> <SelectionLabel>{label}</SelectionLabel></Button>
  const many = (act: ManyAct, Icon: typeof Send, label: string, right: string, none: string, primary = false) => button(Icon, `${label}${can[act].length ? ` ${can[act].length}` : ''}`, !has(right) ? 'You do not have the right for this. Ask the owner.' : can[act].length ? null : none, () => acts.many(act, can[act], clear), primary)
  const check = rows.filter((row) => row.step === 'check')
  return (
    <>
      {many('approve', Send, 'Approve', 'returns.process', answers.length ? 'These wait on the page of their channel. Answer them one by one.' : 'None of the ticked returns waits for a yes.', true)}
      {many('decline', XCircle, 'Decline', 'returns.process', answers.length ? 'These wait on the page of their channel. Answer them one by one.' : 'None of the ticked returns waits for an answer.')}
      {many('pay', Undo2, 'Pay back', 'orders.refund', 'None of the ticked returns can be paid from here now.')}
      {can.here.length > 0 && many('here', PackageCheck, 'They are here', 'returns.process', '')}
      {button(PackageCheck, `Check in${check.length ? ` ${check.length}` : ''}`, check.length ? null : 'Tick returns that are here.', () => acts.station(check[0]))}
      {button(Printer, 'Print return papers', null, () => printPapers(rows))}
      {button(Download, 'Export', !has('fulfillment.export') ? 'You do not have the right to export. Ask the owner.' : saving ? 'Making the file…' : null, onExport)}
    </>
  )
}
