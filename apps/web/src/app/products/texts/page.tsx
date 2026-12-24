// /products/texts — AI texts: a tab of Products (24 December 2026). The old pages `/listings/generate` and "AI fill" of Drafts lead here.
import type { Metadata } from 'next'
import { Suspense } from 'react'
import ProductsNextLayout from '../next/layout'
import { TextsClient } from './TextsClient'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'AI texts' }

export default function TextsPage() {
  return <ProductsNextLayout><Suspense><TextsClient /></Suspense></ProductsNextLayout>
}
