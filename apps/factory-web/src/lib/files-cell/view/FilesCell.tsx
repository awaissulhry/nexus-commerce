'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import type { ReactElement } from 'react'
import { FileArchive, FileImage, FileSpreadsheet, FileText, File as FileIcon, PenTool, Paperclip, type LucideIcon } from 'lucide-react'

import { useT } from '../../i18n/provider'
import { cellFacesOf, fileSignOf, FILES_CELL_NS, type CellFile, type FileSign } from '../model'
import '../files-cell.css'

const SIGN_ICON: Readonly<Record<FileSign, LucideIcon>> = Object.freeze({ picture: FileImage, pdf: FileText, sheet: FileSpreadsheet, doc: FileText, archive: FileArchive, art: PenTool, text: FileText, other: FileIcon })
export const signIconOf = (file: Pick<CellFile, 'name' | 'contentType'>): LucideIcon => SIGN_ICON[fileSignOf(file)]

/**
 * Session 2 PR 2 (N7; design 1, 2) — a row's Files cell: up to two small pictures (a file's sign where it is not a picture or has no
 * preview), then the count of the live files the reader may see; "＋ Add" in an empty one where files may go up. A click (or F2 /
 * Enter in the grid) opens the files window — the host's `onOpen`. Needs the `files-cell` catalogue (the host's WithMessages).
 */
export function FilesCell({ files, total, onOpen, mayAdd, label }: { readonly files: readonly CellFile[]; /** How many there are, where the read gives no list. */ readonly total?: number; readonly onOpen?: () => void; readonly mayAdd: boolean; readonly label: string }): ReactElement {
  const t = useT(FILES_CELL_NS)
  const { shown, ...live } = cellFacesOf(files)
  const count = total ?? live.count
  const words = count === 0 ? (mayAdd ? t('cell.add') : '') : t('cell.count', { count })
  const body = (
    <>
      {shown.map((file) => (
        <StoreThumbnail key={file.id} src={file.thumbUrl ?? null} alt="" icon={signIconOf(file)} />
      ))}
      {(count === 0 && mayAdd) || (count > 0 && shown.length === 0) ? <Paperclip size={14} aria-hidden /> : null}
      {words ? (
        <span className={count === 0 ? 'fw-filecell-add' : 'fw-filecell-count'} aria-hidden={count > 0 || undefined}>
          {count === 0 ? words : count}
        </span>
      ) : null}
    </>
  )
  if (!onOpen) return <span className="fw-filecell" aria-label={words || undefined}>{body}</span>
  return (
    <button type="button" className="fw-filecell is-open" onClick={onOpen} aria-label={t('cell.open', { label, words: words || t('cell.none') })} tabIndex={-1}>
      {body}
    </button>
  )
}
