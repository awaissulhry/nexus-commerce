'use client'

import { departmentIconOf } from '../icons'
import { departmentToneClass, type Department } from '../model'
import '../department.css'

/**
 * owr-s4-14c — the design's department FLAG (prototype css/v2.css:78-79 `.flag` + `.flag .ic`; js/cost.js:61 the Work lines, :106 the
 * rates window, js/techpack.js:136 `techCell` the route): a small pill in the department's DS tone with its icon and its ONE short name,
 * NO number (the number lives in the chip's dot: DeptChip). It hugs its word and never breaks. The long name is the hint. Never colour
 * alone: the name says it. It draws its department and nothing else.
 */
export function DeptFlag({ dept }: { dept: Department }) {
  const Icon = departmentIconOf(dept.icon)
  const long = dept.name.trim() !== '' && dept.name !== dept.shortName
  return (
    <span className={`fw-dept-flag ${departmentToneClass(dept.tone)}`} title={long ? dept.name : undefined} data-dept={dept.no}>
      {Icon ? <Icon className="fw-dept-flag-i" aria-hidden /> : null}
      <span className="fw-dept-flag-n">{dept.shortName}</span>
    </span>
  )
}

