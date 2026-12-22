'use client'

import { DEPARTMENT_WORKS, type DepartmentWork } from '@nexus/factory-domain/production/departments/ready'
import { Select } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'

/**
 * "What happens here?" of a department (factory-domain production/departments/ready.ts): one choice of six; the kind of work centre and
 * the floor screens follow from it on the server. Used by Manage in the route builder and by "Which departments do you have?" in Admin.
 * The host's messages hold `products-route`.
 */
export function WorkSelect({ value, label, disabled, onChange, size = 'sm', id, 'aria-describedby': describedBy }: { value: DepartmentWork | ''; label?: string; disabled?: boolean; onChange: (work: DepartmentWork) => void; size?: 'sm' | 'md'; id?: string; 'aria-describedby'?: string }) {
  const t = useT('products-route')
  return (
    <Select id={id} size={size} value={value} disabled={disabled} aria-label={label} aria-describedby={describedBy} onChange={(event) => onChange(event.target.value as DepartmentWork)}>
      {value === '' && (
        <option value="" disabled>
          {t('manage.work.ask')}
        </option>
      )}
      {DEPARTMENT_WORKS.map((work) => (
        <option key={work} value={work}>
          {t(`manage.work.${work}`)}
        </option>
      ))}
    </Select>
  )
}
