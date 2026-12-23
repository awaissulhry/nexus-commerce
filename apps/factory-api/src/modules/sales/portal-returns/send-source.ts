import type { TaskSource } from '../../../platform/portal/tasks/sources'

/**
 * The goods of a return we said yes to, to send back: one task per return (`ReturnGoods:<returnId>`), kept to the return's facts by
 * ./send-task.ts. The customer may mark them as sent and undo that; the goods at our door close it by themselves.
 */
export const RETURN_GOODS_SOURCE: TaskSource = Object.freeze<TaskSource>({ name: 'sales.returnGoods', prefix: 'ReturnGoods', kinds: ['SEND_GOODS_BACK'], partnerDone: true })

export const returnGoodsKey = (returnId: string): string => `${RETURN_GOODS_SOURCE.prefix}:${returnId}`
