'use client'

import type { ReactElement, ReactNode } from 'react'
import { Factory, FileText, Hourglass, Landmark, Truck } from 'lucide-react'
import { Section } from '../../../../../lib/record-sections/Kit'
import type { SectionTone } from '../../../../../lib/record-sections/Kit'
import { useFlowWords } from '../../record/flow-words'
import type { RecordTab } from '../../model'
import '../../record/view/overview/flow-parts.css' // the file list's look

/**
 * owr-s2-4 (C-O7; prototype rec.js orderBody for a Draft / Sent order: productionTab, changesTab, moneyTab, shipmentsTab, filesTab) — the
 * order page's later tabs on a Draft / Sent order. Nothing of them exists for a request yet, so each says the design's own words for an
 * order before the yes: Production "Not followed yet: …", Changes "Nothing waits. …" (or what is still open) + "No change yet.", Money "No
 * factory price yet. …", Shipments "Not shipped yet. No piece is ready.", Files the request's files, or "No files yet, and nothing is
 * asked." Draws its props; fetches nothing.
 */
export function DraftTab({ tab, open, files, own = null }: { readonly tab: Exclude<RecordTab, 'overview' | 'lines'>; /** The request's open details (the band's count). */ readonly open: number; /** The request's own files the reader may name. */ readonly files: readonly { readonly id: string; readonly name: string }[]; /** A draft: the order's own files with add, take out and Logo (`files` then names its lines' files). */ readonly own?: { readonly count: number; readonly box: ReactNode } | null }): ReactElement {
  const f = useFlowWords()
  const one = (id: string, title: string, icon: ReactNode, tone: SectionTone, answer: ReactNode, body: ReactNode = null) => (
    <Section id={id} title={title} icon={icon} tone={tone} answer={answer}>
      {body}
    </Section>
  )
  const count = files.length + (own?.count ?? 0)
  switch (tab) {
    case 'production':
      return <div className="fw-pt">{one('now', f('owr.draftTabs.now'), <Factory aria-hidden />, 'slate', f('owr.now.before'))}</div>
    case 'changes':
      return (
        <div className="fw-pt">
          {one('waiting', f('owr.draftTabs.waiting'), <Hourglass aria-hidden />, open > 0 ? 'blue' : 'slate', open > 0 ? <b>{f('owr.draftTabs.waits', { count: open })}</b> : <><b>{f('owr.draftTabs.nothingWaits')}</b> {f('owr.draftTabs.holdsOnProduction')}</>)}
          {one('what-changed', f('owr.draftTabs.whatChanged'), <Hourglass aria-hidden />, 'blue', f('owr.draftTabs.noChange'))}
        </div>
      )
    case 'money':
      return <div className="fw-pt">{one('totals', f('owr.draftTabs.money'), <Landmark aria-hidden />, 'slate', <><b>{f('owr.draftTabs.noPrice')}</b> {f('owr.draftTabs.planStarts')}</>)}</div>
    case 'shipments':
      return <div className="fw-pt">{one('shipments', f('owr.draftTabs.shipments'), <Truck aria-hidden />, 'slate', <><b>{f('owr.draftTabs.notShipped')}</b> {f('owr.draftTabs.noPieceReady')}</>)}</div>
    default:
      return (
        <div className="fw-pt">
          {one(
            'files',
            f('owr.draftTabs.files'),
            <FileText aria-hidden />,
            count > 0 ? 'blue' : 'slate',
            count > 0 ? f('owr.draftTabs.filesCount', { count }) : <b>{f('owr.draftTabs.noFiles')}</b>,
            <>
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
            </>,
          )}
        </div>
      )
  }
}
