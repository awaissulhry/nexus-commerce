'use client'

import { PackagePlus, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { SuggestField } from '../../../../../lib/suggest-field/SuggestField'
import { Button, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import type { LooseChoices, LooseItem, Uom } from '../api'
import { useStockWords } from '../../words'

export interface LooseLine {
  readonly key: string
  readonly item: LooseItem
  readonly colourId: string
  readonly quantity: string
  readonly uom: Uom
  readonly hides: string
}
export interface LooseState {
  readonly sites: readonly { readonly id: string; readonly name: string }[]
  readonly siteId: string
  readonly choices: LooseChoices | null
  readonly supplier: { readonly id: string; readonly name: string } | null
  readonly supplierQ: string
  readonly itemQ: string
  /** Which box asks now: its answers stand open under it. */
  readonly asking: 'supplier' | 'item' | null
  readonly lines: readonly LooseLine[]
  readonly paper: string
  readonly note: string
  readonly busy: boolean
  readonly problem: string | null
}
export interface LooseActions {
  readonly onSite: (siteId: string) => void
  readonly onFindSupplier: (q: string | null) => void
  readonly onSupplier: (supplier: { readonly id: string; readonly name: string }) => void
  readonly onFindItem: (q: string | null) => void
  readonly onItem: (item: LooseItem) => void
  readonly onLine: (key: string, next: Partial<LooseLine> | null) => void
  readonly onText: (next: { readonly paper?: string; readonly note?: string }) => void
  readonly onPress: () => void
  readonly onClose: () => void
}

/** "Goods without an order…": who brought it, what, how many. It waits aside until the buyer says which order it is, or sends it back. */
export function LooseWindow({ state, held, actions }: { readonly state: LooseState; readonly held: string | null; readonly actions: LooseActions }) {
  const t = useStockWords()
  const { choices } = state
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      width={760}
      icon={PackagePlus}
      tone="yellow"
      title={t('loose.title')}
      subtitle={t('loose.hint')}
      closeHeld={state.busy ? t('busy') : null}
      act={{ words: t('loose.press'), onAct: actions.onPress, held, busy: state.busy }}
      more={<span className="fw-bn-foot">{t('loose.back')}</span>}
    >
      <div className="fw-bn-stack">
        {state.problem ? <Banner tone="danger" title={state.problem} /> : null}
        {state.sites.length > 1 ? (
          <Field label={t('loose.site')}>
            <Select value={state.siteId} onChange={(event) => actions.onSite(event.target.value)}>
              {state.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {choices === null ? <Skeleton height={48} /> : null}
        <Field label={t('loose.who')}>
          {state.supplier ? (
            <span className="fw-sn-photo">
              <b>{state.supplier.name}</b>
              <Button size="sm" variant="quiet" aria-label={t('loose.another')} onClick={() => actions.onFindSupplier('')}>
                <X size={12} aria-hidden />
              </Button>
            </span>
          ) : (
            <SuggestField
              value={state.supplierQ}
              onChange={actions.onFindSupplier}
              open={state.asking === 'supplier' && choices !== null}
              items={(choices?.suppliers ?? []).map((supplier) => ({ id: supplier.id, name: supplier.name, desc: supplier.code, onSelect: () => actions.onSupplier({ id: supplier.id, name: supplier.name }) }))}
              note={choices?.suppliers.length === 0 ? t('loose.nobody') : undefined}
              ariaLabel={t('loose.who')}
              placeholder={t('loose.whoType')}
            />
          )}
        </Field>
        {state.lines.length > 0 ? (
          <ul className="fw-sn-loose">
            {state.lines.map((line) => (
              <li key={line.key}>
                <b>{line.item.name}</b>
                {line.item.colours.length > 0 ? (
                  <Select size="sm" aria-label={t('loose.colourOf', { thing: line.item.name })} value={line.colourId} onChange={(event) => actions.onLine(line.key, { colourId: event.target.value })}>
                    <option value="">{t('loose.colour')}</option>
                    {line.item.colours.map((colour) => (
                      <option key={colour.id} value={colour.id}>
                        {colour.name}
                      </option>
                    ))}
                  </Select>
                ) : null}
                <Input size="sm" inputMode="decimal" className="fw-sn-number" aria-label={t('came.howManyOf', { thing: line.item.name })} value={line.quantity} onChange={(event) => actions.onLine(line.key, { quantity: event.target.value })} />
                <Select size="sm" aria-label={t('loose.unitOf', { thing: line.item.name })} value={line.uom} onChange={(event) => actions.onLine(line.key, { uom: event.target.value as Uom })}>
                  {line.item.uoms.map((uom) => (
                    <option key={uom} value={uom}>
                      {t(`uom.${uom}`)}
                    </option>
                  ))}
                </Select>
                {line.item.tracking === 'HIDE' ? <Input size="sm" inputMode="numeric" className="fw-sn-number" suffix={t('loose.hidesWord')} aria-label={t('leather.sumHides')} value={line.hides} onChange={(event) => actions.onLine(line.key, { hides: event.target.value })} /> : null}
                <Button size="sm" variant="quiet" aria-label={t('loose.remove', { thing: line.item.name })} onClick={() => actions.onLine(line.key, null)}>
                  <X size={14} aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <Field label={t('loose.what')}>
          <SuggestField
            value={state.itemQ}
            onChange={actions.onFindItem}
            open={state.asking === 'item' && choices !== null}
            items={(choices?.items ?? []).map((item) => ({ id: item.id, name: item.name, desc: item.code, onSelect: () => actions.onItem(item) }))}
            note={choices?.items.length === 0 ? t('loose.nothing') : undefined}
            ariaLabel={t('loose.what')}
            placeholder={t('loose.whatType')}
          />
        </Field>
        <div className="fw-bn-two">
          <Field label={t('came.paper')}>
            <Input value={state.paper} maxLength={60} placeholder={t('came.paperExample')} onChange={(event) => actions.onText({ paper: event.target.value })} />
          </Field>
          <Field label={t('loose.note')}>
            <Input value={state.note} maxLength={500} onChange={(event) => actions.onText({ note: event.target.value })} />
          </Field>
        </div>
        {choices ? <p className="fw-bn-hint">{t('loose.waits', { place: choices.waitsAt?.code ?? t('wrong.holdPlace') })}</p> : null}
      </div>
    </WindowShell>
  )
}
