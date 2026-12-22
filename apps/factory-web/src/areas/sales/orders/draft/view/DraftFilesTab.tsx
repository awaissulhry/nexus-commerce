'use client'

import type { ReactNode } from 'react'
import { FileText } from 'lucide-react'
import { Section } from '../../../../../lib/record-sections/Kit'
import { useFlowWords } from '../../record/flow-words'
import '../../record/view/overview/flow-parts.css' // the file list's look

/** The Files tab of an order before its Confirm: the files that came with it, and a draft's own box to add, take out or mark a logo. Draws its props. */
export function DraftFilesTab({ files, own = null }: { readonly files: readonly { readonly id: string; readonly name: string }[]; readonly own?: { readonly count: number; readonly box: ReactNode } | null }) {
  const f = useFlowWords()
  const count = files.length + (own?.count ?? 0)
  return (
    <div className="fw-pt">
      <Section id="files" title={f('owr.draftTabs.files')} icon={<FileText aria-hidden />} tone={count > 0 ? 'blue' : 'slate'} answer={count > 0 ? f('owr.draftTabs.filesCount', { count }) : <b>{f('owr.draftTabs.noFiles')}</b>}>
        {own?.box}
        {files.length > 0 ? (
          <ul className="fw-flow-text-files">
            {files.map((file) => (
              <li key={file.id}>
                <FileText size={14} aria-hidden /> {file.name}
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
    </div>
  )
}
