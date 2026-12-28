'use client'

/**
 * The page of every maker: the steps, the look at the right, one bar to build, and the same windows after the press. What is
 * wrong holds the button and says why; an answer that got lost turns the button into "Ask again" for the same press.
 */
import { useRef, useState, type ReactNode } from 'react'
import { Eye } from 'lucide-react'
import { Banner } from '@/design-system/components'
import type { BuilderSection } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { ADS_ROOT } from '../../_frame/menu'
import { AdsLink, AdsPage } from '../../_frame'
import type { AmazonOnlyKind } from '../../_parts/AmazonOnly'
import { MakerPage } from '../../_parts/MakerPage'
import { ReadingLines } from '../../_parts/states'
import { NEEDS_ADS } from '../../_shared/whole'
import { BuildingWindow, shopOf, StartWindow } from './LaunchWindow'
import { isKept, isThere, type Made } from './launch'
import type { Stop } from './plans'
import type { LaunchRun } from './useLaunch'
import type { MakerForm } from './useMaker'

export const CREATE = `${ADS_ROOT}/create`
export interface MakerShellProps<T, A> {
  crumb: string
  title: string
  subtitle: string
  form: Pick<MakerForm<T>, 'ready' | 'gone' | 'kept' | 'done'>
  sections: BuilderSection[]
  aside: ReactNode
  /** "Build 4 campaigns". */
  save: string
  message: ReactNode
  stops: readonly Stop[]
  checking?: boolean
  run: LaunchRun<A>
  onBuild: () => void
  /** Of the answer: what was made. */
  made: Made | null
  names: readonly string[]
  channel: 'amazon' | 'ebay' | 'both'
  /** What is said while only eBay is chosen; null: this maker can also do eBay. */
  amazonOnly?: AmazonOnlyKind | null
  /** Only some arrived: the form keeps the others, so they can be repaired and built alone. */
  onPart?: (arrived: ReadonlySet<string>) => void
  /** What was taken away by a change of market. */
  note?: string | null
  onNote?: () => void
  /** Its own words in the window after the start. */
  after?: ReactNode
  notice?: ReactNode
  /** A start that this page makes piece by piece has its own windows, and needs the page to stay open while it runs. */
  windows?: ReactNode
}

export function MakerShell<T, A>({ crumb, title, subtitle, form, sections, aside, save, message, stops, checking, run, onBuild, made, names, channel, amazonOnly = channel === 'amazon' ? 'campaign' : null, onPart, note, onNote, after, notice, windows }: MakerShellProps<T, A>) {
  const router = useRouter(), may = usePermission('ads.campaigns.manage'), [hidden, setHidden] = useState(false), [seen, setSeen] = useState(false), [looks, setLooks] = useState(false), pressed = useRef(0)
  if (!form.ready) return <AdsPage crumb={crumb} title={title} subtitle={subtitle}><ReadingLines rows={8} label="your draft" /></AdsPage>
  const lost = run.phase === 'lost', building = run.phase === 'building', shop = shopOf(channel), arrived = made ? made.lines.filter((l) => isThere(l) || isKept(l)) : []
  const close = () => {
    run.close()
    if (!made || !arrived.length) return
    if (arrived.length < made.lines.length && onPart) { onPart(new Set(arrived.map((l) => l.name))); return }
    router.push(`${CREATE}?tab=before`)
  }
  return (
    <>
      <MakerPage amazonOnly={amazonOnly ?? undefined} crumb={crumb} title={title} subtitle={subtitle} sections={sections} aside={aside} back={CREATE} dirty={form.kept === 'not' || (building && windows !== undefined)} leaving={building && windows !== undefined ? { title: 'Leave while it is being made?', says: 'It is made piece by piece from this page. What is there stays, and you can finish it from your draft.' } : undefined}
        save={lost ? 'Ask again' : building ? 'Building…' : save} message={message} busy={building} held={lost || building ? null : !may ? NEEDS_ADS : stops[0]?.words ?? (checking ? 'One moment: Nexus is checking it' : null)}
        onSave={() => { pressed.current = Date.now(); setHidden(false); if (lost) run.again(); else onBuild() }}
        notice={<>
          {!may && !looks && <Banner tone="info" onDismiss={() => setLooks(true)} icon={<Eye size={18} aria-hidden />} title="You can look here, but not build">{NEEDS_ADS}. The owner of the business gives it.</Banner>}
          {form.gone && !seen && <Banner tone="info" title="This draft is not there any more" onDismiss={() => setSeen(true)}>It was built or deleted. This is a new form.</Banner>}
          {note && <Banner tone="warning" title="The market changed" onDismiss={onNote}>{note}</Banner>}
          {run.words && (run.sure ? <Banner tone="danger" title="Nothing was built">{run.words}</Banner> : <Banner tone="warning" title="Not finished yet" action={<Button size="sm" asChild><AdsLink href={`${CREATE}?tab=before`}>Started before</AdsLink></Button>}>{run.words}</Banner>)}
          {building && hidden && windows === undefined && <Banner tone="info" title="Nexus is building it" action={<Button size="sm" onClick={() => setHidden(false)}>Look</Button>}>You can leave this page: it goes on, and stands under “Started before”.</Banner>}
          {lost && (hidden || windows !== undefined) && <Banner tone="warning" title="No answer yet" action={<Button size="sm" onClick={() => { setHidden(false); run.again() }}>Ask again</Button>}>The start may still run. Asking again waits for the same start: nothing is built twice.</Banner>}
          {notice}
        </>} />
      {windows}
      {windows === undefined && (building || lost) && !hidden && <BuildingWindow campaigns={names.length} names={names} progress={run.progress} lost={lost} shop={shop} onAgain={run.again} onClose={() => { if (Date.now() - pressed.current > 700) setHidden(true) /* the second half of a double press falls beside the window */ }} />}
      {run.phase === 'done' && made && <StartWindow fresh made={made} channel={channel} onClose={close}>{after}</StartWindow>}
    </>
  )
}
