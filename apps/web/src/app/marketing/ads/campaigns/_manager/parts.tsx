'use client'

/** Small shared pieces of the Ad Manager: a card with a head, the four states of a read, where a change goes. */
import type { ReactNode } from 'react'
import { CloudUpload, HardDrive, RefreshCw } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Skeleton, Tag, type ButtonProps } from '@/design-system/primitives'

export function Card({ title, sub, right, children }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return <section className="am-card"><div className="hd"><div className="t"><h3>{title}</h3>{sub && <p>{sub}</p>}</div>{right}</div>{children}</section>
}
/** A failed read never looks like "nothing here". */
export function NotRead({ what, why, again, children }: { what: string; why?: string | null; again?: () => void; children?: ReactNode }) {
  return (
    <Banner tone="danger" title={`${what} could not be read`} action={again && <Button size="sm" onClick={again}><RefreshCw size={13} aria-hidden /> Try again</Button>}>
      {children ?? 'This does not mean that all is fine. Your ads go on as before.'}{why ? ` ${why}` : ''}
    </Banner>
  )
}
/** The shape of the list while its first page is read. */
export function Reading({ rows = 10, label }: { rows?: number; label: string }) {
  return (
    <div className="am-reading" role="status" aria-label={`Reading ${label}`}>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="am-row"><Skeleton width="34%" /><Skeleton width="22%" /><Skeleton width="12%" /><Skeleton width="18%" /></div>)}
    </div>
  )
}
export function GoesTo({ to }: { to: string }) {
  return <span className="am-goes">{to === 'Nexus' ? <><HardDrive size={12} aria-hidden /> Stays in Nexus</> : <><CloudUpload size={12} aria-hidden /> Goes to {to}</>}</span>
}
/** A button that works on something: it holds its place, says so, and cannot be pressed twice. */
export function Go({ busy, heldReason, children, ...rest }: ButtonProps & { busy?: boolean }) {
  return <Button {...rest} heldReason={busy ? 'Working on it' : heldReason} aria-busy={busy || undefined}>{busy && <RefreshCw size={13} aria-hidden className="am-spin" />}{children}</Button>
}
export const Planned = () => <Tag>Planned</Tag>
