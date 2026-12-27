'use client'

/**
 * ISR v2 ST-14 — the Routes & policies dialogs (board S16):
 *
 *   usePolicyDialog     one policy change asks once (warning tone for a hold): the board's "Hold stock sync of Amazon GB?"
 *                       with the old KILL-SWITCH words and its three points, then POST /sync-control/policies. The main
 *                       page's held banners and channel table, and the policies card, all use this one dialog.
 *                       "Why (written to History)" is drawn held: the policy write keeps no reason yet (RULINGS L6).
 *   MarketSourcesDialog the "Sells from" list of one market (Amazon EU: one list for the group): the Matrix's own picker,
 *                       a dry run first ("Changes the default for 18 listings"), saved on your yes
 *                       (POST /sync-control/market-sources, the Matrix's route).
 */
import { useCallback, useEffect, useState } from 'react'
import { Pause } from 'lucide-react'
import { Banner, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import type { MatrixLocation } from '@/app/products/[id]/edit/_studio/matrix/contract'
import { SellsFromPicker } from '@/app/products/[id]/edit/_studio/matrix/SellsFromPicker'
import { activeWarehouses, dryRunSentence, marketSavedSentence } from '@/app/products/[id]/edit/_studio/matrix/sellsFrom'
import { postMarketSources, type MarketSourcesAnswer } from '@/app/products/[id]/edit/_studio/matrix/source'
import { comingLater } from '../../_lib/heldWords'
import { postSyncPolicy } from './syncApi'
import { policyDialogWords, type PolicyAsk, type SellsFromRow } from './syncRulesModel'
import type { SyncLocation } from './syncModel'
import { numbersAgainWords } from '../sync-control/sync-control-shared'
import s from './sync.module.css'

export const WHY_LATER = comingLater('a reason for the change. History shows who and when')

export interface UsePolicyDialogOptions {
  notify: (msg: string) => void
  onSaved: () => void
}

/** One policy dialog per page: `save(ask)` opens it; `dialog` renders it. */
export function usePolicyDialog({ notify, onSaved }: UsePolicyDialogOptions) {
  const [ask, setAsk] = useState<PolicyAsk | null>(null)
  const [busy, setBusy] = useState(false)
  const save = useCallback((next: PolicyAsk) => setAsk(next), [])
  const close = useCallback(() => { if (!busy) setAsk(null) }, [busy])

  const confirm = useCallback(async () => {
    if (!ask) return
    const words = policyDialogWords(ask)
    setBusy(true)
    try {
      const { status, body } = await postSyncPolicy({
        channel: ask.channel, marketplace: ask.marketplace, ...(ask.channelConnectionId ? { channelConnectionId: ask.channelConnectionId } : {}), ...ask.patch,
      })
      const data = (body ?? {}) as { error?: string; recascadeQueued?: number }
      if (status < 200 || status >= 300) throw new Error(data.error ?? `HTTP ${status}`)
      notify(`Policy saved for ${words.scope}${data.recascadeQueued ? `: ${numbersAgainWords(data.recascadeQueued)}` : ''}.`)
      onSaved()
    } catch (e) {
      notify(`Policy save failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
      setAsk(null)
    }
  }, [ask, notify, onSaved])

  const words = ask ? policyDialogWords(ask) : null
  const dialog = ask && words ? (
    <Modal open onClose={close} size="sm" title={words.title} subtitle={words.subtitle}
      footer={<>
        <Button onClick={close} heldReason={busy ? 'Saving…' : null}>Cancel</Button>
        <Button variant={words.tone === 'warning' ? 'warning' : 'primary'} onClick={() => void confirm()} heldReason={busy ? 'Saving…' : null}>
          {ask.patch.pushesPaused === true && <Pause size={13} aria-hidden />} {words.confirmLabel}
        </Button>
      </>}>
      <div className={s.dialogBody}>
        {words.sentences.map((t) => <p key={t}>{t}</p>)}
        {words.points.length > 0 && (
          <ol className={s.points}>
            {words.points.map((t, i) => <li key={t}><span className={s.pointNo} aria-hidden>{i + 1}</span>{t}</li>)}
          </ol>
        )}
        <label className={s.fieldLabel}>
          <span>Why (written to History)</span>
          <Input size="sm" disabled placeholder="Optional" aria-describedby="policy-why-later" />
          <span id="policy-why-later" className={s.muted}>{WHY_LATER}</span>
        </label>
      </div>
    </Modal>
  ) : null
  return { save, dialog, busy }
}

/** The overview's locations as the Matrix's picker reads them. */
export const pickerLocations = (locations: readonly SyncLocation[]): MatrixLocation[] =>
  locations.filter((l) => l.type === 'WAREHOUSE').map((l) => ({ code: l.code, name: l.name, active: l.isActive }))

export interface MarketSourcesDialogProps {
  row: SellsFromRow
  locations: readonly SyncLocation[]
  onClose: () => void
  notify: (msg: string) => void
  onSaved: () => void
}

/** The Sells from list of one market: a dry run first, saved on your yes. */
export function MarketSourcesDialog({ row, locations, onClose, notify, onSaved }: MarketSourcesDialogProps) {
  const picker = pickerLocations(locations)
  const units = new Map(locations.map((l) => [l.code, l.stockUnits]))
  // What the window opened with: a warehouse of the list that is switched off is not shown, and that alone is no change of a person.
  const [opened] = useState<string[]>(() => row.codes.filter((c) => activeWarehouses(picker).some((l) => l.code === c)))
  const [draft, setDraft] = useState<string[]>(opened)
  const [dry, setDry] = useState<{ answer: MarketSourcesAnswer | null; error: string | null }>({ answer: null, error: null })
  const [busy, setBusy] = useState(false)
  const body = { channel: row.channel, marketplace: row.marketplace }

  // The dry run: what saving this list would change (which listings follow it, which products keep their own).
  useEffect(() => {
    const ctl = new AbortController()
    const t = window.setTimeout(() => {
      postMarketSources({ ...body, codes: draft, dryRun: true }, { signal: ctl.signal })
        .then((answer) => setDry({ answer, error: null }))
        .catch((e) => { if (!ctl.signal.aborted) setDry({ answer: null, error: e instanceof Error ? e.message : String(e) }) })
    }, 250)
    return () => { window.clearTimeout(t); ctl.abort() }
  },[draft.join(','), row.channel, row.marketplace])

  const write = async (codes: string[]) => {
    setBusy(true)
    try {
      const a = await postMarketSources({ ...body, codes })
      notify(codes.length
        ? `${marketSavedSentence(row.label, codes, a.listings)}${a.recascadeQueued ? `; ${numbersAgainWords(a.recascadeQueued)}` : ''}.`
        : `${row.label}: no own list now — the location routes decide${a.recascadeQueued ? `; ${numbersAgainWords(a.recascadeQueued)}` : ''}.`)
      onSaved()
      onClose()
    } catch (e) {
      notify(`Sells from save failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const same = draft.join(',') === opened.join(',')
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="sm" title={`Sells from · ${row.label}`}
      subtitle={row.groupMarkets.length ? `${row.groupMarkets.join(' · ')} · one list for the group` : 'Every product of this market'}
      footer={<>
        {row.codes.length > 0 && <Button variant="ghost" heldReason={busy ? 'Saving…' : null} onClick={() => void write([])}>Remove the list</Button>}
        <Button onClick={onClose} heldReason={busy ? 'Saving…' : null}>Cancel</Button>
        <Button variant="primary" heldReason={busy ? 'Saving…' : same ? 'Nothing changed' : draft.length === 0 ? 'Tick at least one warehouse' : null} onClick={() => void write(draft)}>Save</Button>
      </>}>
      <div className={s.dialogBody}>
        <SellsFromPicker label={`Sells from · ${row.label}`} locations={picker} value={draft} onChange={setDraft} unitsOf={(code) => units.get(code) ?? 0} autoFocusFirst />
        <p className={s.muted}>Ticked warehouses sell, the top one first. Listings show the sum. The same list also decides the sale location of an order.</p>
        {dry.answer && <p className={s.small}>{dryRunSentence(dry.answer)}</p>}
        {dry.error && <Banner tone="warning" title={dry.error} />}
      </div>
    </Modal>
  )
}
