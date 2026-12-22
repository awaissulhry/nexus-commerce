'use client'

import { Factory, Plus } from 'lucide-react'
import { workOfKind } from '@nexus/factory-domain/production/departments/ready'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { departmentIconOf } from '../../../../lib/department/icons'
import { departmentToneClass } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import { Section } from '../../../../lib/record-sections/Kit'
import '../../../../lib/department/department.css'
import '../../../../lib/dept-solid/dept-solid.css'
import type { DepartmentTick } from '../fill'

/**
 * "Which departments do you have?" (Admin › All settings): the six of the ready list in route order, then the factory's own. A tick of a
 * department that is not made yet is a choice for "Fill in"; one the floor works with stays (the database keeps it), any other opens and
 * closes with its tick. One whose work may still be said has it as a button. Draws its model; fetches nothing.
 */
export function DepartmentsCard({
  rows,
  may,
  busy,
  onTick,
  onSay,
  onAnother,
}: {
  rows: readonly DepartmentTick[]
  may: boolean
  busy: boolean
  onTick?: (tick: DepartmentTick, on: boolean) => void
  onSay?: (tick: DepartmentTick) => void
  onAnother?: () => void
}) {
  const t = useT('factory-setup')
  const tr = useT('products-route')
  const wrong = rows.filter((tick) => tick.wrong)
  return (
    <Section id="departments" title={t('departments.title')} icon={<Factory size={16} aria-hidden />} tone="orange">
      <ul className="fw-setup-depts" aria-label={t('departments.title')}>
        {rows.map((tick) => {
          const Icon = departmentIconOf(tick.dept.icon)
          return (
            <li key={tick.row?.id ?? `ready-${tick.ready}`} className={`fw-setup-dept ${departmentToneClass(tick.dept.tone)}`}>
              <Checkbox
                checked={tick.ticked}
                disabled={!may || busy || (tick.fixed && tick.ticked)}
                onChange={(event) => onTick?.(tick, event.target.checked)}
                label={
                  <span className="fw-setup-dept-name" title={tick.dept.name}>
                    {Icon ? <Icon size={15} aria-hidden /> : null}
                    {tick.dept.no}. {tick.dept.shortName}
                  </span>
                }
              />
              {tick.sayable && may && tick.row && (
                <Button size="sm" variant="quiet" disabled={busy} aria-label={tr('manage.work.of', { name: tick.dept.shortName })} onClick={() => onSay?.(tick)}>
                  {tr(`manage.work.${workOfKind(tick.row.workCentreKind ?? '')}`)}…
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {may && wrong.map((tick) => (
        <p key={tick.row!.id} className="fw-setup-warn">
          {t('departments.wrong', { name: tick.dept.shortName, work: tr(`manage.work.${workOfKind(tick.row!.workCentreKind ?? '')}`) })}
        </p>
      ))}
      <div className="fw-setup-foot">
        <span>{t(!may ? 'departments.notMine' : rows.some((tick) => tick.fixed) ? 'departments.fixed' : 'departments.hint')}</span>
        {may && (
          <Button size="sm" disabled={busy} onClick={onAnother}>
            <Plus size={14} aria-hidden /> {t('departments.another')}
          </Button>
        )}
      </div>
    </Section>
  )
}
