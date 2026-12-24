/**
 * Settings › Shared products (AE.2 + AE.3 screens). Plan: docs/2026-09-16-assortment-engine-plan.md §19.
 * Thin server shell; the client component loads everything for the business in the URL.
 */
import { SettingsPage } from '../_shell/SettingsShell'
import SharingClient from './SharingClient'

export const dynamic = 'force-dynamic'

export default function SharedProductsSettingsPage() {
  return <SettingsPage title="Businesses" subtitle="Products and stock that two of your businesses use together."><SharingClient /></SettingsPage>
}
