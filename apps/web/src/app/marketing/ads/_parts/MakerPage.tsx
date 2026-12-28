'use client'

/**
 * A page that makes or changes one thing (a plan, a rule, a schedule): its steps, "what this does" beside them, one bar to save.
 *
 * `dirty`: something here is not saved. Leaving then asks first, whatever the way out: Cancel, a link of the page or its
 * menus, Back (`guardLeaving`), closing the tab (the browser's own question). Nothing changed: it leaves at once.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Modal } from '@/design-system/components'
import { Builder, EditModeBar, type BuilderSection } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { AdsPage } from '../_frame'
import { guardLeaving } from '../rules-automation/_shared/leaveGuard'
import { AmazonOnly, type AmazonOnlyKind } from './AmazonOnly'
import { asideRoom } from './asideRoom'
import { BoxesOf, useBoxes } from './boxes'
import './parts.css'

export interface MakerPageProps {
  /** Its last crumb ("New plan"). */
  crumb: string
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  sections: BuilderSection[]
  aside: ReactNode
  asideLabel?: string
  save: ReactNode
  message: ReactNode
  /** Why it cannot be saved yet; null when it can. */
  held?: string | null
  busy?: boolean
  dirty: boolean
  /** What leaving would mean, when it is more than work that is lost. */
  leaving?: { title: string; says: string }
  onSave: () => void
  /** Where Cancel goes. */
  back: string
  /** It makes something that only Amazon has: said while only eBay is chosen. */
  amazonOnly?: AmazonOnlyKind
  /** What the server said, over the bar. */
  notice?: ReactNode
}

/** The panel ends above the save bar wherever the page is scrolled to; while there is more of it below, its end fades. */
function useAsideRoom(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const aside = root.current?.querySelector<HTMLElement>('.nds-builder-aside'), bar = root.current?.querySelector<HTMLElement>('.nds-builder-footer')
    if (!aside || !bar) return
    let frame = 0
    const fit = () => {
      frame = 0
      const float = document.querySelector<HTMLElement>('[data-nds-fab]')
      const room = asideRoom({ beside: getComputedStyle(aside).position === 'sticky', top: aside.getBoundingClientRect().top, bar: bar.getBoundingClientRect().top, float: float?.getBoundingClientRect().top ?? null })
      aside.style.maxHeight = room === null ? '' : `${room}px`
      aside.toggleAttribute('data-more', aside.scrollHeight - aside.clientHeight - aside.scrollTop > 2)
    }
    const soon = () => { frame ||= requestAnimationFrame(fit) }
    const sizes = new ResizeObserver(soon)
    for (const el of [aside, bar, ...aside.children]) sizes.observe(el)
    fit()
    window.addEventListener('scroll', soon, { capture: true, passive: true }); window.addEventListener('resize', soon)
    return () => { cancelAnimationFrame(frame); sizes.disconnect(); window.removeEventListener('scroll', soon, { capture: true }); window.removeEventListener('resize', soon) }
  }, [root])
}

export function MakerPage({ crumb, title, subtitle, actions, sections, aside, asideLabel = 'What this does', save, message, held, busy, dirty, leaving, onSave, back, amazonOnly, notice }: MakerPageProps) {
  const router = useRouter(), root = useRef<HTMLDivElement>(null), boxes = useBoxes()
  useAsideRoom(root)
  /** Where the person was going: an address, or "the page before". */
  const [leave, setLeave] = useState<{ href: string } | 'back' | null>(null)
  const ask = useRef(false); ask.current = dirty && !leave
  const free = useRef(false)

  useEffect(() => guardLeaving(window as never, () => ask.current && !free.current, () => setLeave('back')), [])
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!ask.current || free.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const link = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!link || (link.target && link.target !== '_self') || link.origin !== window.location.origin || link.hash) return
      e.preventDefault(); e.stopPropagation()
      setLeave({ href: withoutWorkspace(link.pathname + link.search) })
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  const go = () => {
    free.current = true
    if (leave === 'back') window.history.back()
    else if (leave) router.push(leave.href)
  }
  return (
    <BoxesOf boxes={boxes}><AdsPage title={title} subtitle={subtitle} actions={actions} crumb={crumb}>
      {leave && (
        <Modal open onClose={() => setLeave(null)} size="sm" title={leaving?.title ?? 'Leave without saving?'} subtitle={leaving?.says ?? 'What you changed here is lost. Nothing changes at the shops.'}
          footer={<><span className="ads-grow" /><Button onClick={go}>Leave</Button><Button variant="primary" onClick={() => setLeave(null)}>Stay here</Button></>} />
      )}
      {amazonOnly && <AmazonOnly kind={amazonOnly} />}
      <div className="ads-maker" ref={root}>
        <Builder mode="page" sections={sections} aside={aside} asideLabel={asideLabel} navLabel="Steps"
          footer={<>{notice}<EditModeBar message={message} count={1} busy={busy} applyLabel={save} applyHeldReason={boxes.why ?? held} onApply={onSave} onDiscard={() => (dirty ? setLeave({ href: back }) : router.push(back))} labels={{ discard: 'Cancel' }} saveShortcut={false} /></>} />
      </div>
    </AdsPage></BoxesOf>
  )
}
