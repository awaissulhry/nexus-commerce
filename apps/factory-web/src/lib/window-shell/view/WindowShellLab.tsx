'use client'

import type { CSSProperties, ReactElement } from 'react'
import { Button, Tag } from '@nexus/ui/primitives'
import { tableMinWidth } from '../model'
import { WindowShell, type WindowAct } from './WindowShell'

/**
 * owb-b5 (w5.3) — the window frame's lab (`/design/SCR-owb-window-shell`): one window per case, open, with made-up content — a window
 * that acts (Cancel + its act), one that only shows (Close), a held act that says why, a running act, a danger act, and the room
 * rules inside a window (a table that keeps its smallest width and scrolls in its card, two parts that stack in a narrow room, one
 * button height in a title bar); owr-b-18: the design's options (a design width, the state chip in the head, a foot with no way-out
 * button, a door right beside the act). Draws its model; fetches nothing.
 */
export interface WindowShellLabModel {
  readonly show: 'act' | 'show' | 'held' | 'busy' | 'danger' | 'room' | 'design' | 'draft'
  readonly title: string
  readonly subtitle?: string
  readonly lines: readonly string[]
  readonly actWords?: string
  readonly held?: string
  readonly moreWords?: string
  /** owr-b-18: the design case's state chip (made up). */
  readonly chip?: string
  /** owr-b-18 (18.4): the draft case's door beside the act (made up). */
  readonly besideWords?: string
  /** The room case: the table's columns and rows (made up). */
  readonly table?: { readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] }
}

export function WindowShellLab({ model }: { model: WindowShellLabModel }): ReactElement {
  const acts = model.show !== 'show'
  const design = model.show === 'design' || model.show === 'draft'
  const act: WindowAct | null = acts && model.actWords ? { words: model.actWords, onAct: () => undefined, held: model.show === 'held' ? (model.held ?? null) : null, busy: model.show === 'busy', danger: model.show === 'danger' } : null
  return (
    <WindowShell
      open
      onClose={() => undefined}
      title={model.title}
      subtitle={model.subtitle}
      act={act}
      more={model.moreWords ? <Button size="sm" variant="quiet">{model.moreWords}</Button> : undefined}
      beside={model.besideWords ? <Button size="sm">{model.besideWords}</Button> : undefined}
      size={model.show === 'room' ? 'xl' : 'md'}
      width={design ? 760 : undefined}
      headChip={model.chip ? <Tag tone={model.show === 'draft' ? 'neutral' : 'success'}>{model.chip}</Tag> : undefined}
      leave={design ? false : undefined}
    >
      {model.lines.map((line) => (
        <p key={line} className="fw-wsh-lab-line">
          {line}
        </p>
      ))}
      {model.show === 'room' && model.table ? (
        <>
          <div className="fw-room-bar">
            <Button size="sm">{model.table.columns[0]}</Button>
            <Button size="sm" variant="primary">
              {model.table.columns[1]}
            </Button>
          </div>
          <div className="fw-room-stack">
            <p className="fw-wsh-lab-line">{model.lines[0]}</p>
            <p className="fw-wsh-lab-line">{model.lines[1] ?? model.lines[0]}</p>
          </div>
          <div className="fw-room-scroll" style={{ ['--fw-room-min' as string]: `${tableMinWidth(model.table.columns.length)}px` } as CSSProperties}>
            <table className="fw-wsh-lab-table">
              <thead>
                <tr>
                  {model.table.columns.map((column) => (
                    <th key={column}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {model.table.rows.map((row) => (
                  <tr key={row.join('|')}>
                    {row.map((cell, index) => (
                      <td key={`${index}-${cell}`}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </WindowShell>
  )
}
