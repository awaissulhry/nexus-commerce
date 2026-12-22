'use client'

import type { ReactNode } from 'react'
import { FileText } from 'lucide-react'
import { FILES_CELL_NS, type CellFile } from '../../../../../lib/files-cell/model'
import { FilesList } from '../../../../../lib/files-cell/view/FilesList'
import type { FilesDoor } from '../../../../../lib/files-cell/view/FilesWindow'
import { WithMessages } from '../../../../../record-panels/i18n'
import { Section } from '../../../../../lib/record-sections/Kit'
import { useFlowWords } from '../../record/flow-words'

/** The Files tab of an order before its Confirm: the files that came with it, each to look at and to download, and a draft's own box to add, take out or mark a logo. Draws its props. */
export function DraftFilesTab({ files, door = {}, own = null }: { readonly files: readonly (CellFile & { readonly where: string | null })[]; readonly door?: Pick<FilesDoor, 'onView' | 'onDownload'>; readonly own?: { readonly count: number; readonly box: ReactNode } | null }) {
  const f = useFlowWords()
  const count = files.length + (own?.count ?? 0)
  return (
    <div className="fw-pt">
      <Section id="files" title={f('owr.draftTabs.files')} icon={<FileText aria-hidden />} tone={count > 0 ? 'blue' : 'slate'} answer={count > 0 ? f('owr.draftTabs.filesCount', { count }) : <b>{f('owr.draftTabs.noFiles')}</b>}>
        {own?.box}
        {files.length > 0 ? (
          <WithMessages namespaces={[FILES_CELL_NS]}>
            <FilesList files={files} door={door} label={f('owr.draftTabs.files')} />
          </WithMessages>
        ) : null}
      </Section>
    </div>
  )
}
