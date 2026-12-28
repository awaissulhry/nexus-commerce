'use client'

/**
 * "Send only the photos" of many ticked products: first the plan (for each place the photos buyers see now and after, what cannot go
 * and why), then one yes, then how far it is, with Stop and Try again. The same door as "Publish photos" of the Images page: the
 * worker sends, so the window may close. Only photos: no price, no stock, no text.
 */
import { useMemo, useState } from 'react'
import { Eye, RefreshCw, Send, X } from 'lucide-react'
import { Banner, EmptyState, JobProgress, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useAuth } from '@/lib/auth/AuthProvider'
import { plural } from '../_tabs/places'
import { chosen, countsOf, goWords, groupsOf, MOST, nextSteps, NO_RIGHT, NO_TICKS, overWords, sentCounts, sentShown, shown, sumWords, turn, type SentView, type Ticks, type View } from './model'
import { PlanRows, SentRows, when } from './rows'
import { usePhotosMany } from './usePhotosMany'
import s from './photosMany.module.css'

const PAGE = 40, REFUSED_SHOWN = 4

export function PhotosMany({ ids, onClose }: { ids: readonly string[]; onClose: () => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, { has } = useAuth(), may = has('products.publish'), m = usePhotosMany(ids)
  const [ticks, setTicks] = useState<Ticks>(NO_TICKS), [view, setView] = useState<View>('ALL'), [sentView, setSentView] = useState<SentView>('ALL'), [most, setMost] = useState(PAGE)
  const groups = useMemo(() => groupsOf(m.families), [m.families]), counts = countsOf(m.families, ticks.off), rows = shown(m.families, view, ticks.off), choice = useMemo(() => chosen(m.families, ticks), [m.families, ticks])
  const reading = !m.many && !m.press && m.ids.length > 0 && !m.problem && m.asked < m.ids.length
  const toLook = m.families.flatMap((f) => f.places.filter((p) => p.state === 'LOOK' && !ticks.off.has(p.group)).map((p) => ({ family: f.id, key: p.key })))
  const steps = m.sent ? nextSteps(m.sent) : null, over = !!m.sent && !m.sent.open
  const again = (next?: readonly string[]) => { setTicks(NO_TICKS); setView('ALL'); setMost(PAGE); m.plan(next) }
  const see = <V extends string>(set: (v: V) => void) => (v: string) => { set(v as V); setMost(PAGE) }
  const held = !may ? NO_RIGHT : m.handing ? 'The products are being handed over.' : reading ? 'Nexus still makes the plan.' : m.looking ? 'Nexus still looks at the shops. Stop that first, or wait.' : choice.places ? null : 'Tick a place that can go first.'

  const subtitle = m.press ? (m.sent ? `Started at ${when(m.sent.startedAt)}. ${plural(m.sent.families.length, 'product')}, ${plural(m.sent.places.total, 'place')}.` : 'Nexus reads how far it is.')
    : !m.ids.length ? 'Nothing is ticked.' : `${plural(m.ids.length, 'ticked product')}${m.families.length && !reading && m.families.length !== m.ids.length - m.missing ? `, ${m.families.length} with their sizes` : ''}. Nothing is sent before you say yes.`
  const foot = m.press ? (
    <>
      <Button touch={narrow} onClick={onClose}>Close</Button>
      {!m.sent && m.problem && <Button touch={narrow} variant="primary" onClick={() => again()}>Back to the plan</Button>}
      {m.sent && !over && <Button touch={narrow} heldReason={!may ? NO_RIGHT : m.busy ? 'One moment…' : m.sent.counts.WAITING ? null : 'Nothing waits any more: the last ones are on their way.'} onClick={() => void m.stop()}><X size={14} aria-hidden /> Stop the rest</Button>}
      {over && !!steps?.stopped.length && <Button touch={narrow} variant={steps.again.length ? undefined : 'primary'} heldReason={!may ? NO_RIGHT : m.busy ? 'One moment…' : null} onClick={() => void m.again('STOPPED')}><Send size={14} aria-hidden /> Send the rest</Button>}
      {over && !!steps?.look.length && <Button touch={narrow} heldReason={m.busy ? 'One moment…' : null} onClick={() => again(steps.look)}><Eye size={14} aria-hidden /> Look again · {steps.look.length}</Button>}
      {over && !!steps?.again.length && <Button touch={narrow} variant="primary" heldReason={!may ? NO_RIGHT : m.busy ? 'One moment…' : null} onClick={() => void m.again('FAILED')}><RefreshCw size={14} aria-hidden /> Try again</Button>}
    </>
  ) : m.handing && m.problem ? (
    <><Button touch={narrow} onClick={m.enough}>Leave the rest</Button><Button touch={narrow} variant="primary" onClick={() => void m.goOn()}><RefreshCw size={14} aria-hidden /> Go on with the rest</Button></>
  ) : (
    <><Button touch={narrow} heldReason={m.handing ? 'The products are being handed over.' : null} onClick={onClose}>{m.ids.length && !m.many ? 'Cancel' : 'Close'}</Button>{!!m.ids.length && !m.many && <Button touch={narrow} variant="primary" heldReason={held} onClick={() => void m.go(choice)}><Send size={14} aria-hidden /> <SteadyWords now={goWords(choice)} all={['Yes, send to 100 places']} /></Button>}</>
  )
  return (
    <Modal open onClose={onClose} size="xxl" sheet={narrow} title="Send only the photos" subtitle={subtitle} busy={reading} closeHeld={m.handing && !m.problem ? 'The products are being handed over. It takes some seconds.' : null}
      footer={<><span className={s.foot}>{m.press || !m.ids.length || m.many ? 'Only photos. Prices, stock and texts do not change.' : <><b>{sumWords(choice)}</b> Prices, stock and texts do not change.</>}</span>{foot}</>}>
      <div className={s.body}>
        {!m.press && !m.ids.length ? <EmptyState title="No product is ticked" description="Tick one or more products in the list, then press the button again." />
          : !m.press && m.many ? <EmptyState title={`You ticked ${plural(m.ids.length, 'product')}`} description={`${MOST} go in one press. Untick some, send them, then take the next ones.`} />
          : m.press ? <Sent m={m} view={sentView} onView={see<SentView>(setSentView)} most={most} onMore={() => setMost((n) => n + PAGE)} size={size} narrow={narrow} />
          : <>
            {!may && <Banner tone="neutral">{NO_RIGHT}</Banner>}
            {m.last && (m.last.open || m.last.failed > 0) && <Banner tone="info" action={<Button size="sm" touch={narrow} onClick={() => m.open(m.last!.press)}>Show it</Button>}>{m.last.open ? `A send of ${plural(m.last.products, 'product')} is still going (started at ${when(m.last.startedAt)}).` : `In the last send (${when(m.last.startedAt)}) something did not go.`}</Banner>}
            {m.problem && (m.handing ? <Banner tone="danger" title={`${m.handing.done} of ${plural(m.handing.all, 'product')} ${m.handing.done === 1 ? 'is' : 'are'} handed over. The rest is not.`}>{m.problem} “Go on” starts nothing twice.</Banner>
              : <Banner tone="danger" title={m.families.length ? 'The plan is not complete' : 'The plan could not be made'} action={<Button size="sm" touch={narrow} onClick={() => again()}>Try again</Button>}>{m.problem}{m.problem.includes('Nothing was sent') ? '' : ' Nothing was sent.'}</Banner>)}
            <Refused m={m} />
            {m.missing > 0 && <Banner tone="warning">{m.missing === 1 ? 'One ticked product is' : `${m.missing} ticked products are`} not here any more.</Banner>}
            {!(m.handing && m.problem) && <div className={s.look}>
              {m.handing ? <JobProgress label="Handing the products over" value={m.handing.done} max={m.handing.all} detail={`${m.handing.done} of ${plural(m.handing.all, 'product')}`} note="Keep this window open for some seconds." />
                : reading ? <JobProgress label="Making the plan" value={m.asked} max={m.ids.length} detail={`${m.asked} of ${plural(m.ids.length, 'product')}`} note="Nothing is sent." />
                : m.looking ? <div className={s.job}><JobProgress label="Looking at the shops" value={m.looking.done} max={m.looking.all} detail={`${m.looking.done} of ${plural(m.looking.all, 'place')}`} note="Nexus only reads there. Keep this window open." /><Button size={size} touch={narrow} onClick={m.stopLooking}>Stop looking</Button></div>
                : toLook.length ? <Banner tone="info" title={`Nexus must look at ${plural(toLook.length, 'place')} first.`} action={<Button size={size} touch={narrow} onClick={() => void m.look(toLook)}><Eye size={14} aria-hidden /> Look now</Button>}>It reads which photos buyers see there today. It changes nothing.</Banner>
                : m.families.length > 0 && !m.problem && (counts.GO || counts.SAME || !counts.ALL ? <Banner tone="neutral" title="Nexus looked today at every place that can go.">So the first number is what buyers see now.</Banner>
                  : <Banner tone="neutral" title="No place can go now.">Each line says why.</Banner>)}
            </div>}
            {groups.length > 0 && <fieldset className={s.groups}><legend>Send to</legend>{groups.map((g) => <Checkbox key={g.id} checked={!ticks.off.has(g.id)} disabled={!!m.handing} onChange={() => setTicks((t) => ({ ...t, off: turn(t.off, g.id) }))} label={<>{g.name} <small>{g.go} of {g.places}</small></>} />)}</fieldset>}
            {counts.ALL > 0 && <SegmentedControl size={size} touch={narrow} overflow="scroll" ariaLabel="Show" value={view} onChange={see<View>(setView)} options={([['ALL', 'All'], ['GO', 'Can go'], ['LOOK', 'Look first'], ['NO', 'Cannot go'], ['SAME', 'Nothing new']] as const).map(([value, label]) => ({ value, label: `${label} · ${counts[value]}` }))} />}
            <PlanRows families={rows.slice(0, most)} ticks={ticks} held={!!m.handing || !may} onTurn={(id) => setTicks((t) => ({ ...t, turned: turn(t.turned, id) }))} narrow={narrow} />
            {!rows.length && (reading ? <Rows /> : m.families.length > 0 && <p className={s.quiet}>{counts.ALL ? 'No place is in this list.' : 'Every place is left out. Tick one above.'}</p>)}
            <More rows={rows.length} most={most} narrow={narrow} onMore={() => setMost((n) => n + PAGE)} />
          </>}
      </div>
    </Modal>
  )
}

function Sent({ m, view, onView, most, onMore, size, narrow }: { m: ReturnType<typeof usePhotosMany>; view: SentView; onView: (v: string) => void; most: number; onMore: () => void; size: 'sm' | 'md'; narrow: boolean }) {
  const send = m.sent
  if (!send) return m.problem ? <Banner tone="danger" title="This send could not be read">{m.problem}</Banner> : <Rows />
  const rows = sentShown(send, view), counts = sentCounts(send), words = overWords(send)
  return (
    <>
      <div className={s.look} data-sent>{send.open
        ? <JobProgress label="Sending the photos" value={send.places.done} max={send.places.total} detail={`${send.places.done} of ${plural(send.places.total, 'place')} ${send.places.done === 1 ? 'is' : 'are'} done${counts.BAD ? `, ${counts.BAD} did not go` : ''}`} note="You can close this window: Nexus goes on by itself, one product after the other. Many products can take some hours." />
        : <Banner tone={words.tone} title={words.title}>{words.words}</Banner>}</div>
      {m.problem && <Banner tone="warning">{m.problem} You see the state from before.</Banner>}
      <Refused m={m} />
      <SegmentedControl size={size} touch={narrow} overflow="scroll" ariaLabel="Show" value={view} onChange={onView} options={([['ALL', 'All'], ['BAD', 'Did not go'], ['WAIT', send.open ? 'Waits' : 'Stopped'], ['DONE', 'Done']] as const).map(([value, label]) => ({ value, label: `${label} · ${counts[value]}` }))} />
      <SentRows families={rows.slice(0, most)} />
      {!rows.length && <p className={s.quiet}>No place is in this list.</p>}
      <More rows={rows.length} most={most} narrow={narrow} onMore={onMore} />
    </>
  )
}

const Rows = () => <div className={s.wait}>{[0, 1, 2].map((i) => <Skeleton key={i} height={64} />)}</div>
const More = ({ rows, most, narrow, onMore }: { rows: number; most: number; narrow: boolean; onMore: () => void }) => rows > most && <div className={s.more}><Button size="sm" touch={narrow} onClick={onMore}>Show {Math.min(PAGE, rows - most)} more of {rows} products</Button></div>
function Refused({ m }: { m: ReturnType<typeof usePhotosMany> }) {
  const n = m.refused.length
  return n > 0 && <Banner tone="warning" title={n === 1 ? 'One place was not taken' : `${n} places were not taken`}><ul className={s.refused}>{m.refused.slice(0, REFUSED_SHOWN).map((r, i) => <li key={i}><b>{r.sku}</b>{r.place && ` · ${r.place}`}: {r.reason}</li>)}{n > REFUSED_SHOWN && <li>And {n - REFUSED_SHOWN} more.</li>}</ul></Banner>
}
