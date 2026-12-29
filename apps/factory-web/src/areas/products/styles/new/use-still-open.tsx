'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { VARIANTS_ANCHOR } from '../model'
import { takeBackTask } from '../../../production/now/api'
import { askAbout, readStillOpen, type OpenRow } from './api'
import { NEW_NS } from './model'
import { useNewProduct } from './use-new-product'
import { ProtectionAct } from '../../../../record-panels/protection/Protection'
import { LabelWindow } from './LabelWindow'
import { StillOpenCard, type OpenRead } from './view/StillOpenCard'

/** Where each open thing is filled in. RELEASE, COLOURWAY and LABEL are the page's own windows; null: it has no place of its own. */
export function placeOf(row: Pick<OpenRow, 'code'>, prefix: string, styleId: string): string | null {
  const page = `${prefix}/products/styles/${encodeURIComponent(styleId)}`
  switch (row.code) {
    case 'SIZES':
      return `${page}?tab=sizes`
    case 'CLASS':
    case 'CERTIFICATE':
    case 'DECLARATION':
    case 'LEAFLET':
      return `${page}?tab=compliance`
    case 'LEATHER':
    case 'COLOUR':
    case 'MATERIALS':
    case 'AMOUNTS':
    case 'ROUTE':
    case 'MINUTES':
      return `${page}?tab=made`
    case 'CHECK':
      return `${page}?tab=bom`
    case 'PICTURE':
      return `${page}?tab=overview#${VARIANTS_ANCHOR}`
    case 'PRICE':
      return `${prefix}/finance/agreed-prices`
    default:
      return null
  }
}

/** The card "What is still open" of one product's page: read when `version` moves (the product, its draft or its papers changed). */
export function useStillOpen(host: { readonly styleId: string; readonly name: string; readonly version: string | null; readonly prefix: string; readonly companyId: string | null; readonly mayFill: boolean; /** It has a version of any kind. */ readonly hasVersion: boolean; readonly brands: boolean; readonly onRelease: () => void; readonly onColour: () => void; /** "What does it cost?"; null: this reader types no price here. */ readonly onPrice?: (() => void) | null; readonly onChanged: () => void }): ReactNode {
  const api = useOfficeApi()
  const t = useT(NEW_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [read, setRead] = useState<OpenRead>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [asking, setAsking] = useState<OpenRow['code'] | null>(null)
  const [labelling, setLabelling] = useState(false)
  const again = useCallback(() => setRound((current) => current + 1), [])
  const { styleId, version } = host

  useEffect(() => {
    if (version === null) return
    const controller = new AbortController()
    readStillOpen(api, styleId, controller.signal)
      .then((value) => setRead({ status: 'ready', value }))
      .catch(() => (controller.signal.aborted ? undefined : setRead({ status: 'error' })))
    return () => controller.abort()
  }, [api, styleId, version, round])

  const fill = useNewProduct({
    companyId: host.companyId,
    brands: host.brands,
    onMade: () => undefined,
    onChanged: () => {
      host.onChanged()
      again()
    },
  })

  // A product of an order without any version has nothing to put into use: it is filled first, and the fill puts it into use.
  const release = () => (!host.hasVersion && host.mayFill && read.status === 'ready' && read.value.waits ? fill.open({ designId: styleId }) : host.onRelease())

  const ask = async (row: OpenRow) => {
    if (!row.ask || asking) return
    setAsking(row.code)
    try {
      const like = read.status === 'ready' ? read.value.like : null
      const title = row.ask === 'RELEASE' ? t('ask.release', { name: host.name }) : like ? t('ask.certificate', { name: host.name, like: like.name }) : t('ask.certificateNew', { name: host.name })
      const { task, asked } = await askAbout(api, styleId, { what: row.ask, title: title.slice(0, 200) }, newIdempotencyKey())
      doneWithUndo({ message: asked ? t('open.asked', { name: asked }) : t('open.askedNobody'), undo: async (key) => void (await takeBackTask(api, task, key)) })
    } catch {
      toast(t('said.askFailed'), 'danger')
    } finally {
      setAsking(null)
    }
  }

  const said = () => {
    host.onChanged()
    again()
  }

  return (
    <>
      <StillOpenCard
        read={read}
        mayFill={host.mayFill}
        asking={asking}
        hrefOf={(row) => placeOf(row, host.prefix, styleId)}
        styleHref={(id) => `${host.prefix}/products/styles/${encodeURIComponent(id)}`}
        actions={{ onRetry: again, onFill: () => fill.open({ designId: styleId }), onAsk: (row) => void ask(row), onRelease: release, onColour: host.onColour, onLabel: () => setLabelling(true), ...(host.onPrice ? { onPrice: host.onPrice } : {}), protection: <ProtectionAct styleId={styleId} asked onSaid={said} /> }}
      />
      {fill.window}
      {labelling ? (
        <LabelWindow
          styleId={styleId}
          onClose={() => setLabelling(false)}
          onMade={() => {
            setLabelling(false)
            host.onChanged()
            again()
          }}
        />
      ) : null}
    </>
  )
}
