'use client'

/**
 * "What is left to set up", only for owners: one next step with one button. The server says which (GET /api/today/setup). "Later" hides it for a
 * week; when everything is done it is gone. The place it had last time is kept while the answer is on its way, so nothing under it jumps.
 */
import { useEffect, useLayoutEffect, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { Card, useToast } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { keptLong, keptName } from '@/lib/workspaces/kept'
import { useAnswer } from '../insights/_lib/useAnswer'
import { send } from '../messages/_lib/api'
import s from './today.module.css'

export interface SetupLeft { next: { id: string; title: string; words: string; button: { label: string; href: string } } | null; left: number }
/** Was a step open the last time? Per business and person (kept.ts); a private window keeps nothing, and that is all. */
const NAME = 'today-setup'
const key = () => keptName(NAME)
const kept = (): boolean => keptLong.get(NAME) === '1'
const keep = (on: boolean): void => { keptLong.set(NAME, on ? '1' : '0') }
/** Put away with "Later" while this window is open: an answer of before does not bring it back for a moment. */
const putAway = new Set<string>()
/** The server draws no page of its own here, but it runs this file. */
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function SetupCard({ narrow }: { narrow: boolean }) {
  const { toast } = useToast()
  const [was, setWas] = useState(false), [gone, setGone] = useState(false), [busy, setBusy] = useState(false)
  const { data, error } = useAnswer<SetupLeft>('/today/setup', 0)
  useBeforePaint(() => { setWas(kept()) }, [])
  useEffect(() => { if (data) keep(!!data.next) }, [data])
  if (gone || putAway.has(key()) || error || (data && !data.next) || (!data && !was)) return null
  if (!data?.next) return <Skeleton height={narrow ? 148 : 66} />
  const { next, left } = data, size = narrow ? 'md' as const : 'sm' as const
  const later = async () => {
    setBusy(true)
    const answer = await send('POST', '/today/setup/later', {})
    setBusy(false)
    if (answer.error !== null) { toast(`It could not be put away. ${answer.error}`, 'danger', { duration: 8_000 }); return }
    keep(false); putAway.add(key()); setGone(true); toast('It comes back in a week. The pages stand in Settings.', 'success', { duration: 8_000 })
  }
  return (
    <Card className={s.setup} aria-label="What is left to set up">
      <ListChecks size={18} aria-hidden />
      <div><h2>{next.title}</h2><p>{next.words}</p><small>{left === 1 ? 'The last thing that is left to set up' : `${left} things are left to set up. This one is next`}</small></div>
      <span className={s.setupDo}>
        <Button size={size} touch={narrow} variant="quiet" heldReason={busy ? 'One moment…' : null} onClick={() => void later()}>Later</Button>
        <Button size={size} touch={narrow} variant="primary" asChild><Link href={next.button.href}>{next.button.label}</Link></Button>
      </span>
    </Card>
  )
}
