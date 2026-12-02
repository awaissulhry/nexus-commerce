'use client'

import { departmentToneClass, type Department } from '../model'
import { useDepartmentWords } from '../words'
import '../department.css'
import '../../dept-solid/dept-solid.css'

/**
 * owb-b4 w4.2 (design § 5zl: "a department chip: ONE name in every door, the short one; the long name is the hint"; § 9: the number dot
 * is new and lives in src/lib) — a department as one chip. owr-s4-6b (6.5; prototype `ui.js:24-27` stageChip, `css/v2.css` `.chip`,
 * `.chip .dotn`): a chip tinted in the department's DS tone, its number in a SOLID dot (the tone's solid step, white number), its ONE
 * short name, NO icon; the long name is the hint (and is read after the short one when they differ). Never colour alone: the number and
 * the name say it. Not a control: it sizes with its text (`em`), so a floor page's larger text makes a larger chip. It draws its
 * department and nothing else.
 * owr-s5-39 (BASE's yes; look S5-9 (1)): the short name is a <bdi> of its own (as StepsWindowView's `fw-dept-name`): in a right-to-left
 * page an English name keeps its own direction, and a name too long for its button is cut at its END, never its start ("…gn").
 */
export function DeptChip({ dept }: { dept: Department }) {
  const t = useDepartmentWords()
  const long = dept.name.trim() !== '' && dept.name !== dept.shortName
  return (
    <span className={`fw-dept-chip ${departmentToneClass(dept.tone)}`} title={long ? dept.name : undefined} data-dept={dept.no}>
      <span className="fw-dept-dot" aria-hidden>
        {dept.no}
      </span>
      <span className="nds-vh">{t('chip.number', { no: dept.no })}</span>
      {/* owr-s5-39 (BASE's yes, 2026-12-02; look S5-9 (1)): the name's OWN element is the <bdi>, so right to left never cuts its start */}
      <bdi className="fw-dept-name">{dept.shortName}</bdi>
      {long ? <span className="nds-vh">{t('chip.long', { name: dept.name })}</span> : null}
    </span>
  )
}
