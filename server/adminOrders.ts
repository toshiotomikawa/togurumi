import type Stripe from 'stripe'
import type { OrderRecord } from './orders.js'
import type { RefundRequestRecord } from './refunds.js'

/** Refund state shown to staff as a symbol on the order list. */
export type RefundMark = 'requested' | 'approved' | 'declined' | 'refunded' | null

export type PaymentMethod = 'credit' | 'debit' | 'prepaid' | 'card' | 'pix' | 'other' | null

export function refundMark(order: OrderRecord, request: RefundRequestRecord | undefined): RefundMark {
  if (order.status === 'refunded') return 'refunded'
  if (!request) return null
  return request.status === 'pending' ? 'requested' : request.status
}

/** One row of the staff order list: no e-mail, phone or address. */
export function orderSummary(order: OrderRecord, request: RefundRequestRecord | undefined) {
  const first = order.items[0]
  return {
    sessionId: order.sessionId,
    status: order.status,
    createdAt: order.createdAt,
    customerName: order.customerName,
    itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
    firstItem: first ? { slug: first.slug, name: first.name, color: first.color } : null,
    refund: refundMark(order, request),
  }
}

export function orderDetail(order: OrderRecord, request: RefundRequestRecord | undefined, paymentMethod: PaymentMethod) {
  return {
    sessionId: order.sessionId,
    status: order.status,
    createdAt: order.createdAt,
    amountTotal: order.amountTotal,
    currency: order.currency,
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    customerPhone: order.customerPhone,
    shippingAddress: order.shippingAddress,
    shippingAmount: order.shippingAmount,
    shippingService: order.shippingService,
    shippingReview: order.shippingReview,
    items: order.items,
    paymentMethod,
    refund: refundMark(order, request),
    refundRequest: request ? { reason: request.reason, details: request.details, createdAt: request.createdAt } : null,
  }
}

/** Reads how a payment was made from its latest charge (retrieved with `expand: ['latest_charge']`). */
export function paymentMethodOf(paymentIntent: Stripe.PaymentIntent): PaymentMethod {
  const charge = typeof paymentIntent.latest_charge === 'object' ? paymentIntent.latest_charge : null
  const details = charge?.payment_method_details
  if (!details) return null
  if (details.type === 'pix') return 'pix'
  if (details.type === 'card') {
    const funding = details.card?.funding
    return funding === 'credit' || funding === 'debit' || funding === 'prepaid' ? funding : 'card'
  }
  return 'other'
}

/** Keeps the first `limit` rows; `truncated` says older ones were left out (fetch `limit + 1` to know). */
export function limitRows<T>(rows: T[], limit: number) {
  return { rows: rows.slice(0, limit), truncated: rows.length > limit }
}

/** Staff wait at most this long for Stripe before the page shows a dash. */
export const PAYMENT_METHOD_TIMEOUT_MS = 4000

type PaymentIntentReader = { paymentIntents: Pick<Stripe.PaymentIntentResource, 'retrieve'> }

/** How an order was paid, or null when Stripe is slow, down or unsure: the rest of the order still loads. */
export async function loadPaymentMethod(stripe: PaymentIntentReader, paymentIntentId: string): Promise<PaymentMethod> {
  try {
    const intent = await stripe.paymentIntents.retrieve(
      paymentIntentId,
      { expand: ['latest_charge'] },
      { timeout: PAYMENT_METHOD_TIMEOUT_MS, maxNetworkRetries: 0 },
    )
    return paymentMethodOf(intent)
  } catch (err) {
    console.warn('[orders] payment method unavailable:', err instanceof Error ? err.message : err)
    return null
  }
}
