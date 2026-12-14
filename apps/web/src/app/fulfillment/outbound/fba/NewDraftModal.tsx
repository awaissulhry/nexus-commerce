'use client'

/**
 * Outbound › FBA shipments — "New draft" (board O25, the New draft modal): From, To and the SKUs.
 *
 *     From [IT-MAIN ▾]   To [Amazon DE ▾]
 *     [Search a SKU or a name]
 *     [x] GALE-JKT-BLK-L  GALE Touring Jacket · Black · L
 *                                                   [Cancel] [Add 2 SKUs]
 *
 * The SKUs come from the catalogue search (`GET /api/products?search=`). The warehouses and the Amazon markets come with
 * the first SKU ticked (`GET /api/fba/inbound/send-draft`: active warehouses, markets with an Amazon account, the
 * defaults). "Add n SKUs" fills the ONE open draft of that From + To (postDraftAdd, keyed; it makes
 * one when there is none), then puts the SKUs in it at 0 units (`PATCH /api/fba/inbound/plans/:id`, the lines it had
 * kept). Nothing goes to Amazon: the draft stays in Nexus until "Send to Amazon".
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'

import type { FbaSendDraft } from '@nexus/shared/fba-send'

import { Banner, Field, Modal, Thumbnail } from '@/design-system/components'
import type { MediaChoice } from '@/design-system/lib/media-choice'
import { Button, Checkbox, Input, Select, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'

import { fetchSendDraft, patchDraft, postDraftAdd } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { FBA_ROUTES, readOnePlanAnswer } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { NEW_DRAFT, addedSkus, draftMarket, linesOfPlan, linesWithAdded, marketHeld, productChoices, productSearchUrl } from './fbaShipments'
import s from './fbaShipments.module.css'

export interface NewDraftModalProps {
  open: boolean
  /** Why "Add SKUs" is held (no permission); null = it may be pressed. */
  heldReason: string | null
  onClose: () => void
  /** The draft has the SKUs: the page opens it on its SKUs tab. */
  onCreated: (planId: string, skus: number) => void
}

export function NewDraftModal({ open, heldReason, onClose, onCreated }: NewDraftModalProps) {
  const [query, setQuery] = useState('')
  const [choices, setChoices] = useState<MediaChoice[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [picked, setPicked] = useState<ReadonlyMap<string, MediaChoice>>(new Map())
  const [facts, setFacts] = useState<FbaSendDraft | null>(null)
  const [from, setFrom] = useState('')
  const [market, setMarket] = useState('')
  const [busy, setBusy] = useState(false)
  /** The From / To / ticks re-read is on its way: what "Add" would use is not known yet. */
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Every opening starts empty.
  useEffect(() => {
    if (!open) return
    setQuery(''); setChoices([]); setPicked(new Map()); setFacts(null); setFrom(''); setMarket(''); setError(null); setSearchError(null)
  }, [open])

  // The catalogue search, 250 ms after the last key.
  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (q.length < 2) { setChoices([]); setSearching(false); return }
    const ctrl = new AbortController()
    setSearching(true); setSearchError(null)
    const t = setTimeout(() => {
      fetch(`${getBackendUrl()}${productSearchUrl(q)}`, { signal: ctrl.signal })
        .then(async (res) => {
          const body = await res.json().catch(() => null)
          if (!res.ok) throw new Error(`The search did not answer (HTTP ${res.status})`)
          setChoices(productChoices(body))
        })
        .catch((e: unknown) => { if (!ctrl.signal.aborted) setSearchError(e instanceof Error ? e.message : String(e)) })
        .finally(() => { if (!ctrl.signal.aborted) setSearching(false) })
    }, 250)
    return () => { ctrl.abort(); clearTimeout(t) }
  }, [open, query])

  // The warehouses, the markets and the SKUs' free units at From, read again when the ticks, From or To change.
  const ids = [...picked.keys()].sort().join(',')
  const seq = useRef(0)
  useEffect(() => {
    if (!open || !ids) { seq.current += 1; setFacts(null); setReading(false); return }
    const mine = ++seq.current
    setReading(true)
    fetchSendDraft({ productIds: ids.split(','), from: from || null, market: market || null })
      .then((next) => {
        if (mine !== seq.current) return
        setFacts(next)
        if (!from && next.from) setFrom(next.from.code)
        // The server's default (From's country, else IT) may have no Amazon account: then the first market that has one.
        const start = draftMarket(next, market)
        if (start !== market) setMarket(start)
      })
      .catch((e: unknown) => { if (mine === seq.current) setError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (mine === seq.current) setReading(false) })
  }, [open, ids, from, market])

  const toggle = useCallback((choice: MediaChoice) => {
    setError(null)
    setPicked((prev) => {
      const next = new Map(prev)
      if (next.has(choice.value)) next.delete(choice.value)
      else next.set(choice.value, choice)
      return next
    })
  }, [])

  const create = useCallback(async () => {
    if (!facts || reading || !from || !market || picked.size === 0 || marketHeld(facts, market)) return
    setBusy(true); setError(null)
    try {
      // The ONE open draft of this From + To (made when there is none); nothing goes to Amazon.
      const made = await postDraftAdd({ from, market, lines: [] })
      if (!made.ok) { setError(made.message); return }
      const res = await fetch(`${getBackendUrl()}${FBA_ROUTES.plan(made.planId)}`)
      const plan = readOnePlanAnswer(res.status, await res.json().catch(() => null))
      if (!plan) { setError('The draft is not there any more. Try again.'); return }
      const wanted = [...picked.keys()]
      const added = addedSkus(facts.skus, wanted, new Set(plan.lines.map((l) => l.productId)))
      if (added.length === 0) { setError(NEW_DRAFT.none(from)); return }
      const saved = await patchDraft(made.planId, { lines: linesWithAdded(linesOfPlan(plan), added) })
      if (!saved.ok) { setError(saved.message); return }
      onCreated(made.planId, added.length)
    } catch (e) {
      setError(`${e instanceof Error ? e.message : String(e)} Press Add SKUs again: the draft is made once.`)
    } finally {
      setBusy(false)
    }
  }, [facts, reading, from, market, picked, onCreated])

  const q = query.trim()
  const shown = [...picked.values(), ...choices.filter((c) => !picked.has(c.value))]
  const addHeld = heldReason ?? (busy ? 'Adding…' : picked.size === 0 ? NEW_DRAFT.noPick : reading || !facts ? NEW_DRAFT.reading(from || facts?.from?.code || null) : marketHeld(facts, market))
  const selectHeld = picked.size === 0 ? NEW_DRAFT.pickFirst : null

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={NEW_DRAFT.title}
      subtitle={NEW_DRAFT.subtitle}
      size="lg"
      closeHeld={busy ? 'Adding…' : null}
      footer={(
        <>
          <Button className={s.touch} onClick={onClose}>Cancel</Button>
          <Button className={s.touch} variant="primary" heldReason={addHeld} onClick={() => void create()}>{NEW_DRAFT.add(picked.size)}</Button>
        </>
      )}
    >
      <div className={s.newDraft}>
        {error && <Banner tone="danger" title="The draft was not made">{error}</Banner>}
        <div className={s.pair}>
          <Field label={NEW_DRAFT.from} hint={selectHeld ?? undefined}>
            <Select size="sm" value={from} aria-description={selectHeld ?? undefined} onChange={(e) => { if (!selectHeld) setFrom(e.target.value) }}>
              {!facts && <option value="">—</option>}
              {facts?.locations.map((l) => <option key={l.code} value={l.code}>{l.town ? `${l.code} · ${l.town}` : l.code}</option>)}
            </Select>
          </Field>
          <Field label={NEW_DRAFT.to}>
            <Select size="sm" value={market} aria-description={selectHeld ?? undefined} onChange={(e) => { if (!selectHeld) setMarket(e.target.value) }}>
              {!facts && <option value="">—</option>}
              {facts?.markets.map((m) => <option key={m.code} value={m.code}>{`Amazon ${m.code}`}</option>)}
            </Select>
          </Field>
        </div>
        <Input
          size="sm"
          type="search"
          aria-label={NEW_DRAFT.search}
          placeholder={NEW_DRAFT.search}
          leadingIcon={<Search size={13} aria-hidden />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {searchError && <Banner tone="danger">{searchError}</Banner>}
        <div className={s.pick} role="group" aria-label="SKUs">
          {shown.map((c) => (
            <div key={c.value} className={s.pickRow}>
              <Checkbox checked={picked.has(c.value)} onChange={() => toggle(c)} aria-label={`Add ${c.label}`} />
              <Thumbnail src={c.image ?? null} alt={c.detail ?? c.label} hoverPreview={false} />
              <span className={s.grow}>
                <span className={s.block}>{c.detail ?? c.label}</span>
                <span className="nds-cell-sku">{c.label}</span>
              </span>
            </div>
          ))}
          {searching && shown.length === 0 && <Skeleton height={36} />}
          {!searching && shown.length === 0 && <p className={s.note}>{q.length < 2 ? NEW_DRAFT.typeMore : NEW_DRAFT.noMatch}</p>}
        </div>
      </div>
    </Modal>
  )
}
