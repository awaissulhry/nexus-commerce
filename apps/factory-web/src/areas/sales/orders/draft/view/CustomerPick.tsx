'use client'

import { useState } from 'react'
import { Combobox } from '../../../../../lib/i18n/ds-parts'

const NEW = 'NEW'

/**
 * Whom a new order is for: the company's customers; and, as the last row, a customer who is not among them, by the name typed. The picker itself says
 * nothing of what is typed, so its words are heard on their way to it. A company without any customer has that row at once.
 */
export function CustomerPick({ rows, read = true, partyId, newWords, onPick, onNew }: { readonly rows: readonly { readonly id: string; readonly label: string }[]; /** The rows are the answer, not a question on its way or one that failed. */ readonly read?: boolean; readonly partyId: string | null; readonly newWords: (name: string) => string; readonly onPick?: (id: string) => void; readonly onNew?: (name: string) => void }) {
  const [typed, setTyped] = useState('')
  const name = typed.trim()
  const known = rows.map((row) => ({ value: row.id, label: row.label }))
  return (
    <div className="fw-od-pick" onInput={(event) => setTyped((event.target as HTMLInputElement).value)}>
      <Combobox
        options={onNew && (name.length > 1 || (read && rows.length === 0)) ? [...known, { value: NEW, label: newWords(name) }] : known}
        value={partyId ?? ''}
        labelledBy="od-customer"
        onChange={(value) => {
          if (value === NEW) onNew?.(name)
          else onPick?.(value)
          setTyped('')
        }}
      />
    </div>
  )
}
