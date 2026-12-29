'use client'

/** The head of a channel Nexus only reads: its levels, the door to the channel, how old the numbers are, "Read now". */
import type { ReactNode, Ref } from 'react'
import { ExternalLink, Info, RefreshCw } from 'lucide-react'
import { Tabs, type TabItem } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { Go } from '../parts'

export const LOOK_AT = { google: { label: 'Google', place: 'Google Ads', href: 'https://ads.google.com' }, meta: { label: 'Meta', place: 'Meta Ads Manager', href: 'https://adsmanager.facebook.com' } } as const
export function LookLevels({ channel, tabs, active, idBase, onChange, at }: { channel: 'google' | 'meta'; tabs: TabItem[]; active: string; idBase: string; onChange: (id: string) => void; at?: Ref<HTMLDivElement> }) {
  const c = LOOK_AT[channel]
  return <div className="am-levels" ref={at}><Tabs overflow="scroll" ariaLabel={`${c.label}: show by`} idBase={idBase} tabs={tabs} active={active} onChange={onChange} /><div className="r"><Button size="sm" asChild><Link href={c.href} target="_blank" rel="noreferrer">Open {c.place} <ExternalLink size={13} aria-hidden /></Link></Button></div></div>
}
export function LookLine({ channel, children, picker, reading, canRead, onRead }: { channel: 'google' | 'meta'; children: ReactNode; picker?: ReactNode; reading: boolean; canRead: boolean; onRead: () => void }) {
  const c = LOOK_AT[channel]
  return <div className="am-look-line">{picker}<span className="am-grow"><Info size={14} aria-hidden /> <b>Nexus only reads {c.label}.</b> {children} Change ads in {c.place}.</span>{canRead && <Go size="sm" busy={reading} title="At most once an hour. It changes nothing there" onClick={onRead}><RefreshCw size={13} aria-hidden /> Read now</Go>}</div>
}
