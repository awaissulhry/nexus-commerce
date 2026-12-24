// /catalog/organize — Families: a tab of Products (24 December 2026). It took the place of the old Organize page at the same
// address; `/pim/review` and `/pim` lead here too (next.config.js).
import type { Metadata } from 'next'
import ProductsNextLayout from '@/app/products/next/layout'
import { FamiliesClient } from './_families/FamiliesClient'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Families' }

export default function FamiliesPage() {
  return <ProductsNextLayout><FamiliesClient /></ProductsNextLayout>
}
