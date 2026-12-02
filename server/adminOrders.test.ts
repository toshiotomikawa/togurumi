import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type Stripe from 'stripe'
import { PAYMENT_METHOD_TIMEOUT_MS, limitRows, loadPaymentMethod, orderSummary, paymentMethodOf, refundMark } from './adminOrders.js'
import type { OrderInput, OrderRecord } from './orders.js'

const USER_AGENT = 'admin-orders-test'
const originalCwd = process.cwd()

const paidOrder: OrderInput = {
  sessionId: 'cs_test_paidOrder0001',
  status: 'paid',
  amountTotal: 17980,
  currency: 'brl',
  paymentIntentId: null,
  customerEmail: 'buyer@example.com',
  customerName: 'Test Buyer',
  customerPhone: '+55 41 90000-0000',
  shippingAddress: { name: 'Test Buyer', line1: 'Rua Exemplo, 1', line2: null, city: 'Cidade', state: 'PR', postalCode: '00000-000', country: 'BR' },
  items: [
    { slug: 'urso-mochi', name: 'Urso Mochi (Rosa)', color: 'Rosa', quantity: 2, unitAmount: 8990 },
    { slug: 'abelha', name: 'Abelha', color: '', quantity: 1, unitAmount: 5000 },
  ],
}

const record = (status: OrderRecord['status']): OrderRecord => ({
  ...paidOrder,
  status,
  shippingAmount: 0,
  shippingService: null,
  shippingReview: null,
  stockApplied: false,
  stockIssues: [],
  createdAt: 1,
  updatedAt: 1,
})
const request = (status: 'pending' | 'approved' | 'declined') => ({
  id: 'r1', sessionId: paidOrder.sessionId, email: 'buyer@example.com', reason: 'other' as const, details: '', status, createdAt: 1, updatedAt: 1,
})

test('the refund mark follows the request, and a refunded order wins', () => {
  assert.equal(refundMark(record('paid'), undefined), null)
  assert.equal(refundMark(record('paid'), request('pending')), 'requested')
  assert.equal(refundMark(record('paid'), request('approved')), 'approved')
  assert.equal(refundMark(record('paid'), request('declined')), 'declined')
  assert.equal(refundMark(record('refunded'), request('approved')), 'refunded')
  assert.equal(refundMark(record('refunded'), undefined), 'refunded')
})

test('a list row counts every piece and carries no e-mail, phone or address', () => {
  const row = orderSummary(record('paid'), undefined)
  assert.equal(row.itemCount, 3)
  assert.deepEqual(row.firstItem, { slug: 'urso-mochi', name: 'Urso Mochi (Rosa)', color: 'Rosa' })
  const text = JSON.stringify(row)
  for (const secret of ['buyer@example.com', '90000', 'Rua Exemplo', '00000-000']) assert.ok(!text.includes(secret), secret)
})

test('payment method: credit, debit, prepaid, other cards, Pix, other and unknown', () => {
  const intent = (details: unknown) => ({ latest_charge: details === undefined ? null : { payment_method_details: details } }) as unknown as Stripe.PaymentIntent
  assert.equal(paymentMethodOf(intent({ type: 'card', card: { funding: 'credit' } })), 'credit')
  assert.equal(paymentMethodOf(intent({ type: 'card', card: { funding: 'debit' } })), 'debit')
  assert.equal(paymentMethodOf(intent({ type: 'card', card: { funding: 'prepaid' } })), 'prepaid')
  assert.equal(paymentMethodOf(intent({ type: 'card', card: { funding: 'unknown' } })), 'card')
  assert.equal(paymentMethodOf(intent({ type: 'pix', pix: {} })), 'pix')
  assert.equal(paymentMethodOf(intent({ type: 'boleto' })), 'other')
  assert.equal(paymentMethodOf(intent(undefined)), null)
  assert.equal(paymentMethodOf({ latest_charge: 'ch_123' } as unknown as Stripe.PaymentIntent), null, 'an unexpanded charge is unknown')
})

test('the payment method lookup expands the charge, gives up fast and turns any failure into a dash', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const calls: unknown[][] = []
  const paid = { latest_charge: { payment_method_details: { type: 'pix', pix: {} } } }
  const ok = { paymentIntents: { retrieve: async (...args: unknown[]) => { calls.push(args); return paid } } }
  assert.equal(await loadPaymentMethod(ok as never, 'pi_1'), 'pix')
  assert.deepEqual(calls[0], ['pi_1', { expand: ['latest_charge'] }, { timeout: PAYMENT_METHOD_TIMEOUT_MS, maxNetworkRetries: 0 }])
  assert.ok(PAYMENT_METHOD_TIMEOUT_MS <= 5000, 'staff never wait long for a cosmetic field')
  const down = { paymentIntents: { retrieve: async () => { throw new Error('timed out') } } }
  assert.equal(await loadPaymentMethod(down as never, 'pi_1'), null)
})

test('the list says it was cut only when rows were really left out', () => {
  const rows = (count: number) => Array.from({ length: count }, (_, index) => index)
  assert.deepEqual(limitRows(rows(300), 300), { rows: rows(300), truncated: false })
  assert.deepEqual(limitRows(rows(301), 300), { rows: rows(300), truncated: true })
  assert.deepEqual(limitRows(rows(2), 300), { rows: rows(2), truncated: false })
})

// Routes, against the local stores in a temporary folder.
let tempDir: string
let server: http.Server
let baseUrl: string
let staffCookie: string

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'togurumi-admin-orders-'))
  process.chdir(tempDir)
  for (const name of ['DATABASE_URL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'TOGURUMI_REDIS_KV_REST_API_URL', 'TOGURUMI_REDIS_KV_REST_API_TOKEN', 'VERCEL', 'STRIPE_SECRET_KEY']) {
    process.env[name] = ''
  }
  process.env.NODE_ENV = 'test'

  const { default: app } = await import('./index.js')
  const { createUser } = await import('./store.js')
  const { localOrderStore } = await import('./orders.js')
  const { localRefundStore } = await import('./refunds.js')

  await localOrderStore.upsertOrder(paidOrder)
  await localOrderStore.upsertOrder({ ...paidOrder, sessionId: 'cs_test_pixWaiting0002', status: 'pending', customerName: 'Pix Buyer' })
  await localRefundStore.add({ sessionId: paidOrder.sessionId, reason: 'other', details: 'Too small' })

  server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  await createUser('equipe', 'senha-de-teste', 'moderator')
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:5174', 'user-agent': USER_AGENT },
    body: JSON.stringify({ username: 'equipe', password: 'senha-de-teste' }),
  })
  assert.equal(login.status, 200)
  staffCookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
  assert.ok(staffCookie)
})

after(async () => {
  server?.closeAllConnections()
  await new Promise((resolve) => server?.close(resolve))
  process.chdir(originalCwd)
  try {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch (err) {
    // Windows can hold the folder a moment longer; a leftover temp folder is not a test failure.
    console.warn('[test] temp folder left behind:', tempDir, err instanceof Error ? err.message : err)
  }
})

const get = (url: string, cookie?: string) => fetch(`${baseUrl}${url}`, { headers: { 'user-agent': USER_AGENT, ...(cookie ? { cookie } : {}) } })

test('anonymous visitors get neither the list nor an order', async () => {
  assert.equal((await get('/api/admin/orders')).status, 401)
  assert.equal((await get(`/api/admin/orders/${paidOrder.sessionId}`)).status, 401)
})

test('staff get the list, newest first, with refund marks and no contact details', async () => {
  const response = await get('/api/admin/orders', staffCookie)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { orders, truncated } = await response.json() as { orders: { sessionId: string; status: string; refund: string | null }[]; truncated: boolean }
  assert.equal(truncated, false)
  assert.deepEqual(orders.map((order) => [order.sessionId, order.status, order.refund]), [
    ['cs_test_pixWaiting0002', 'pending', null],
    [paidOrder.sessionId, 'paid', 'requested'],
  ])
  const text = JSON.stringify(orders)
  for (const secret of ['buyer@example.com', '90000', 'Rua Exemplo']) assert.ok(!text.includes(secret), secret)
})

test('staff get one order in full; unknown or malformed numbers are 404', async () => {
  const response = await get(`/api/admin/orders/${paidOrder.sessionId}`, staffCookie)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { order } = await response.json() as { order: Record<string, unknown> }
  assert.equal(order.customerEmail, 'buyer@example.com')
  assert.equal(order.paymentMethod, null, 'no Stripe key here: the method is unknown, not an error')
  assert.deepEqual(order.refundRequest && (order.refundRequest as { details: string }).details, 'Too small')
  assert.equal((await get('/api/admin/orders/cs_test_missing0003', staffCookie)).status, 404)
  for (const id of ['not-an-order', '__proto__', 'constructor', 'hasOwnProperty']) {
    assert.equal((await get(`/api/admin/orders/${id}`, staffCookie)).status, 404, id)
  }
  assert.equal((await get('/api/admin/refund-requests', staffCookie)).headers.get('cache-control'), 'no-store')
})
