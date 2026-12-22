'use client'

import { useState } from 'react'
import { Factory } from 'lucide-react'
import { workOfKind, type DepartmentWork } from '@nexus/factory-domain/production/departments/ready'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import type { Department } from '../../../../lib/department/model'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { DEPARTMENT_NAME_MAX, goesOnFloor } from '../../../products/styles/routing/builder/manage'
import { WorkSelect } from '../../../products/styles/routing/builder/view/WorkSelect'
import type { DepartmentTick } from '../fill'

/**
 * "Another one…" and "What happens here?": a department of the factory's own (its name and what happens there), one of the ready ones
 * beside the six (Molding), or the work of a department that is there already. What the answer means is said before the press: a
 * department the floor works with keeps its name and cannot be closed. Draws; the page writes.
 */
export type DepartmentDialog = { readonly kind: 'new' } | { readonly kind: 'work'; readonly tick: DepartmentTick }

export interface DepartmentWindowProps {
  readonly dialog: DepartmentDialog
  /** The ready ones beside the six that the factory has not. */
  readonly offers: readonly { readonly number: number; readonly dept: Department }[]
  readonly busy: boolean
  /** A refusal in the departments' own words (a key of `products-route`). */
  readonly problem: { readonly key: string; readonly params?: Readonly<Record<string, string | number>> } | null
  readonly onClose: () => void
  readonly onAdd: (name: string, work: DepartmentWork) => void
  readonly onReady: (number: number, name: string) => void
  readonly onWork: (tick: DepartmentTick, work: DepartmentWork) => void
}

export function DepartmentWindow({ dialog, offers, busy, problem, onClose, onAdd, onReady, onWork }: DepartmentWindowProps) {
  const t = useT('factory-setup')
  const ta = useT('admin')
  const tr = useT('products-route')
  const now = dialog.kind === 'work' ? workOfKind(dialog.tick.row?.workCentreKind ?? '') : ''
  const [name, setName] = useState('')
  const [work, setWork] = useState<DepartmentWork | ''>(now)
  const onFloorAlready = dialog.kind === 'work' && dialog.tick.fixed
  const held = busy
    ? ta('common.saving')
    : dialog.kind === 'new' && name.trim() === ''
      ? tr('manage.nameFirst')
      : work === ''
        ? tr('manage.work.first')
        : dialog.kind === 'work' && work === now
          ? t('departments.sameWork')
          : null
  const go = () => {
    if (work === '') return
    if (dialog.kind === 'new') onAdd(name.trim(), work)
    else onWork(dialog.tick, work)
  }
  return (
    <Modal
      open
      onClose={onClose}
      icon={Factory}
      tone="orange"
      size="sm"
      busy={busy}
      title={dialog.kind === 'new' ? t('departments.newTitle') : dialog.tick.dept.shortName}
      footer={
        <>
          <Button onClick={onClose}>{ta('common.cancel')}</Button>
          <Button variant="primary" heldReason={held} onClick={go}>
            {tr(dialog.kind === 'new' ? 'manage.add' : 'manage.work.save')}
          </Button>
        </>
      }
    >
      <div className="fw-adm-modal-body">
        {problem && <Banner tone="danger" title={tr(problem.key, problem.params)} />}
        {dialog.kind === 'new' &&
          offers.map(({ number, dept }) => (
            <div key={number} className="fw-setup-offer">
              <span>{dept.name}</span>
              <Button size="sm" disabled={busy} aria-label={t('departments.addReady', { name: dept.name })} onClick={() => onReady(number, dept.shortName)}>
                {tr('manage.add')}
              </Button>
            </div>
          ))}
        {dialog.kind === 'new' && (
          <Field label={tr('manage.newLabel')}>
            <Input value={name} maxLength={DEPARTMENT_NAME_MAX} disabled={busy} onChange={(event) => setName(event.target.value)} />
          </Field>
        )}
        <Field label={tr('manage.work.ask')} hint={work === '' || onFloorAlready || work === now ? undefined : tr(goesOnFloor(work) ? 'manage.work.onFloor' : 'manage.work.notOnFloor')}>
          <WorkSelect size="md" value={work} disabled={busy} onChange={setWork} />
        </Field>
      </div>
    </Modal>
  )
}
