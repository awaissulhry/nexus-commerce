import Link from 'next/link'
import { Check, ChevronRight, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { PointId } from '../../model'
import type { NextStep } from '../walk'
import './next.css'

/**
 * One line on the page of a point that is done: what is done, and the one press that leads on. `whole`: the next one lives on this same page, which
 * reads its address only when it is loaded, so it is loaded anew. Draws; fetches nothing.
 */
export function NextLine({ done, next, listHref, whole = false, onGo, onLater, onClose }: { done: PointId; next: NextStep; listHref: string; whole?: boolean; onGo?: (next: NextStep) => void; /** The next point is put on Later, and the one after it is named; absent: the road, or a person who keeps no such choice. */ onLater?: ((id: PointId) => void) | undefined; onClose?: () => void }) {
  const t = useT('factory-setup')
  const Door = whole ? 'a' : Link
  return (
    <div className="fw-ready-next" role="status">
      <Check size={18} aria-hidden />
      <span className="fw-ready-next-text">{t(next.kind === 'more' ? `next.more.${next.press ?? 'look'}` : `next.${next.kind !== 'all' ? 'done' : next.later > 0 ? 'allButLater' : 'all'}`, { point: t(`point.${done}`), ...(next.kind === 'all' ? { count: next.later } : {}) })}</span>
      <Button size="sm" variant="primary" asChild>
        <Door href={'href' in next ? next.href : listHref} onClick={() => onGo?.(next)}>
          {next.kind === 'more' && next.press ? t(`act.${next.press}`) : 'href' in next ? t('next.to', { point: t(`point.${next.id}`) }) : t('title')} <ChevronRight size={15} aria-hidden />
        </Door>
      </Button>
      {next.kind === 'point' && onLater && (
        <Button size="sm" variant="quiet" onClick={() => onLater(next.id)}>
          {t('act.later')}
          <span className="nds-vh"> {t(`point.${next.id}`)}</span>
        </Button>
      )}
      <Button size="sm" variant="quiet" aria-label={t('next.close')} onClick={onClose}>
        <X size={15} aria-hidden />
      </Button>
    </div>
  )
}
