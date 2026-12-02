import type { ShopProduct } from './shop'
import { slugify } from './slug'

export type OrderStatus = 'pending' | 'paid' | 'failed' | 'refunded'
export type RefundMark = 'requested' | 'approved' | 'declined' | 'refunded' | null
export type PaymentMethod = 'credit' | 'debit' | 'prepaid' | 'card' | 'pix' | 'other' | null

export type OrderSummary = {
  sessionId: string
  status: OrderStatus
  createdAt: number
  customerName: string | null
  itemCount: number
  firstItem: { slug: string; name: string; color: string } | null
  refund: RefundMark
}

export type OrderDetail = {
  sessionId: string
  status: OrderStatus
  createdAt: number
  amountTotal: number
  currency: string
  customerName: string | null
  customerEmail: string | null
  customerPhone: string | null
  shippingAddress: {
    name: string | null
    line1: string | null
    line2: string | null
    city: string | null
    state: string | null
    postalCode: string | null
    country: string | null
  } | null
  shippingAmount: number
  shippingService: string | null
  shippingReview: string | null
  items: { slug: string; name: string; color: string; quantity: number; unitAmount: number }[]
  paymentMethod: PaymentMethod
  refund: RefundMark
  refundRequest: { reason: string; details: string; createdAt: number } | null
}

export class OrderRequestError extends Error {
  readonly code: 'unauthorized' | 'not_found' | 'failed'

  constructor(code: 'unauthorized' | 'not_found' | 'failed') {
    super(code)
    this.code = code
  }
}

async function adminGet<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: 'include' })
  if (response.status === 401) throw new OrderRequestError('unauthorized')
  if (response.status === 404) throw new OrderRequestError('not_found')
  if (!response.ok) throw new OrderRequestError('failed')
  return response.json() as Promise<T>
}

/** `truncated` is true when the list stops at the server's limit and older orders are left out. */
export async function fetchOrders(): Promise<{ orders: OrderSummary[]; truncated: boolean }> {
  return adminGet<{ orders: OrderSummary[]; truncated: boolean }>('/api/admin/orders')
}

export async function fetchOrder(sessionId: string): Promise<OrderDetail> {
  return (await adminGet<{ order: OrderDetail }>(`/api/admin/orders/${encodeURIComponent(sessionId)}`)).order
}

/** The last 8 characters: enough to tell orders apart; the full number is on the order page. */
export function shortOrderNumber(sessionId: string) {
  return sessionId.slice(-8)
}

const HIDDEN_KEY = 'togurumi-orders-hidden'
const tabStorage = () => sessionStorage

/** Customer names start hidden, so a screenshot is safe by default; the choice is kept for this tab only. */
export function readHidden(storage: () => Storage = tabStorage) {
  try {
    return storage().getItem(HIDDEN_KEY) !== 'no'
  } catch {
    return true
  }
}

export function saveHidden(hidden: boolean, storage: () => Storage = tabStorage) {
  try {
    storage().setItem(HIDDEN_KEY, hidden ? 'yes' : 'no')
  } catch {
    // Storage blocked: the switch still works until the page reloads.
  }
}

/** The shop photo of an ordered piece, in its colour when there is one. */
export function itemPhoto(products: ShopProduct[], item: { slug: string; color: string } | null) {
  if (!item) return ''
  const product = products.find((entry) => slugify(entry.name) === item.slug)
  return (item.color && product?.imagesByColor[item.color]) || product?.image || ''
}
