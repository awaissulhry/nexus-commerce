'use client'

/**
 * "The eBay item" in the window of one eBay listing (24 December 2026): three repairs that lived in the right-click menu of the
 * old eBay page. Each looks first and shows old → new; then a person says yes. What goes to eBay is off until it is switched on.
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Banner, Modal, useNarrow, useToast } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { send } from '../../products/_tabs/api'
import { plural } from '../../products/_tabs/places'
import { UndoMessage } from '../../products/next/UndoMessage'
import s from './listings.module.css'

type Kind = 'skus' | 'names' | 'labels'
interface Plan { kind: Kind; item: string; rows: Array<{ what: string; from: string | null; to: string | null; note: string | null }>; same: number; stop: string | null; held: string | null; note: string | null; token: string }
const REPAIRS: Record<Kind, { verb: string; about: string; yes: string; ask: string }> = {
  skus: { verb: 'Read the true SKUs again', about: 'Nexus looks which SKU each size has at eBay. Saved in Nexus only.', yes: 'Save in Nexus', ask: 'Nexus saves the SKUs that eBay has. eBay is not changed.' },
  names: { verb: 'Change size names on eBay…', about: '“Size” becomes “Taglia”. Buyers see it.', yes: 'Change on eBay', ask: 'Buyers see the new names at once. Prices and pieces stay.' },
  labels: { verb: 'Change SKUs there…', about: 'eBay gets the SKUs of Nexus.', yes: 'Change on eBay', ask: 'eBay gets these SKUs at once. Prices and pieces stay.' },
}
export function EbayRepairs({ listingId, onChanged }: { listingId: string | null; onChanged: () => void }) {
  const [kind, setKind] = useState<Kind | null>(null), narrow = useNarrow(), may = usePermission('products.publish')
  const held = !may ? 'You do not have the right to publish. Ask an owner.' : listingId ? null : 'This listing has no item number at eBay yet.'
  return (
    <section className={s.repairs} aria-label="The eBay item">
      <h3>The eBay item</h3>
      {(Object.keys(REPAIRS) as Kind[]).map((k) => <div key={k}><Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={held} onClick={() => setKind(k)}>{REPAIRS[k].verb}</Button><span>{REPAIRS[k].about}</span></div>)}
      {kind && listingId && <RepairWindow key={kind} kind={kind} listingId={listingId} onClose={() => setKind(null)} onDone={onChanged} />}
    </section>
  )
}
function RepairWindow({ kind, listingId, onClose, onDone }: { kind: Kind; listingId: string; onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), asked = useRef(false), narrow = useNarrow(), { toast } = useToast(), about = REPAIRS[kind]
  const look = async () => { setProblem(null); setPlan(null); setBusy('Nexus asks eBay…'); const a = await send<Plan>(`/products-tabs/ebay-item/${listingId}/${kind}`, {}); setBusy(null); if (a.data === null) setProblem(a.error); else setPlan(a.data) }
  // Opening the window asks eBay once, also when React runs the effect twice.
  useEffect(() => { if (!asked.current) { asked.current = true; void look() } }) // eslint-disable-line react-hooks/exhaustive-deps
  const go = async () => {
    if (!plan) return
    setBusy(kind === 'skus' ? 'Saving…' : 'eBay is told…')
    const a = await send<{ words: string; undo: string | null }>(`/products-tabs/ebay-item/${listingId}/${kind}/do`, { token: plan.token })
    setBusy(null)
    if (a.data === null) { setProblem(a.error); return }
    const { words, undo } = a.data
    toast(undo ? <UndoMessage words={words} onUndo={async () => { const b = await send(`/products-tabs/ebay-item-undo/${undo}`, {}); onDone(); return b.error }} /> : words, 'success', { duration: 12_000 })
    onDone(); onClose()
  }
  return (
    <Modal open onClose={onClose} size="lg" sheet={narrow} title={about.verb.replace('…', '')} subtitle={plan ? `eBay item ${plan.item}` : undefined}
      footer={<><span className="grow" /><Button touch={narrow} onClick={onClose}>Not now</Button><Button touch={narrow} variant="primary" heldReason={busy ?? plan?.stop ?? plan?.held ?? (plan ? null : 'Nexus must look first.')} onClick={() => void go()}>{about.yes}</Button></>}>
      <div className={s.repairBody}>
        {problem && <Banner tone="danger" action={<Button size="sm" onClick={() => void look()}>Look again</Button>}>{problem}</Banner>}
        {!plan && !problem && <><p role="status">{busy}</p><Skeleton height={36} /><Skeleton height={36} /></>}
        {plan && (
          <>
            {plan.stop ? <Banner tone="info">{plan.stop}</Banner> : plan.held ? <Banner tone="warning">{plan.held}</Banner> : <p>{about.ask}</p>}
            {plan.rows.length > 0 && <ul className={s.repairRows} aria-label="What would change">{plan.rows.map((r, i) => <li key={i}><b>{r.what}</b><span>{r.from ?? 'no SKU'}</span>{(r.to || r.from) && <><ArrowRight size={14} aria-label="becomes" /><strong>{r.to ?? 'gone'}</strong></>}{r.note && <small>{r.note}</small>}</li>)}</ul>}
            {plan.same > 0 && <p>{plural(plan.same, 'other')} {plan.same === 1 ? 'is' : 'are'} right already.</p>}
            {plan.note && !plan.stop && <p>{plan.note}</p>}
          </>
        )}
      </div>
    </Modal>
  )
}
