'use client'

/** Small parts that the four tabs share. */
import type { ReactNode } from 'react'
import { Thumbnail } from '@/design-system/components'
import Link from '@/lib/workspaces/Link'
import { useMayOpen } from '@/lib/auth/use-may-open'
import { changeTone } from '../_lib/model'
import { euros, NO_RATE, noRateWhy, NOT_KNOWN, shortTitle, signed } from '../_lib/words'
import f from './insights.module.css'

/** The channel's colour (always the same one) beside its word. */
export function ChannelDot({ channel }: { channel: string | null }) { return <span className={f.dot} data-channel={channel ?? undefined} aria-hidden /> }
export function ChannelName({ channel, name }: { channel: string | null; name: string }) { return <span className={f.channel}><ChannelDot channel={channel} />{name}</span> }
export const Unknown = ({ why }: { why?: string }) => <span className={f.unknown} title={why}>{NOT_KNOWN}</span>

/** Euros, or "no rate known" for money without an exchange rate: that is never €0.00. */
export const Euros = ({ cents, noRate }: { cents: number; noRate: string | null }) => (noRate ? <span className={f.unknown} title={noRateWhy(noRate)}>{NO_RATE}</span> : <span className={f.num} title={euros(cents)}>{euros(cents)}</span>)

/** "+9.0 %" with its colour; `good` says which way is good. Null: there was nothing before to compare with. */
export function Change({ value, good = 'up' }: { value: number | null; good?: 'up' | 'down' | null }) {
  if (value === null) return <span className={f.quiet} title="Nothing was sold in the days before">new</span>
  return <span className={f.change} data-tone={changeTone(value, good)}>{signed(value)}</span>
}

/** A white box with a small title line. */
export function Box({ title, sub, action, children, className, pad = true, id }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean; id?: string }) {
  return (
    <section className={[f.box, className].filter(Boolean).join(' ')} id={id} aria-label={title}>
      <header className={f.boxHead}>
        <h2 className={f.boxTitle}>{title}</h2>
        {sub && <span className={f.boxSub}>{sub}</span>}
        {action && <span className={f.boxAction}>{action}</span>}
      </header>
      <div className={pad ? f.boxBody : f.boxFlush}>{children}</div>
    </section>
  )
}

export const productHref = (productId: string | null): string | null => (productId ? `/products/${encodeURIComponent(productId)}/edit` : null)

/** A name that leads to its page; plain words when there is no page, or when this person may not open it. */
export function NameTo({ href, title, className = f.name, children }: { href: string | null | undefined; title?: string; className?: string; children: ReactNode }) {
  const mayOpen = useMayOpen()
  return href && mayOpen(href) ? <Link className={className} href={href} title={title}>{children}</Link> : <span className={className} title={title}>{children}</span>
}

/** photo · name · small line. */
export function ProductLine({ photo, name, sub, href }: { photo: string | null; name: string; sub?: ReactNode; href?: string | null }) {
  return (
    <span className={f.product}>
      <Thumbnail src={photo} alt="" />
      <span className={f.productWords}>
        <NameTo className={f.productName} href={href} title={name}>{shortTitle(name)}</NameTo>
        {sub && <span className={`${f.small} ${f.oneLine}`}>{sub}</span>}
      </span>
    </span>
  )
}
