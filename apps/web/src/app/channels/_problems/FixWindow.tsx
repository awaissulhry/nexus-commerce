'use client'

/** "Fill in “Material” for 9 products" — one line for each product: what we know, the suggested value, and why one cannot be filled in. */
import { useEffect, useMemo, useState } from 'react'
import { RotateCcw, Send } from 'lucide-react'
import { Banner, Listbox, Modal, Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Checkbox, Input, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { send } from '../_lib/api'
import { productHref } from '../_lib/productHref'
import type { FixAnswer, FixLook } from '../_lib/types'
import { count, plural } from '../_lib/words'
import s from '../_parts/windows.module.css'

export function FixWindow({ accountId, problem, onClose, onDone }: { accountId: string; problem: { key: string; title: string } | null; onClose: () => void; onDone: (words: string) => void }) {
  const key = problem?.key ?? null
  const [look, setLook] = useState<FixLook | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [refused, setRefused] = useState<Record<string, string>>({})
  const [keep, setKeep] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!key) return
    let mine = true
    setLook(null); setError(null); setRefused({}); setKeep(true)
    void send<FixLook>('POST', '/channel-desk/problems/fix/look', { accountId, key }).then(({ data, error: no }) => {
      if (!mine) return
      setLook(data); setError(no)
      if (data) setValues(Object.fromEntries(data.rows.map((r) => [r.listingId, r.value])))
    })
    return () => { mine = false }
  }, [accountId, key])
  const ready = useMemo(() => (look?.rows ?? []).filter((r) => !r.held && values[r.listingId]?.trim()), [look, values])
  const canKeep = look?.rows.some((r) => r.canKeep) ?? false
  // No row can be filled in here: then the way out is each product's own sheet, not a grey button.
  const none = !!look && look.rows.length > 0 && look.rows.every((r) => r.held)
  const save = async () => {
    if (!look || !key) return
    setBusy(true); setRefused({})
    const { data, error: no } = await send<FixAnswer>('POST', '/channel-desk/problems/fix', { accountId, key, keep: keep && canKeep, values: ready.map((r) => ({ listingId: r.listingId, value: values[r.listingId].trim() })) }, crypto.randomUUID())
    setBusy(false)
    if (!data) { setError(no); return }
    const parts = [data.sent ? `${plural(data.sent, 'change')} ${data.sent === 1 ? 'goes' : 'go'} to ${look.place} now.` : '', data.needPublish ? `${plural(data.needPublish, 'product')} ${data.needPublish === 1 ? 'needs' : 'need'} Publish: nothing waited for ${data.needPublish === 1 ? 'it' : 'them'}.` : '']
    if (data.saved) onDone([`“${look.words}” is saved for ${plural(data.saved, 'product')}.`, ...parts].filter(Boolean).join(' '))
    if (data.refused.length === 0) onClose()
    else setRefused(Object.fromEntries(data.refused.map((r) => [r.listingId, r.words])))
  }
  const held = busy ? 'Saving…' : !look ? 'Nexus reads the products first' : none ? 'Open the products: it cannot be filled in here' : ready.length === 0 ? 'Type a value first' : null
  return (
    <Modal open={!!problem} onClose={onClose} size="lg" busy={busy} title={look ? `Fill in “${look.words}” for ${plural(look.rows.length, 'product')}` : problem?.title}
      subtitle={look ? none ? `${look.place} asks for it.` : `${look.place} asks for it. The suggestions come from your own data. Change what is wrong, then send.` : undefined}
      footer={<>
        <span className={s.rule}>{look && !none && <Checkbox checked={keep && canKeep} disabled={!canKeep} onChange={(e) => setKeep(e.target.checked)} label="Fill it in like this for new products too" title={canKeep ? undefined : 'This field does not use your value list'} />}</span>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" heldReason={held} onClick={() => void save()}><Send size={14} aria-hidden /> Save and send {ready.length > 0 ? count(ready.length) : ''}</Button>
      </>}>
      <div className={s.again}>
      {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
      {!look && !error && <Skeleton height={260} />}
      {none && <Banner tone="warning" title="This cannot be filled in here">Press a name: its sheet opens, and there you can choose the category and fill in the field.</Banner>}
      {look && (
        <GridDensityProvider value="compact">
          <div className={s.fix}>
            <div className={s.fixHead} aria-hidden><span>Product</span><span>What we know</span><span>{look.words} on {look.place}</span></div>
            {look.rows.map((r) => {
              const value = values[r.listingId] ?? '', set = (v: string) => setValues((all) => ({ ...all, [r.listingId]: v }))
              const label = `${look.words} of ${r.name}, ${r.detail}`
              const no = refused[r.listingId] ?? r.held
              return (
                <div key={r.listingId} className={s.fixRow}>
                  <span className={s.who}><Thumbnail src={r.photo} alt="" /><span>{r.held ? <Link className={s.name} href={productHref(r, look.channel) ?? ''} title={r.name}>{r.name}</Link> : <b title={r.name}>{r.name}</b>}<small>{r.detail}</small></span></span>
                  <span className={s.quiet}>{r.known ?? 'Nexus knows nothing for it'}</span>
                  <span className={s.value}>
                    {/* The channel takes only the words of its list; a suggestion that is not one of them is shown as such. */}
                    {r.options.length > 0 && !r.held
                      ? <Listbox size="sm" width="100%" ariaLabel={label} value={value} onChange={set} options={[...(value && !r.options.includes(value) ? [{ value, label: `${value} (not in the list)` }] : [{ value: '', label: 'Choose' }]), ...r.options.map((o) => ({ value: o, label: o }))]} />
                      : <Input size="sm" aria-label={label} value={value} disabled={!!r.held} onChange={(e) => set(e.target.value)} />}
                    {no ? <small data-tone="bad">{no}</small>
                      : r.suggested && value !== r.suggested ? <span><Button size="xs" variant="link" onClick={() => set(r.suggested!)}><RotateCcw size={11} aria-hidden /> Take “{r.suggested}” again</Button></span>
                      : r.from ? <small>from {r.from}</small> : null}
                  </span>
                </div>
              )
            })}
          </div>
        </GridDensityProvider>
      )}
      </div>
    </Modal>
  )
}
