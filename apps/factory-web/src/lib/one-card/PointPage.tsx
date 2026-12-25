import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { useT } from '../i18n/provider'
import { WithMessages } from '../../record-panels/i18n'
import './point-page.css'

/** The list "Get the factory ready", with its points open. */
export const readyListHref = (prefix: string): string => `${prefix}/admin?show=points`

/** One point of "Get the factory ready" on a page of its own: the way back to the list, its name, what it is in one line, and only what it asks. Draws. */
export function PointPage(props: { readonly prefix: string; readonly title: string; readonly line: string; readonly children?: ReactNode }) {
  return (
    <WithMessages namespaces={['factory-setup']}>
      <Page {...props} />
    </WithMessages>
  )
}

function Page({ prefix, title, line, children }: { readonly prefix: string; readonly title: string; readonly line: string; readonly children?: ReactNode }) {
  const t = useT('factory-setup')
  return (
    <div className="fw-point-page">
      <Link className="fw-point-page-back" href={readyListHref(prefix)}>
        <ChevronLeft size={16} aria-hidden /> {t('title')}
      </Link>
      <Card padded>
        <section className="fw-point-page-body" aria-labelledby="fw-point-page">
          <h1 id="fw-point-page" className="fw-point-page-title">
            {title}
          </h1>
          <p className="fw-point-page-line">{line}</p>
          {children}
        </section>
      </Card>
    </div>
  )
}
