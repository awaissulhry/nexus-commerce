'use client'

import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import { TypedInput } from '../../../../../../lib/typed-cell/TypedInput'
import { OTHER_COST_KINDS, type OtherCostRow } from '../api'
import type { Words } from '../model'
import { amountOf, amountShown, kindOf, OTHER_NAME_MAX, type OtherDraft } from '../other'
import '../cost.css'

/**
 * owb-pd-lm6 (S4 look match; prototype cost.js prodCostTab › sheet, the rows `csub cx` and `chgadd cxadd`; walk 101) — the product's
 * other costs of one piece under the group row "Other costs" of "Cost of one piece, now": one row per cost (name · kind · € amount ·
 * × "Take <name> out"; a field acts when you leave it, a kind when you pick it), and under the table the row "Another cost of one
 * piece, for example: Agent’s commission · kind · € 0.00 · + Add a cost" (what is typed stays when the press is refused). Without
 * costing.sheets.manage the rows are plain words and the add row is not there. Draws its model; fetches nothing.
 */

export interface OtherCostsModel {
  readonly state: 'reading' | 'failed' | 'ready'
  readonly rows: readonly OtherCostRow[]
  /** costing.sheets.manage: the rows are fields and the add row shows. */
  readonly change: boolean
  readonly draft: OtherDraft
  readonly busy: boolean
  /** A refused press or write, in words (under the add row). */
  readonly problem: Words | null
  readonly money: (amount: string | null | undefined) => string
}

export interface OtherCostsActions {
  readonly onDraft: (patch: Partial<OtherDraft>) => void
  readonly onAdd: () => void
  /** 'refused': the old value stays (the field shows it again), also when the server did not take it; 'sent' / 'same': nothing to undo. */
  readonly onChange: (row: OtherCostRow, field: 'name' | 'category' | 'amount', typed: string) => 'refused' | 'sent' | 'same' | Promise<'refused' | 'sent' | 'same'>
  readonly onRemove: (row: OtherCostRow) => void
  readonly onRetry: () => void
}

/** The rows of the table (inside its tbody), after the group row "Other costs". */
export function OtherCostRows({ model, actions }: { model: OtherCostsModel; actions: OtherCostsActions }) {
  const t = useT('products-cost')
  if (model.state === 'reading')
    return (
      <tr className="fw-ct-sub">
        <td colSpan={4}>
          <Skeleton height={20} />
        </td>
      </tr>
    )
  if (model.state === 'failed')
    return (
      <tr className="fw-ct-sub">
        <td colSpan={4}>
          <span className="fw-ct-name">
            {t('other.failed')}
            <Button size="sm" variant="quiet" onClick={actions.onRetry}>
              {t('common.retry')}
            </Button>
          </span>
        </td>
      </tr>
    )
  return (
    <>
      {model.rows.map((row) =>
        model.change ? (
          <EditRow key={row.id} row={row} busy={model.busy} actions={actions} />
        ) : (
          <tr key={row.id} className="fw-ct-sub">
            <td>{row.name}</td>
            <td>{t(`other.kind.${kindOf(row.category)}`)}</td>
            <td className="fw-ct-num">{model.money(row.amount)}</td>
            <td />
          </tr>
        ),
      )}
    </>
  )
}

function EditRow({ row, busy, actions }: { row: OtherCostRow; busy: boolean; actions: OtherCostsActions }) {
  const t = useT('products-cost')
  const [kind, setKind] = useState(kindOf(row.category))
  useEffect(() => setKind(kindOf(row.category)), [row.category, row.version])
  return (
    <tr className="fw-ct-sub fw-ct-cx">
      <td className="fw-ct-cx-name">
        <TypedInput
          of={`${row.id}:name`}
          size="sm"
          maxLength={OTHER_NAME_MAX}
          what={t('other.nameOf')}
          says={row.name}
          back
          onWrite={async (text) => (await actions.onChange(row, 'name', text)) !== 'refused'}
        />
      </td>
      <td className="fw-ct-cx-kind">
        <Select
          size="sm"
          value={kind}
          disabled={busy}
          aria-label={t('other.kindOf', { name: row.name })}
          onChange={(event) => {
            setKind(kindOf(event.target.value))
            void Promise.resolve(actions.onChange(row, 'category', event.target.value)).then((answer) => answer === 'refused' && setKind(kindOf(row.category)))
          }}
        >
          {OTHER_COST_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`other.kind.${kind}`)}
            </option>
          ))}
        </Select>
      </td>
      <td className="fw-ct-num fw-ct-cx-amount">
        <TypedInput
          of={`${row.id}:amount`}
          size="sm"
          prefix="€"
          className="fw-money-input"
          inputMode="decimal"
          maxLength={12}
          what={t('other.amountOf', { name: row.name })}
          says={amountShown(row.amount)}
          plain={(text) => {
            const typed = amountOf(text)
            return typed === null ? text.trim() : amountShown(typed)
          }}
          back
          onWrite={async (text) => (await actions.onChange(row, 'amount', text)) !== 'refused'}
        />
      </td>
      <td className="fw-ct-cx-out">
        <Button size="sm" variant="quiet" aria-label={t('other.remove', { name: row.name })} heldReason={busy ? t('other.busy') : null} onClick={() => actions.onRemove(row)}>
          <X size={14} aria-hidden />
        </Button>
      </td>
    </tr>
  )
}

/** The row "Another cost of one piece …" under the table, and a refusal under it. */
export function OtherCostAdd({ model, actions }: { model: OtherCostsModel; actions: OtherCostsActions }) {
  const t = useT('products-cost')
  if (!model.change || model.state !== 'ready') return model.problem ? <Banner tone="danger" title={t(model.problem.key, model.problem.params)} /> : null
  return (
    <div className="fw-ct-add-room">
      <form
        className="fw-ct-add"
        onSubmit={(event) => {
          event.preventDefault()
          actions.onAdd()
        }}
      >
        <span className="fw-ct-add-name">
          <Input size="sm" value={model.draft.name} maxLength={OTHER_NAME_MAX} placeholder={t('other.newPlaceholder')} aria-label={t('other.newName')} onChange={(event) => actions.onDraft({ name: event.target.value })} />
        </span>
        <span className="fw-ct-add-kind">
          <Select size="sm" value={model.draft.category} aria-label={t('other.newKind')} onChange={(event) => actions.onDraft({ category: kindOf(event.target.value) })}>
            {OTHER_COST_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`other.kind.${kind}`)}
              </option>
            ))}
          </Select>
        </span>
        <span className="fw-ct-add-amount">
          <Input size="sm" prefix="€" affix="outside" className="fw-money-input" inputMode="decimal" maxLength={12} value={model.draft.amount} placeholder="0.00" aria-label={t('other.newAmount')} onChange={(event) => actions.onDraft({ amount: event.target.value })} />
        </span>
        <Button type="submit" size="sm" heldReason={model.busy ? t('other.busy') : null}>
          <Plus size={13} aria-hidden /> {t('other.add')}
        </Button>
      </form>
      {model.problem && (
        <p className="fw-ct-add-problem" role="alert">
          {t(model.problem.key, model.problem.params)}
        </p>
      )}
    </div>
  )
}
