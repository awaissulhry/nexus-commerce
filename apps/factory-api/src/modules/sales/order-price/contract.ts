import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { orderPriceParams, priceAgreedAnswer, priceAgreedBody, orderPriceStateView, orderPriceView, orderPriceWaiting, setOrderPriceAnswer, setOrderPriceBody, shipmentPriceView } from '@nexus/factory-domain/sales/order-price/contracts'

/** The price of one order (factory-domain sales/order-price/contracts: the shapes the web reads too). */
export const priceStateContract = defineContract({ params: orderPriceParams, response: { 200: orderPriceStateView } })
export const priceViewContract = defineContract({ params: orderPriceParams, response: { 200: orderPriceView } })
export const setPriceContract = defineContract({ params: orderPriceParams, body: setOrderPriceBody, response: { 200: setOrderPriceAnswer } })
export const takePriceBackContract = defineContract({ params: orderPriceParams, body: input({ givenId: id() }), response: { 200: output({ view: orderPriceView }) } })
export const agreePriceContract = defineContract({ params: orderPriceParams, body: priceAgreedBody, response: { 200: priceAgreedAnswer } })
export const takeAgreedBackContract = defineContract({ params: orderPriceParams, body: input({ agreedId: id() }), response: { 200: output({ view: orderPriceView }) } })
export const shipmentPriceContract = defineContract({ params: input({ shipmentId: id() }), response: { 200: shipmentPriceView } })
export const pricesWaitingContract = defineContract({ response: { 200: output({ rows: z.array(orderPriceWaiting) }) } })
