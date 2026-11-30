'use client'

import { useEffect, useRef, useState } from 'react'
import { CornerDownRight, Plus, ShieldCheck, X } from 'lucide-react'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { BomLine, BomLineInput, BomView, StyleView } from '../../api'
import { decimalInput, decimalText, editText, moneyText } from '../../model'
import type { StyleRecordActions, StyleRecordViewModel } from '../../record/record-model'
import { moveSeq } from '../bom-model'
import { customerHeld, depthHeld, lineRows, ready, type BomDepthActions, type BomDepthModel, type LineRow } from '../depth/model'
import { customerPicksOf, isCeLine, onePieceWrite, qtyAt, stepOf, stepWrite, typedMaterial, unitsFor, wasteWrite, type costsOf, type LineFacts, type LineWrite } from '../materials-model'

/**
 * owb-pd-lm15 (look match A6, prototype mat.js prodMaterialsTab "Material list") — ONE table of the revision's lines, in their grouped
 * order: Material (name, its section, a "CE part" chip) │ For one piece (a field + the unit) │ Waste % │ Each size up (a product in
 * sizes) │ Who brings it (the factory buys it / the customer sends it) │ Wait, days │ Cost, one piece (the cost grain) │ × (take it out;
 * never the main material). A draft and the right: the fields are typed in place, saved when the field is left or Enter is pressed
 * (Esc puts it back); a released revision draws the same words as text. The material's name opens the line in depth (section, group,
 * sub-assembly, the customer that sends it, the workshop, its option, its alternates, its quantity's other fields); Alt+↑ / Alt+↓ move
 * a line. Under the table: "Add a material" — a name of the materials library (found as it is typed), for one piece and its unit.
 * The wait is the material's own (its source's) and the cost comes from the cost sheet: both are read here, changed at the material.
 */
export function MaterialTable({ style, bom, model, depth, depthActions, actions, facts, costs, editable, sized }: { style: StyleView; bom: BomView; model: StyleRecordViewModel; depth: BomDepthModel; depthActions?: BomDepthActions; actions?: StyleRecordActions; facts: readonly LineFacts[]; costs: ReturnType<typeof costsOf>; editable: boolean; sized: boolean }) {
  const t = useT('products-bom-depth')
  const tp = useT('products')
  const locale = useLocale()
  const [problem, setProblem] = useState<string | null>(null)
  const structure = ready(depth.structure)
  const rows = lineRows(bom, structure, ready(depth.depth), ready(depth.options), locale)
  const sizes = bom.sizes.map((size) => size.code)
  const base = bom.style.baseSize
  const supplyHeld = depthHeld(structure, depth.canManage, depth.offline, depth.busy)
  const shown = costs !== null
  // owr-s4-6 (C9; prototype mat.js:40): the main line says which leathers the customer picks from ("Kangaroo or Cowhide").
  const picks = customerPicksOf(model.leathers?.status === 'ready' ? model.leathers.value : null, locale)
  const write = (lineId: string, plan: LineWrite) => {
    if (plan === null) return setProblem(null)
    if ('problem' in plan) return setProblem(t(plan.problem, plan.params))
    setProblem(null)
    if ('sizes' in plan) actions?.onLineSizes?.(lineId, plan.sizes)
    else void actions?.onEditLine?.(lineId, plan.input)
  }
  const move = (row: LineRow, delta: -1 | 1) => {
    const seq = moveSeq(bom.lines, row.id, delta)
    if (seq !== null) void actions?.onEditLine?.(row.id, { seq } as BomLineInput)
  }
  const open = (row: LineRow) => depthActions?.onDialog?.({ kind: 'line', lineId: row.id, part: 'structure' })

  return (
    <>
      <div className="fw-pd-mt-wrap">
        <table className={`fw-pd-mt${sized ? ' is-sized' : ''}${shown ? ' is-costed' : ''}`} aria-label={t('mat.list.titlePlain')}>
          <colgroup>
            <col className="fw-pd-mt-c-name" />
            <col className="fw-pd-mt-c-qty" />
            <col className="fw-pd-mt-c-num" />
            {sized ? <col className="fw-pd-mt-c-step" /> : null}
            <col className="fw-pd-mt-c-who" />
            <col className="fw-pd-mt-c-num" />
            {shown ? <col className="fw-pd-mt-c-cost" /> : null}
            <col className="fw-pd-mt-c-x" />
          </colgroup>
          <thead>
            <tr>
              <th>{tp('bom.col.material')}</th>
              <th>{t('mat.list.col.qty')}</th>
              <th className="is-num">{t('mat.list.col.waste')}</th>
              {sized ? <th className="is-num">{t('mat.list.col.step')}</th> : null}
              <th>{t('mat.list.col.who')}</th>
              <th className="is-num">{t('mat.list.col.wait')}</th>
              {shown ? <th className="is-num">{t('mat.list.col.cost')}</th> : null}
              <th aria-label={t('mat.list.col.out')} />
            </tr>
          </thead>
          <tbody
            onKeyDown={(event) => {
              // Alt+↑ / Alt+↓ move the line the focus is in (W1's keys).
              if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || !editable) return
              const id = (event.target as HTMLElement).closest<HTMLElement>('[data-line]')?.dataset.line
              const row = rows.find((entry) => entry.id === id)
              if (!row) return
              event.preventDefault()
              move(row, event.key === 'ArrowUp' ? -1 : 1)
            }}
          >
            {rows.map((row) => {
              const line = row.line
              const fact = facts.find((entry) => entry.id === row.id) ?? null
              const name = line.item.name
              const unit = tp(`uom.${line.uom}`)
              const onePiece = qtyAt(line, base)
              const step = line.sizeDependent ? stepOf(line, sizes, base) : '0'
              const section = row.structure ? t(`section.${row.structure.section}`) : tp(`kind.${line.item.kind}`)
              const ce = isCeLine(line, row.structure?.section ?? null)
              const amount = costs?.byLine[row.id] ?? null
              return (
                <tr key={row.id} data-line={row.id}>
                  <td className="fw-pd-mt-name">
                    <span className="fw-pd-mt-namebox" style={{ ['--fw-pd-mt-level' as string]: row.level }}>
                      {row.level > 0 ? <CornerDownRight size={13} aria-label={t('mat.list.groupedUnder')} /> : null}
                      <span className="fw-pd-mt-names">
                        <button type="button" className="fw-pd-mt-open" onClick={() => open(row)} title={t('mat.list.open', { name })}>
                          {name}
                        </button>
                        <span className="fw-pd-mt-sub">
                          {line.item.code} · {section}
                          {fact?.main ? ` · ${t('mat.list.mainWord')}` : ''}
                          {fact?.main && picks ? ` · ${t('mat.list.picks', { names: picks })}` : ''}
                          {ce ? (
                            <span className="fw-pd-mt-ce">
                              <ShieldCheck size={12} aria-hidden /> {t('mat.list.ce')}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </span>
                  </td>
                  <td data-label={t('mat.list.col.qty')}>
                    <span className="fw-pd-mt-q">
                      {editable ? <Cell key={`q:${onePiece}`} value={onePiece === null ? '' : editText(String(onePiece), locale)} label={t('mat.list.input.qty', { name })} onCommit={(text) => write(row.id, onePieceWrite(line, sizes, base, text))} /> : <span className="fw-pd-mt-val">{onePiece === null ? '—' : decimalText(String(onePiece), locale)}</span>}
                      <span className="fw-pd-mt-unit">{unit}</span>
                    </span>
                  </td>
                  <td className="is-num" data-label={t('mat.list.col.waste')}>
                    {editable ? <Cell key={`w:${line.wastagePct}`} value={editText(line.wastagePct, locale)} label={t('mat.list.input.waste', { name })} onCommit={(text) => write(row.id, wasteWrite(line, text))} /> : decimalText(line.wastagePct, locale)}
                  </td>
                  {sized ? (
                    <td className="is-num" data-label={t('mat.list.col.step')}>
                      {editable ? <Cell key={`s:${step}`} value={step === null ? '' : editText(step, locale)} label={t('mat.list.input.step', { name })} onCommit={(text) => write(row.id, stepWrite(line, sizes, base, text))} /> : step === null ? '—' : decimalText(step, locale)}
                    </td>
                  ) : null}
                  <td className="fw-pd-mt-who" data-label={t('mat.list.col.who')}>
                    <WhoBringsIt row={row} style={style} editable={editable} held={supplyHeld} depthActions={depthActions} onOpen={() => open(row)} />
                  </td>
                  <td className="is-num" data-label={t('mat.list.col.wait')}>
                    {fact?.sentBy !== null && fact?.sentBy !== undefined ? <span className="fw-pd-mt-sub">—</span> : fact?.wait === null || fact?.wait === undefined ? <span className="fw-pd-mt-sub">—</span> : fact.wait}
                  </td>
                  {shown ? (
                    <td className="is-num" data-label={t('mat.list.col.cost')}>
                      {fact?.sentBy !== null && fact?.sentBy !== undefined ? <span className="fw-pd-mt-sub">—</span> : amount !== null && costs ? <b>{moneyText(amount, costs.currency, locale)}</b> : <span className="fw-pd-mt-sub">—</span>}
                    </td>
                  ) : null}
                  <td className="fw-pd-mt-x">
                    {editable && !fact?.main && (row.structure?.groupedLineIds.length ?? 0) === 0 ? (
                      <Button size="sm" variant="quiet" aria-label={t('mat.list.takeOut', { name })} title={t('mat.list.takeOut', { name })} onClick={() => actions?.onDialog?.({ kind: 'removeLine', lineId: row.id })}>
                        <X size={14} aria-hidden />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {problem ? (
        <p className="fw-pd-mt-problem" role="alert">
          {problem}
        </p>
      ) : null}
      {editable ? <AddRow model={model} actions={actions} /> : null}
    </>
  )
}

/** Who brings it: the factory buys it, or the product's customer sends it (no cost, no purchase). A sub-assembly, a line bought from a named supplier: said, not chosen. */
function WhoBringsIt({ row, style, editable, held, depthActions, onOpen }: { row: LineRow; style: StyleView; editable: boolean; held: string | null; depthActions?: BomDepthActions; onOpen: () => void }) {
  const t = useT('products-bom-depth')
  const deep = row.depth
  const name = row.line.item.name
  if (!deep) return <span className="fw-pd-mt-sub">—</span>
  const sender = deep.customerSupplied
  const words = sender ? t('mat.list.who.customer') : deep.subAssembly ? t('supply.weMake') : deep.supplier ? t('supply.boughtFrom', { name: deep.supplier.name }) : t('mat.list.who.factory')
  if (!editable || customerHeld(deep) !== null) return sender ? <span className="fw-pd-mt-sent">{t('supply.sentBy', { name: sender.name })}</span> : <span>{words}</span>
  const brand = style.brand
  const value = sender ? sender.id : 'factory'
  return (
    <Select
      size="sm"
      value={value}
      disabled={held !== null}
      title={held ? t(held) : undefined}
      aria-label={t('mat.list.input.who', { name })}
      onChange={(event) => {
        const next = event.target.value
        if (next === 'pick') return onOpen()
        void depthActions?.onSupply?.(row.id, { customerSuppliedByPartyId: next === 'factory' ? null : next }, 'customer')
      }}
    >
      <option value="factory">{t('mat.list.who.factory')}</option>
      {brand ? <option value={brand.id}>{t('mat.list.who.customer')}</option> : null}
      {sender && sender.id !== brand?.id ? <option value={sender.id}>{t('supply.sentBy', { name: sender.name })}</option> : null}
      {!brand ? <option value="pick">{t('mat.list.who.pick')}</option> : null}
    </Select>
  )
}

/** A number typed in the list: saved when the field is left or Enter is pressed (Esc puts the value back). */
function Cell({ value, label, onCommit }: { value: string; label: string; onCommit: (text: string) => void }) {
  const [text, setText] = useState(value)
  const commit = () => {
    if (text.trim() !== value) onCommit(text)
  }
  return (
    <Input
      size="sm"
      className="fw-pd-mt-in"
      inputMode="decimal"
      aria-label={label}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') setText(value)
      }}
    />
  )
}

/**
 * "Add a material" (prototype bomadd): the name of a material of the library (found while it is typed, picked from the list), for one
 * piece and its unit, then Add. A name the library does not know opens the add window with that search.
 */
function AddRow({ model, actions }: { model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const t = useT('products-bom-depth')
  const tp = useT('products')
  const [name, setName] = useState('')
  const [qty, setQty] = useState('')
  const [uom, setUom] = useState('')
  const typed = useRef(false)
  const search = useRef(actions?.onMaterialQuery)
  search.current = actions?.onMaterialQuery
  useEffect(() => {
    if (!typed.current || name.trim().length < 2) return
    const timer = setTimeout(() => search.current?.(name), 250)
    return () => clearTimeout(timer)
  }, [name])
  const material = typedMaterial(name, model.materialSearch.results)
  const units = material ? unitsFor(material) : []
  const unit: BomLine['uom'] | null = material ? (units.find((entry) => entry === uom) ?? material.consumptionUom) : null
  const value = decimalInput(qty.trim() === '' ? '1' : qty, 4)
  const held = !name.trim() ? t('mat.list.addHeld.name') : value === undefined || value === null || Number(value) <= 0 ? t('mat.list.addHeld.qty') : model.busy ? tp('held.busy') : null
  const add = () => {
    if (held) return
    if (!material) return actions?.onDialog?.({ kind: 'bomLine', lineId: null, query: name.trim() })
    void actions?.onAddLine?.({ itemId: material.id, qty: value!, uom: unit ?? material.consumptionUom })?.then((ok) => {
      if (!ok) return
      typed.current = false
      setName('')
      setQty('')
      setUom('')
    })
  }
  return (
    <div
      className="fw-pd-mt-add"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') {
          event.preventDefault()
          add()
        }
      }}
    >
      <span className="fw-pd-mt-add-name">
        <Input
          size="sm"
          className="fw-pd-mt-fill"
          list="fw-pd-mt-found"
          maxLength={120}
          value={name}
          placeholder={t('mat.list.addName')}
          aria-label={t('mat.list.addNameLabel')}
          onChange={(event) => {
            typed.current = true
            setName(event.target.value)
          }}
        />
      </span>
      <datalist id="fw-pd-mt-found">
        {(model.materialSearch.results ?? []).map((row) => (
          <option key={row.id} value={`${row.code} · ${row.name}`} />
        ))}
      </datalist>
      <span className="fw-pd-mt-add-q">
        <Input size="sm" className="fw-pd-mt-in" inputMode="decimal" maxLength={9} value={qty} placeholder="1" aria-label={t('mat.list.col.qty')} onChange={(event) => setQty(event.target.value)} />
        <Select size="sm" value={unit ?? ''} disabled={!material} title={material ? undefined : t('mat.list.addHeld.unit')} aria-label={t('mat.list.addUnit')} onChange={(event) => setUom(event.target.value)}>
          {material ? (
            units.map((entry) => (
              <option key={entry} value={entry}>
                {tp(`uom.${entry}`)}
              </option>
            ))
          ) : (
            <option value="">{t('mat.list.addUnit')}</option>
          )}
        </Select>
      </span>
      <Button size="sm" heldReason={held} onClick={add} aria-keyshortcuts="n">
        <Plus size={13} aria-hidden /> {t('mat.list.add')}
      </Button>
    </div>
  )
}
