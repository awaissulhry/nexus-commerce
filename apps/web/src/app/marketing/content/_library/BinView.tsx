'use client'

/** The bin: what somebody deleted, with the way back. "Delete for good" asks first: it has no way back. */
import { useEffect, useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, Skeleton } from '@/design-system/primitives'
import { PURGE_HELD, PURGE_PERMISSION } from '@/app/fulfillment/_lib/heldWords'
import { useAuth } from '@/lib/auth/AuthProvider'
import { get, send } from '../_lib/api'
import { dayWords, plural } from '../_lib/words'
import { Picture } from '../_parts/Press'
import s from './library.module.css'

interface Item { id: string; name: string; url: string | null; kind: 'photo' | 'video' | 'file'; from: string | null; deletedAt: string; productId: string | null }
export function BinView({ turn, narrow, onChanged, onFailed }: { turn: number; narrow: boolean; onChanged(words: string, back?: () => Promise<string | null>): void; onFailed(words: string): void }) {
  const [items, setItems] = useState<Item[] | null>(null), [error, setError] = useState<string | null>(null), [picked, setPicked] = useState<string[]>([]), [ask, setAsk] = useState<Item[] | null>(null), [busy, setBusy] = useState(false)
  const { status, has } = useAuth()
  useEffect(() => { let on = true; void get<{ items: Item[] }>('/library/bin').then(a => { if (!on) return; if (a.data) { setItems(a.data.items); setPicked(p => p.filter(id => a.data!.items.some(i => i.id === id))) } setError(a.error) }); return () => { on = false } }, [turn])
  const bodyOf = (list: Item[]) => ({ items: list.map(i => ({ id: i.id, productId: i.productId })) })
  const back = async (list: Item[]) => { setBusy(true); const a = await send('POST', '/library/bin/restore', bodyOf(list)); setBusy(false); if (a.error !== null) onFailed(a.error); else onChanged(`${plural(list.length, 'file')} back in ${list.length === 1 ? 'its place' : 'their places'}.`) }
  const drop = async (list: Item[]) => { setBusy(true); const a = await send<{ deleted: number }>('POST', '/library/bin/delete-for-good', bodyOf(list)); setBusy(false); setAsk(null); if (a.error !== null) onFailed(a.error); else onChanged(`${plural(a.data.deleted, 'file')} deleted for good.`) }
  if (error) return <Banner tone="danger" title="The bin could not be read.">{error}</Banner>
  if (!items) return <Skeleton height={200} radius={10} />
  const chosen = items.filter(i => picked.includes(i.id)), held = busy ? 'Working…' : null, noPurge = status !== 'authed' || has(PURGE_PERMISSION) ? held : PURGE_HELD
  return <>
    <div className={s.find}><h2 className={s.binHead}>Bin</h2><span className={s.count}>{plural(items.length, 'file')}</span><span className={s.grow} />
      {chosen.length > 0 && <><Button size="sm" touch={narrow} variant="secondary" heldReason={held} onClick={() => void back(chosen)}><RotateCcw size={14} aria-hidden />Put {chosen.length} back</Button><Button size="sm" touch={narrow} variant="danger-outline" heldReason={noPurge} onClick={() => setAsk(chosen)}><Trash2 size={14} aria-hidden />Delete {chosen.length} for good</Button></>}</div>
    {items.length ? <ul className={s.binList}>{items.map(i => <li key={i.id}><Checkbox checked={picked.includes(i.id)} aria-label={`Tick ${i.name}`} onChange={() => setPicked(p => (p.includes(i.id) ? p.filter(x => x !== i.id) : [...p, i.id]))} /><span className={s.usedShot}><Picture source={{ url: i.url, kind: i.kind === 'video' && i.url ? 'photo' : i.kind }} px={64} /></span><span className={s.usedWords}><b title={i.name}>{i.name}</b><small>{i.from ? `From ${i.from}` : 'From the library'} · deleted {dayWords(i.deletedAt)}</small></span>
      <Button size="sm" touch={narrow} variant="secondary" heldReason={held} onClick={() => void back([i])}><RotateCcw size={14} aria-hidden />Put back</Button><Button size="sm" touch={narrow} variant="quiet" heldReason={noPurge} onClick={() => setAsk([i])}>Delete for good</Button></li>)}</ul> : <p className={s.none}><b>The bin is empty.</b></p>}
    {ask && <Modal open onClose={() => setAsk(null)} size="sm" sheet title={`Delete ${ask.length === 1 ? ask[0].name : plural(ask.length, 'file')} for good?`} footer={<><Button variant="secondary" onClick={() => setAsk(null)}>Keep in the bin</Button><Button variant="danger" heldReason={noPurge} onClick={() => void drop(ask)}><Trash2 size={14} aria-hidden />Delete for good</Button></>}><p className={s.say}>There is no way back after this. Photos that a channel shows today stay on sale there.</p></Modal>}
  </>
}
