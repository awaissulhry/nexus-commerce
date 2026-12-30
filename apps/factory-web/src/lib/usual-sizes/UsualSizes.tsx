'use client'

import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../record-panels/i18n'
import { newIdempotencyKey } from '../api/client'
import { ApiError } from '../api/errors'
import { useT } from '../i18n/provider'
import { useOfficeApi, useOfficeSession } from '../session/context'
import './usual-sizes.css'

const NS = 'products-new'
const listsSchema = z.object({ scales: z.array(z.object({ status: z.string(), sizes: z.array(z.unknown()) })) })
const madeSchema = z.object({ made: z.object({ sizes: z.number() }) })

/** A list to pick a size from; "one size" alone is none. */
export const hasSizeList = (scales: z.infer<typeof listsSchema>['scales']): boolean => scales.some((scale) => scale.status === 'ACTIVE' && scale.sizes.length > 1)

export interface UsualSizesProps {
  /** The host knows already that there is no list; else it is asked here, and with one nothing is drawn. */
  readonly none?: boolean
  readonly onMade: () => void
}

/**
 * A new factory has no size list, and then no size is one of its own. Where a size is asked, its usual lists stand one press away (44 to 60, S to
 * XXL): the same two that "Fill in the usual things" makes, and like there they can be changed afterwards.
 */
export function UsualSizes(props: UsualSizesProps) {
  return (
    <WithMessages namespaces={[NS]}>
      <Usual {...props} />
    </WithMessages>
  )
}

function Usual({ none = false, onMade }: UsualSizesProps) {
  const api = useOfficeApi()
  // Who manages the products makes them; anyone else reads who can. (The server asks it for every company: the lists are the whole factory's.)
  const may = useOfficeSession().permissions.includes('product.styles.manage')
  const t = useT(NS)
  const [asked, setAsked] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const key = useRef<string | null>(null)
  useEffect(() => {
    if (none) return
    const abort = new AbortController()
    api
      .get('/product/size-scales', { query: { status: 'ACTIVE' }, schema: listsSchema, signal: abort.signal })
      .then(({ scales }) => setAsked(!hasSizeList(scales)))
      .catch(() => undefined)
    return () => abort.abort()
  }, [api, none])
  if (!none && asked !== true) return null
  const make = async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    key.current ??= newIdempotencyKey()
    try {
      await api.post('/admin/setup/fill', { body: { sizes: true }, schema: madeSchema, idempotencyKey: key.current })
      key.current = null
      onMade()
    } catch (error) {
      const refused = error instanceof ApiError && error.status !== null && error.status < 500
      if (refused) key.current = null // answered: the next press is another act; a lost answer is asked again with the same key
      setProblem(t(refused && error.status === 403 ? 'usual.who' : 'usual.failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="fw-usual" role="group" aria-label={t('usual.none')}>
      <span className="fw-usual-t">
        <b>{t('usual.none')}</b>
        <span>{may ? t('usual.note') : t('usual.who')}</span>
        {problem ? (
          <span className="fw-usual-wrong" role="alert">
            {problem}
          </span>
        ) : null}
      </span>
      {may ? (
        <Button size="sm" variant="primary" heldReason={busy ? t('busy') : null} aria-busy={busy || undefined} onClick={() => void make()}>
          {t('usual.make')}
        </Button>
      ) : null}
    </div>
  )
}
