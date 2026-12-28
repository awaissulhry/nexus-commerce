'use client'

/** The window before a budget or placement rule is deleted for ever. The archive keeps all of it, so it is offered here too. */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, Check } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { many } from '../../_parts/money/format'
import { emitAdsChange } from '../_shared/adsBus'
import type { BidRuleRow } from '../bid/rules/bidRulesModel'
import { call } from '../dayparting/_data/api'
import { nameOf } from '../_rules/EndWindow'
import type { Said } from './said'
import { moneyOf, type MoneyKind } from './rules'

export function DeleteRules({ kind, rows, onArchive, onSaid, after, onClose }: { kind: MoneyKind; rows: readonly BidRuleRow[]; onArchive: (rows: BidRuleRow[]) => void; onSaid: (s: Said) => void; after: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false), one = rows.length === 1, open = rows.filter((r) => !r.archived), changed = rows.reduce((a, r) => a + r.last7d.written, 0), camps = rows.reduce((a, r) => a + moneyOf(r).money.campaignIds.length, 0)
  const remove = async (list: readonly BidRuleRow[]): Promise<void> => {
    setBusy(true)
    const bad: Array<{ r: BidRuleRow; words: string }> = []
    for (const r of list) { const a = await call('DELETE', `automation-rules/${encodeURIComponent(r.id)}`); if (!a.ok) bad.push({ r, words: a.error }) }
    setBusy(false); onClose()
    const n = list.length - bad.length
    onSaid(bad.length ? { tone: 'warning', title: `${n} of ${list.length} ${list.length === 1 ? 'rule' : 'rules'} ${n === 1 ? 'is' : 'are'} deleted`, words: bad.map((b) => `“${b.r.name}” is still in the list: ${b.words}`).join(' '), action: { label: 'Try again', run: () => void remove(bad.map((b) => b.r)) } } : { tone: 'success', title: `${nameOf(list)} ${list.length === 1 ? 'is' : 'are'} deleted`, words: 'What it changed stays as it is.' })
    emitAdsChange('ads.rule.changed'); after()
  }
  const line = (ok: boolean, words: ReactNode) => <span className={`ads-check ${ok ? 'ok' : 'warn'}`}>{ok ? <Check size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}<span>{words}</span></span>
  return (
    <Modal open className="ads-m-top low" onClose={onClose} size="md" title={`Delete ${nameOf(rows)} for ever?`} subtitle="Archive hides a rule and keeps all of it. Delete does not."
      footer={<><Button onClick={onClose}>Cancel</Button>{open.length > 0 && <Button heldReason={busy ? 'Deleting' : null} onClick={() => { onClose(); onArchive(open) }}>Archive {one ? 'it' : 'them'}…</Button>}<Button variant="danger" heldReason={busy ? 'Deleting' : null} onClick={() => void remove(rows)}>Delete for ever</Button></>}>
      <div className="ads-col">{!one && <ul className="ads-m-names">{rows.map((r) => <li key={r.id}>{r.name}</li>)}</ul>}
        {line(false, `The ${one ? 'rule, its' : 'rules, their'} history and ${one ? 'its list' : 'their lists'} of ${many(camps, 'campaign')} are gone. This cannot be taken back.`)}
        {line(true, `${kind === 'budget' ? 'Budgets' : 'Places'} ${one ? 'it' : 'they'} changed stay as they are now${changed ? ` (${changed} in 7 days)` : ''}.`)}</div>
    </Modal>
  )
}
