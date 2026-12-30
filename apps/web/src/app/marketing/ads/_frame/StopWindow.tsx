'use client'

/** "Stop everything?" and "Start again?": what it does, one yes. The rules and the calls are in `stopAll.ts`. */
import { useEffect, useState, type ReactNode } from 'react'
import { Play, ShieldCheck, Square } from 'lucide-react'
import { Banner } from '@/design-system/components/Banner'
import { Modal } from '@/design-system/components/Modal'
import { SummaryTable } from '@/design-system/components/SummaryTable'
import { Button, Checkbox } from '@/design-system/primitives'
import { raiseHref } from '../_shared/ebayMonth'
import { listWords } from '../_where/whereModel'
import { GOES_ON, STOPS_NOW, SWITCHES, SWITCH_NAME, press, readSwitches, type Failed, type SwitchId, type SwitchNow } from './stopAll'
import { AdsLink } from './AdsLink'
import styles from './frame.module.css'

const WIDTHS = ['44%', '56%'], ALIGN = [undefined, 'left' as const]
const rows = (lines: ReadonlyArray<readonly [string, ReactNode]>) => lines.map(([who, what]) => ({ id: who, cells: [<b key="who">{who}</b>, what] }))

export function StopWindow({ mode, onClose, onDone }: { mode: 'stop' | 'start'; onClose: () => void; onDone: () => Promise<void> }) {
  const [now, setNow] = useState<SwitchNow[] | null>(null)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<Failed[]>([])
  useEffect(() => {
    if (mode !== 'start') return
    let alive = true
    void readSwitches().then((s) => { if (alive) setNow(s) })
    return () => { alive = false }
  }, [mode])

  const starting = (now ?? []).filter((s) => s.starts).map((s) => s.id)
  /** A market of eBay over its month limit: that is raised on its own page. */
  const limited = (now ?? []).filter((s) => s.limit).map((s) => s.id)
  const running = (now ?? []).filter((s) => s.stopped === false).map((s) => s.id)
  const run = async (what: 'stop' | 'start', ids: readonly SwitchId[]) => {
    if (busy) return
    setBusy(true)
    const left = await press(what, ids)
    await onDone()
    setBusy(false)
    setFailed(left)
    if (left.length === 0) onClose()
  }
  const again = failed.length > 0 ? failed.map((f) => f.id) : null
  const trouble = again && (
    <Banner tone="danger" title={`${listWords(failed.map((f) => SWITCH_NAME[f.id]))} ${failed.length === 1 ? 'is' : 'are'} not ${mode === 'stop' ? 'stopped' : 'started'}`}>
      {failed.map((f) => `${SWITCH_NAME[f.id]}: ${f.why}.`).join(' ')} {failed.length < (mode === 'stop' ? SWITCHES.length : starting.length) ? 'The rest is done.' : ''}
    </Banner>
  )

  if (mode === 'stop') {
    return (
      <Modal open sheet onClose={onClose} size="md" title="Stop everything?" subtitle="Nothing raises or adds to your ads until you press Start."
        footer={(
          <>
            <Button onClick={onClose}>{again ? 'Close' : 'Keep it on'}</Button>
            <Button variant="danger" heldReason={busy ? 'Stopping…' : null} onClick={() => void run('stop', again ?? SWITCHES)}><Square size={13} aria-hidden /> {again ? 'Try again' : 'Stop everything'}</Button>
          </>
        )}>
        <div className={styles.window}>
          {trouble}
          <SummaryTable label="What stops" density="roomy" columns={['Stops now', 'What it means']} widths={WIDTHS} align={ALIGN} rows={rows(STOPS_NOW)} />
          <SummaryTable label="What goes on" density="roomy" columns={['Goes on', 'What it means']} widths={WIDTHS} align={ALIGN} rows={rows(GOES_ON)} />
          <p className={styles.note}><ShieldCheck size={14} aria-hidden /> Your ads stay on, with the bids of now.</p>
        </div>
      </Modal>
    )
  }

  const nothing = now !== null && starting.length === 0
  return (
    <Modal open sheet onClose={onClose} size="md" title="Start again?" subtitle="Helpers work again from their next check." busy={now === null}
      footer={(
        <>
          {running.length > 0 && starting.length > 0 && <Button variant="link" heldReason={busy ? 'One moment…' : null} onClick={() => void run('stop', running)}>Stop {listWords(running.map((id) => SWITCH_NAME[id]))} too</Button>}
          <span className="grow" />
          <Button onClick={onClose}>Stay stopped</Button>
          <Button variant="success" heldReason={busy ? 'Starting…' : now === null ? 'Reading the switches…' : nothing ? 'Nothing here can be started' : sure ? null : 'Tick the box first'} onClick={() => void run('start', again ?? starting)}><Play size={13} aria-hidden /> {again ? 'Try again' : 'Start again'}</Button>
        </>
      )}>
      <div className={styles.window}>
        {trouble}
        <SummaryTable label="What starts" density="roomy" columns={['Starts', 'How']} widths={WIDTHS} align={ALIGN} rows={rows([
          ...(now ?? SWITCHES.map((id) => ({ id, words: 'Reading…' }))).map((s) => [SWITCH_NAME[s.id], limited.includes(s.id) ? <span key="w">{s.words}. <AdsLink className="ads-link" href={raiseHref()} onClick={onClose}>Raise the limit</AdsLink></span> : s.words] as const),
          ...(starting.includes('amazon') ? [['Hourly plans', 'Set the level of this hour. Low bids go back to the old bid'] as const] : []),
          ['Questions that wait', 'Still wait for you'] as const,
          ...(starting.includes('ebay') ? [['Your own changes on eBay', 'Work again'] as const] : []),
        ])} />
        {!nothing && <Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} label="I understand: helpers on Auto change my ads by themselves." />}
      </div>
    </Modal>
  )
}
