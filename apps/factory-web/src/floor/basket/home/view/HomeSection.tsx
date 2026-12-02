'use client'

import type { ReactNode } from 'react'
import { departmentToneClass, type DepartmentTone } from '../../../../lib/department/model'
import './home.css'

/**
 * owb-fl-lm1 (look match; P css v2 `.fl .sec`) — a part of a floor home: its heading (20 px, bold) with the count in a disc of the part's
 * colour (For you yellow, In this department the department's, Coming next the next department's), then its body. `tone` null: the
 * colour the frame stands in (the phone's department). View only.
 * owr-s5-40 step 2: `words` may be the floor's two-line words (lib/floor-words: Urdu above its small English word; one word elsewhere).
 */
export function HomeSection({ id, words, count, tone, children }: { readonly id: string; readonly words: ReactNode; readonly count: number | null; readonly tone: DepartmentTone | null; readonly children: ReactNode }) {
  return (
    <section className={`fw-hsec ${tone ? departmentToneClass(tone) : ''}`} aria-labelledby={id}>
      <h2 id={id} className="fw-hsec-head">
        <span>{words}</span>
        {count !== null ? <span className="fw-hsec-count">{count}</span> : null}
      </h2>
      {children}
    </section>
  )
}
