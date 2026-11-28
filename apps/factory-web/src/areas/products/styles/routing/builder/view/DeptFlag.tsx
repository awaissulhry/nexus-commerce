'use client'

import { Route } from 'lucide-react'
import { departmentIconOf } from '../../../../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../../../../lib/department/model'
import '../../../../../../lib/department/department.css'
import '../../route/route.css'

/**
 * owb-pd-lm10 (LOOK MATCH, prototype prod.js routeBuilder `flag t-<tone>`): a department as the builder draws it — a small flag in the
 * department's DS tone with its icon (and, on a step of the route, the step's number); its name stands beside it as words.
 */
export function DeptFlag({ dept, no }: { dept: Department | null; no?: number }) {
  const Icon = dept ? departmentIconOf(dept.icon) : null
  return (
    <span className={`fw-rt-flag ${dept ? departmentToneClass(dept.tone) : 'fw-dept-tone-slate'}`} aria-hidden>
      {Icon ? <Icon size={12} aria-hidden /> : <Route size={12} aria-hidden />}
      {no}
    </span>
  )
}
