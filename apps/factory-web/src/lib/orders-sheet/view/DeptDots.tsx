'use client'

import type { CSSProperties } from 'react'
import { departmentByNo, departmentToneClass, fixedDepartments, unknownDepartment, type Department } from '../../department/model'
import { useDepartmentWords } from '../../department/words'
import type { SheetDepartmentStep } from '../model'
import '../../department/department.css'
import '../../dept-solid/dept-solid.css' // owr-s2-30: done / now in the tone's SOLID step, light and dark (prototype v2.css:136 `--t-solid`)
import '../orders-sheet.css'

/** A step's state in the department catalogue's words (`bar.*`, the words lib/department's bar says). */
const STATE_WORD: Readonly<Record<SheetDepartmentStep['state'], string>> = Object.freeze({ done: 'bar.done', now: 'bar.now', later: 'bar.next' })

/**
 * owb-of-lm24 (S1's ask; prototype ui.js deptBar, v2.css `.deptbar`, `.idc .deptbar`) — an order's route as the small dot strip: one short
 * bar per department in order, in the department's own DS group tone (lib/department's tone class), full where the work is done, full
 * with a ring where it is now, quiet where it is to come. An image with words (its name says every department and where the work
 * stands), never a control. It draws its steps and nothing else; an empty list draws nothing. `department` = the sheet's lookup; absent:
 * the fixed table of the nine (lib/department).
 */
export function DeptDots({ steps, department }: { steps: readonly SheetDepartmentStep[]; department?: (no: number) => Department | null }) {
  const say = useDepartmentWords()
  if (steps.length === 0) return null
  const lookup = department ?? ((no: number) => departmentByNo(fixedDepartments(say), no))
  const named = steps.map((step) => ({ step, dept: lookup(step.no) ?? unknownDepartment(step.no, say('unknown', { no: step.no })) }))
  const label = `${say('bar.label', { count: steps.length })}: ${named.map(({ step, dept }) => `${dept.shortName} ${say(STATE_WORD[step.state])}`).join(' · ')}`
  return (
    <span className="fw-osh-dots" role="img" aria-label={label} title={label} style={{ '--fw-osh-dn': steps.length } as CSSProperties}>
      {named.map(({ step, dept }, index) => (
        <i key={`${index}:${step.no}`} className={departmentToneClass(dept.tone)} data-state={step.state} />
      ))}
    </span>
  )
}
