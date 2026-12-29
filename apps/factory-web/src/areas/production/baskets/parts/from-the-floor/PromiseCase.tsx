'use client'

import { useEffect, useState } from 'react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { BASKETS_NAMESPACE, BASKETS_NAMESPACES } from '../../model'
import { PromiseWindow, type PromiseWindowModel } from './PromiseWindow'

/** The window as it opens in life: over its button, while the order is still read, and ready a moment later. */
export function PromiseCase({ model }: { readonly model: PromiseWindowModel }) {
  return (
    <WithMessages namespaces={[...BASKETS_NAMESPACES, 'ds-words']}>
      <Door model={model} />
    </WithMessages>
  )
}

function Door({ model }: { readonly model: PromiseWindowModel }) {
  const t = useT(BASKETS_NAMESPACE)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState<PromiseWindowModel>(model)
  const show = () => {
    setNow({ ...model, current: null, date: '', busy: true })
    setOpen(true)
  }
  useEffect(() => {
    if (!open || !now.busy) return
    const read = setTimeout(() => setNow(model), 400)
    return () => clearTimeout(read)
  }, [open, now.busy, model])
  return (
    <>
      <Button size="sm" onClick={show}>
        {t('promise.title')}
      </Button>
      {open ? <PromiseWindow model={now} onDate={(date) => setNow({ ...now, date })} onReason={(reason) => setNow({ ...now, reason })} onSave={() => setOpen(false)} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
