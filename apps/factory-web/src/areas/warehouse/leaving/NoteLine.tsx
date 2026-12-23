'use client'

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Printer } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { StopAnswer } from '../../../lib/window-shell/view/StopAnswer'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { papersOf } from '../pack-window/api'
import { printDdtOf } from '../shipments/api'
import type { DoorItem } from './door'
import { noteSays } from './labels-came'
import { LEAVING_NS } from './model'

/**
 * The door's line about a delivery note that never came out of the paper printer: print it now, open it as a PDF, or say that it is with the goods. It
 * is green when the printer says "printed"; at a printer that never says anything the person is told to look.
 */
export interface NoteLineProps {
  readonly words: ReactNode
  readonly done: boolean
  /** What the person said of it, in ready words. */
  readonly said: string | null
  /** The goods whose note is still open. */
  readonly items: readonly DoorItem[]
  readonly onSolved: (item: DoorItem) => void
  readonly onSay: (key: string) => void
}

export function NoteLine({ words, done, said, items, onSolved, onSay }: NoteLineProps): ReactElement {
  const t = useT(LEAVING_NS)
  const api = useOfficeApi()
  const { toast } = useToast()
  const [at, setAt] = useState<'no' | 'sends' | 'waits' | 'late'>('no')
  const [opened, setOpened] = useState(false)
  /** It went to a printer that never says "printed". */
  const [silent, setSilent] = useState(false)
  // Each wait has a number: the PDF, an answer or the closed window ends the one before.
  const turns = useRef(0)
  useEffect(() => () => void (turns.current = -1), [])
  const print = async () => {
    const turn = ++turns.current
    setAt('sends')
    try {
      for (const item of items) await printDdtOf(api, item.id, newIdempotencyKey())
    } catch {
      if (turns.current === turn) setAt('late')
      return toast(t('door.note.notPrinted'), 'danger')
    }
    if (turns.current !== turn) return
    setAt('waits')
    const answers = await Promise.all(
      items.map(async (item) => {
        const answer = await noteSays(api, item.id, () => turns.current !== turn)
        if (answer === 'SILENT') setSilent(true)
        if (answer === 'CAME' || answer === 'SILENT') onSolved(item)
        return answer
      }),
    )
    if (turns.current === turn) setAt(answers.includes('LATE') || answers.includes('UNREAD') ? 'late' : 'no')
  }
  const pdf = async () => {
    turns.current++
    setAt('no')
    const [first] = items
    if (!first) return
    try {
      await openPdfWhenMade(() => papersOf(api, items.map((item) => item.id), { labels: false }), items.length === 1 ? `${first.number}-delivery-note.pdf` : 'delivery-notes.pdf')
      setOpened(true)
      for (const item of items) onSolved(item)
    } catch {
      toast(t('door.box.notOpened'), 'danger')
    }
  }
  const busy = at === 'sends' || at === 'waits'
  const asPdf = (
    <Button key="pdf" size="sm" variant={at === 'late' ? 'primary' : 'secondary'} disabled={at === 'sends'} onClick={() => void pdf()}>
      {t('door.box.pdf')}
    </Button>
  )
  const printer = (
    <Button key="print" size="sm" variant={at === 'late' ? 'secondary' : 'primary'} disabled={busy} onClick={() => void print()}>
      <Printer size={14} aria-hidden /> {t(at === 'late' ? 'door.box.again' : 'door.box.print')}
    </Button>
  )
  return (
    <StopAnswer done={done} words={!done ? words : said !== null ? t('door.said', { words: said }) : t(opened ? 'door.note.opened' : silent ? 'door.box.sent' : 'door.note.done')}>
      {done ? null : (
        <>
          {at === 'no' ? null : (
            <p role="status">
              {busy ? <Spinner size={14} /> : null} {t(busy ? 'door.box.waits' : 'door.box.late')}
            </p>
          )}
          {at === 'late' ? [asPdf, printer] : [printer, asPdf]}
          <Button
            size="sm"
            onClick={() => {
              turns.current++
              setAt('no')
              onSay('door.note.withGoods')
            }}
          >
            {t('door.note.withGoods')}
          </Button>
        </>
      )}
    </StopAnswer>
  )
}
