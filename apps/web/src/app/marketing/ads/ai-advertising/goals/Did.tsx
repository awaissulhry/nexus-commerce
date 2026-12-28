'use client'

/** What goals did, newest first, each with the way back. `by`: the plan and the rules whose changes these are. */
import { useState, type ReactNode } from 'react'
import type { AdsTodayChange, AdsTodayLog } from '@nexus/shared/ads-today'
import { Banner, Modal } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { changeWords, titleOf, underOf, WENT, whyOf } from '../../_today/change'
import { ChangeWindow } from '../../_today/ChangeWindow'
import { plural } from '../../_today/values'
import { count, whenCap, ymd } from '../../campaigns/_manager/format'
import { useRead } from '../../campaigns/_manager/read'

const LOG = '/marketing/ads/changelog'
const wordOf = (c: AdsTodayChange): string => (c.back.can === 'back' ? 'Take back…' : c.back.can === 'stop' ? 'Stop it…' : 'Look…')
export function Did({ by, days = 30, per = 25, held, nothing, short }: { by: readonly string[]; days?: number; per?: number; held: string | null; nothing: ReactNode; /** On a card: no reason, no state. */ short?: boolean }) {
  const [from] = useState(() => ymd(new Date(Date.now() - (days - 1) * 86_400_000))), read = useRead<AdsTodayLog>(by.length ? `/advertising/today/log?by=${encodeURIComponent(by.join(','))}&per=${per}&from=${from}` : null), a = read.data, [open, setOpen] = useState<AdsTodayChange | null>(null), [said, setSaid] = useState<string | null>(null)
  if (!by.length) return <p className="ads-sub">{nothing}</p>
  if (read.error && !a) return <NotRead what="What it did" onRetry={() => read.again()}>This does not mean that nothing changed. {read.error}</NotRead>
  if (!a) return <Skeleton height={short ? 180 : 260} />
  const look = (c: AdsTodayChange) => <Button key="b" size="sm" onClick={() => setOpen(c)}>{wordOf(c)}</Button>, what = (c: AdsTodayChange) => <span key="n" className="ads-two-line ads-i-long"><b>{titleOf(c)}</b><em>{short ? `${whenCap(c.at)}, ${changeWords(c)}` : underOf(c)}</em></span>
  return <>
    {said && <Banner tone="success" title={said} onDismiss={() => setSaid(null)} />}
    {!a.items.length ? <p className="ads-sub">{nothing}</p>
      : short ? <><p className="ads-sub">{plural(a.total, 'change')}{a.total > a.items.length ? `, the last ${a.items.length}:` : ':'}</p><Table narrow label="The last changes" columns={['What', '']} widths={['72%', '28%']} align={[undefined, 'right']} rows={a.items.map((c) => ({ id: c.id, cells: [what(c), look(c)] }))} /></>
        : <Table label="What it did" columns={['What', 'When', 'Change', 'Why', 'At Amazon', '']} widths={['26%', '13%', '15%', '22%', '11%', '13%']} align={[undefined, undefined, undefined, undefined, undefined, 'right']} rows={a.items.map((c) => ({ id: c.id, cells: [what(c), whenCap(c.at), changeWords(c), whyOf(c) || '–', c.back.can === 'done' ? <Tag key="t">Taken back</Tag> : <Tag key="t" tone={WENT[c.went].tone} title={WENT[c.went].says}>{WENT[c.went].word}</Tag>, look(c)] }))} />}
    {!short && a.total > a.items.length && <AdsLink className="ads-link" href={`${LOG}?maker=goal`}>All {count(a.total)} in the Change log</AdsLink>}
    {open && <ChangeWindow c={open} ids={a.items.map((c) => c.id)} onGo={(id) => setOpen(a.items.find((c) => c.id === id) ?? null)} onClose={() => setOpen(null)} held={held} onDone={(w, words) => { setOpen(null); setSaid(w ? (w.n === 1 ? '1 change went back.' : `${w.n} changes of this look went back.`) : words); read.again() }} />}
  </>
}
/** What one thing did that has no window of its own: a plan without a goal, a rule. */
export function DidWindow({ name, by, held, onClose }: { name: string; by: readonly string[]; held: string | null; onClose: () => void }) {
  return <Modal open size="xl" initialFocus="dialog" onClose={onClose} title={`What “${name}” did`} subtitle="In 30 days. A bid and a whole look can go back for 24 hours, a budget for 7 days." footer={<><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>}><div className="ads-col ads-gap"><Did by={by} held={held} nothing="It changed nothing in 30 days." /></div></Modal>
}
