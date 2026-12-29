'use client'

import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { baseStepCells, baseStepOf, toleranceCells, toleranceOf, typedTolerance, type SpecActions, type SpecRow } from '../spec-model'
import { sized } from '../../../../../../lib/size'

/**
 * owb-pd-lm3 (look match A5, prototype prodSizesTab "Size table") — one row per point: its name (code under it), Base and Step (a draft:
 * fields to type in), one column per size (the base column tinted, every size = base + step × its place), and ± (a field on a draft).
 * A value that would make a size 0 or less is refused with the size's name; nothing is written. A released spec is drawn as text.
 */
export function SizeTable({ rows, sizes, base, editable, held, actions }: { rows: readonly SpecRow[]; sizes: readonly string[]; base: string | null; editable: boolean; held: string | null; actions?: SpecActions }) {
  const t = useT('products-sizes-depth')
  const locale = useLocale()
  const [problem, setProblem] = useState<string | null>(null)
  const write = (cells: Parameters<NonNullable<SpecActions['onRowCells']>>[0]) => {
    setProblem(null)
    void actions?.onRowCells?.(cells)
  }
  const number = (text: string): number | null => {
    const value = Number(text.trim().replace(',', '.'))
    return text.trim() !== '' && Number.isFinite(value) ? value : null
  }
  return (
    <>
      <div className="fw-spc-tablewrap">
        <table className="fw-pt-table fw-spc-table" aria-label={t('spec.table')}>
          <thead>
            <tr>
              <th>{t('spec.col.pointShort')}</th>
              <th className="fw-pt-x">{t('spec.col.base')}</th>
              <th className="fw-pt-x">{t('spec.col.step')}</th>
              {sizes.map((size) => (
                <th key={size} className={size === base ? 'fw-pt-x is-base' : 'fw-pt-x'}>
                  {sized(size)}
                </th>
              ))}
              <th className="fw-pt-x">{t('spec.col.plusMinus')}</th>
              {editable ? <th aria-label={t('spec.col.more')} /> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const name = row.point.nameI18n?.[locale] ?? row.point.name
              const now = baseStepOf(row, sizes, base)
              const tolerance = toleranceOf(row, base)
              const tol = tolerance ? (Number(tolerance.minus) === Number(tolerance.plus) ? String(Number(tolerance.minus)) : `${Number(tolerance.minus)}/${Number(tolerance.plus)}`) : ''
              const onBase = (text: string) => {
                const value = number(text)
                if (value === null) return setProblem(t('spec.problem.notNumber'))
                if (!base) return
                const plan = baseStepCells(row, sizes, base, { base: value, step: now.step === null ? null : Number(now.step) })
                if ('refused' in plan) return setProblem(t('spec.problem.belowZero', { code: name, size: plan.refused }))
                write(plan.cells)
              }
              const onStep = (text: string) => {
                const value = number(text)
                if (value === null || value < 0) return setProblem(t('spec.problem.step'))
                if (!base || now.base === null) return setProblem(t('spec.problem.baseFirst', { code: name }))
                const plan = baseStepCells(row, sizes, base, { base: Number(now.base), step: value })
                if ('refused' in plan) return setProblem(t('spec.problem.belowZero', { code: name, size: plan.refused }))
                write(plan.cells)
              }
              const onTolerance = (text: string) => {
                const value = typedTolerance(text)
                if (value === null) return setProblem(t('spec.problem.tolerance'))
                write(toleranceCells(row, value, value))
              }
              const items: MenuItemDef[] = [
                { id: 'fill', label: t('spec.menu.fill'), onSelect: () => actions?.onDialog?.({ kind: 'fill', pointId: row.id }) },
                { id: 'tolerance', label: t('spec.menu.tolerance'), onSelect: () => actions?.onDialog?.({ kind: 'tolerance', pointId: row.id }) },
                { id: 'up', label: t('spec.menu.up'), disabled: index === 0, description: index === 0 ? t('spec.menu.first') : undefined, onSelect: () => actions?.onMove?.(row.id, -1) },
                { id: 'down', label: t('spec.menu.down'), disabled: index === rows.length - 1, description: index === rows.length - 1 ? t('spec.menu.last') : undefined, onSelect: () => actions?.onMove?.(row.id, 1) },
                { id: 'remove', label: t('spec.menu.remove'), tone: 'danger', onSelect: () => actions?.onDialog?.({ kind: 'remove', ids: [row.id] }) },
              ]
              return (
                <tr key={row.id}>
                  <td className="fw-pt-first">
                    <b>{name}</b>
                    <span className="fw-spc-sub">{row.point.code}</span>
                  </td>
                  <td className="fw-pt-x">
                    {editable ? <Field key={`b:${now.base}`} value={now.base} label={t('spec.input.base', { code: name })} onCommit={onBase} /> : (now.base ?? '—')}
                  </td>
                  <td className="fw-pt-x">
                    {editable ? <Field key={`s:${now.step}`} value={now.step} label={t('spec.input.step', { code: name })} onCommit={onStep} /> : (now.step ?? '—')}
                  </td>
                  {sizes.map((size) => (
                    <td key={size} className={size === base ? 'fw-pt-x is-base' : 'fw-pt-x'}>
                      {row.cells[size]?.nominal != null ? String(Number(row.cells[size]!.nominal)) : <span className="fw-spc-warn">{t('spec.missingCell')}</span>}
                    </td>
                  ))}
                  <td className="fw-pt-x">{editable ? <Field key={`t:${tol}`} value={tol || null} label={t('spec.input.tolerance', { code: name })} onCommit={onTolerance} /> : tol || '—'}</td>
                  {editable ? (
                    <td className="fw-pt-x">
                      <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('spec.menu.more', { code: row.point.code }) }} items={items} />
                    </td>
                  ) : null}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {problem ? (
        <p className="fw-spc-warn" role="alert">
          {problem}
        </p>
      ) : null}
      {!editable && held ? <p className="fw-spc-sub">{t(held)}</p> : null}
    </>
  )
}

/** A number typed in the table: saved when the field is left or Enter is pressed (Esc puts the value back). */
function Field({ value, label, onCommit }: { value: string | null; label: string; onCommit: (text: string) => void }) {
  const [text, setText] = useState(value ?? '')
  const commit = () => {
    if (text.trim() !== (value ?? '')) onCommit(text)
  }
  return (
    <Input
      size="sm"
      className="fw-spc-in"
      inputMode="decimal"
      aria-label={label}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') setText(value ?? '')
      }}
    />
  )
}
