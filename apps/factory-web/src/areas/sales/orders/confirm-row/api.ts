import { z } from 'zod'
import { OTHER_PRODUCT_KINDS } from '@nexus/factory-domain/sales/other-products/rules'
import { typeView } from '@nexus/factory-domain/product/types/contracts'
import type { ApiClient } from '../../../../lib/api/client'
import { findCustomerStyles } from '../../inquiries/api'
import { mapStylesOf } from '../../inquiries/catalogue-model'
import type { FactoryType } from './model'
import type { StyleChoice } from './view/ConfirmLines'

/** What both Confirm doors read of a line without a product (the server's sales/other-products/fields): its kind, "Did you mean …?". */
export const otherKindSchema = z.enum(OTHER_PRODUCT_KINDS).nullable().catch(null)
export const closeProductSchema = z.object({ styleId: z.string(), code: z.string(), name: z.string(), same: z.boolean() })

/** The factory's own product types: the kinds a new product may be (product.styles.view). */
export const readFactoryTypes = (api: ApiClient, companyId: string | null, signal?: AbortSignal): Promise<readonly FactoryType[]> =>
  api.get('/product/types', { query: { status: 'ACTIVE', companyId: companyId ?? undefined }, schema: z.object({ types: z.array(typeView) }), signal }).then((answer) => answer.types)

/** The products this customer's order may take: its own and the factory's range, never another customer's (the brand wall). */
export const readStyleChoices = (api: ApiClient, customerId: string, signal?: AbortSignal): Promise<readonly StyleChoice[]> =>
  findCustomerStyles(api, customerId, signal).then((all) => mapStylesOf(all, customerId).map((style) => ({ id: style.id, code: style.code, name: style.name, own: !!style.brand })))
