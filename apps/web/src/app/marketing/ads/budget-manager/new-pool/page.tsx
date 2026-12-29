import type { Metadata } from 'next'
import { Suspense } from 'react'
import { PoolMaker } from '../_pools/PoolMaker'

export const metadata: Metadata = { title: 'New shared money · Nexus Advertising' }
export default function Page() { return <Suspense><PoolMaker /></Suspense> }
