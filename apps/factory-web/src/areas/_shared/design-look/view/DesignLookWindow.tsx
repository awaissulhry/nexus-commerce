'use client'

import { ExternalLink, Image as ImageIcon, Send } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { DESIGNER_CONTACT_NS } from '../../../../lib/designer-contact/model'
import { StoreImage } from '../../../../lib/store-address/StoreImage'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import '../design-look.css'

/**
 * "Look and send…": the ONE way a design goes to a customer. The window shows the very file the customer is asked about — a PDF by its first page —
 * with its name, so of several designs it is clear which one; its act says who gets it. No page sends a design without this look: a file this
 * browser cannot draw is opened first.
 */
export interface DesignFile {
  readonly id: string
  readonly name: string
  /** Its picture; null: this browser cannot draw it, it is opened first. */
  readonly src: string | null
  readonly pages: number | null
  readonly seen: boolean
}
export interface DesignLookModel {
  readonly open: boolean
  /** The customer's short name. */
  readonly customer: string
  /** The order as its page names it. */
  readonly order: string
  /** The design: `none` there is no file, `seen` its picture stands here or the file was opened. */
  readonly design: 'none' | 'reading' | 'failed' | { readonly files: readonly DesignFile[] }
  readonly busy: boolean
  readonly problem: string | null
  /** An older design still waits for the customer's answer: this one takes its place. */
  readonly replaces: boolean
  readonly leftOut?: number
  readonly saidYesOn?: string | null
  /** The day the customer said no to exactly this design. */
  readonly saidNoOn?: string | null
}

/** Why the design does not go yet, as a key of the window's words; null: it may go. */
export const lookHeldKey = (design: DesignLookModel['design']): string | null => (design === 'reading' ? 'look.reading' : design === 'none' ? 'look.none' : design === 'failed' ? 'look.failed' : design.files.every((file) => file.seen) ? null : 'look.openFirst')

export function DesignLookWindow({ model, onSend, onClose, onOpenFile }: { readonly model: DesignLookModel; readonly onSend: () => void; readonly onClose: () => void; readonly onOpenFile: (fileId: string) => void }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const words = { customer: model.customer }
  const { design } = model
  const files = typeof design === 'string' ? [] : design.files
  const held = lookHeldKey(design)
  const openFile = (file: DesignFile) => (
    <Button size="sm" onClick={() => onOpenFile(file.id)}>
      <ExternalLink size={14} aria-hidden /> {t('look.openFile')}
    </Button>
  )
  return (
    <WindowShell
      open={model.open}
      onClose={onClose}
      icon={ImageIcon}
      tone="pink"
      size="lg"
      title={t('look.title', words)}
      subtitle={files.length === 1 ? `${model.order} · ${files[0]!.name}` : files.length > 1 ? `${model.order} · ${t('look.count', { count: files.length })}` : model.order}
      act={{ words: t(model.replaces ? 'look.sendInstead' : 'look.send', words), icon: <Send size={14} aria-hidden />, onAct: onSend, held: held ? t(held) : null, busy: model.busy }}
    >
      {files.length === 0 ? (
        <div className="fw-look-pic" aria-busy={design === 'reading' || undefined}>
          {design === 'reading' ? <Skeleton height={320} /> : <div className="fw-look-none"><p>{t(held ?? 'look.opened')}</p></div>}
        </div>
      ) : (
        <ul className={files.length > 1 ? 'fw-look-files is-many' : 'fw-look-files'}>
          {files.map((file) => (
            <li key={file.id}>
              <div className="fw-look-pic">{file.src ? <StoreImage src={file.src} alt={`${t('look.alt', words)}: ${file.name}`} /> : <div className="fw-look-none"><p>{t(file.seen ? 'look.opened' : 'look.openFirst')}</p></div>}</div>
              <p className="fw-look-file">
                <b>{file.name}</b>
                {file.pages !== null && file.pages > 1 ? <span>{t('look.page', { pages: file.pages })}</span> : null}
                {openFile(file)}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="fw-look-says">{t('look.says', { ...words, count: files.length || 1 })}</p>
      {model.saidYesOn ? <p className="fw-look-says">{t('look.again', { ...words, day: model.saidYesOn })}</p> : null}
      {model.saidNoOn ? <Banner tone="warning" title={t('look.saidNo', { ...words, day: model.saidNoOn })} /> : null}
      {model.leftOut ? <Banner tone="warning" title={t('look.leftOut', { count: model.leftOut, max: files.length })} /> : null}
      {model.replaces ? <Banner tone="warning" title={t('look.replaces', words)} /> : null}
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
    </WindowShell>
  )
}
