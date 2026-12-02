import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import type { PoolClient } from 'pg'
import { localOrderStore, type OrderInput } from '../orders.js'
import { handleStripeWebhook, type StripeWebhookDependencies } from '../stripeWebhook.js'
import { createRuntimeOrderStore } from './orderStore.js'
import { runMigrations } from './postgres.js'
import { PostgresOrderStore } from './postgresOrderStore.js'

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))

async function createTestStore() {
  const db = new PGlite()
  const migrationClient = {
    query: async (sql: string, params?: unknown[]) => {
      if (!params && sql.includes(';')) {
        await db.exec(sql)
        return { rows: [] }
      }
      return db.query(sql, params)
    },
  } as unknown as PoolClient
  await runMigrations(migrationClient, path.join(root, 'server', 'persistence', 'migrations'))
  return { db, store: new PostgresOrderStore(db as unknown as PoolClient) }
}

const baseOrder: OrderInput = {
  sessionId: 'cs_test_pg',
  status: 'pending',
  amountTotal: 17980,
  currency: 'brl',
  paymentIntentId: null,
  customerEmail: 'buyer@example.com',
  customerName: 'Test Buyer',
  customerPhone: null,
  shippingAddress: { name: 'Test Buyer', line1: 'Rua Exemplo, 1', line2: null, city: 'Cidade', state: 'PR', postalCode: '00000-000', country: 'BR' },
  items: [{ slug: 'urso-mochi', name: 'Urso Mochi (Rosa)', color: 'Rosa', quantity: 2, unitAmount: 8990 }],
}

test('runtime selection keeps the local adapter when DATABASE_URL is absent', () => {
  assert.equal(createRuntimeOrderStore(''), localOrderStore)
  assert.ok(createRuntimeOrderStore('postgres://example.invalid/togurumi') instanceof PostgresOrderStore)
})

test('Stripe event ids are claimed once and can be released for a retry', async () => {
  const { db, store } = await createTestStore()
  try {
    assert.equal(await store.claimEvent('evt_1', 'checkout.session.completed'), true)
    assert.equal(await store.claimEvent('evt_1', 'checkout.session.completed'), false)
    await store.releaseEvent('evt_1')
    assert.equal(await store.claimEvent('evt_1', 'checkout.session.completed'), true)
  } finally {
    await db.close()
  }
})

test('orders upsert by session, keep paid final and claim stock once', async () => {
  const { db, store } = await createTestStore()
  try {
    const pending = await store.upsertOrder(baseOrder)
    assert.equal(pending.status, 'pending')
    assert.deepEqual(pending.items, baseOrder.items)
    assert.deepEqual(pending.shippingAddress, baseOrder.shippingAddress)

    const paid = await store.upsertOrder({ ...baseOrder, status: 'paid', paymentIntentId: 'pi_1', customerEmail: null })
    assert.equal(paid.status, 'paid')
    assert.equal(paid.paymentIntentId, 'pi_1')
    assert.equal(paid.customerEmail, 'buyer@example.com', 'missing details keep the stored value')

    assert.equal((await store.upsertOrder({ ...baseOrder, status: 'failed' })).status, 'paid')
    assert.equal((await store.upsertOrder({ ...baseOrder, status: 'pending', items: [] })).items.length, 1)

    const issue = { slug: 'urso-mochi', requested: 2, available: 1 }
    await store.recordStockIssues('cs_test_pg', [issue])
    await store.recordStockIssues('cs_test_pg', [{ ...issue, slug: 'polvo-ollie' }])
    await store.markStockApplied('cs_test_pg')
    const stored = await store.getOrder('cs_test_pg')
    assert.equal(stored?.stockApplied, true)
    assert.deepEqual(stored?.stockIssues.map((entry) => entry.slug), ['urso-mochi', 'polvo-ollie'])
    assert.equal(await store.getOrder('cs_test_missing'), null)
  } finally {
    await db.close()
  }
})

test('a failed order ignores a late pending event but accepts a later payment', async () => {
  const { db, store } = await createTestStore()
  try {
    await store.upsertOrder({ ...baseOrder, status: 'failed' })
    assert.equal((await store.upsertOrder(baseOrder)).status, 'failed')
    assert.equal((await store.upsertOrder({ ...baseOrder, status: 'paid' })).status, 'paid')
  } finally {
    await db.close()
  }
})

test('reservations hold stock across checkouts and stock items are claimed once', async () => {
  const { db, store } = await createTestStore()
  try {
    const stock = { 'urso-mochi': 3, 'polvo-ollie': 1 }
    const later = Date.now() + 60 * 60 * 1000

    assert.deepEqual(
      await store.reserveStock('res_1', [{ slug: 'urso-mochi', quantity: 1 }, { slug: 'urso-mochi', quantity: 1 }], stock, later),
      { ok: true },
    )
    assert.deepEqual(
      await store.reserveStock('res_2', [{ slug: 'polvo-ollie', quantity: 1 }, { slug: 'urso-mochi', quantity: 2 }], stock, later),
      { ok: false, slug: 'urso-mochi', available: 1 },
    )
    const partial = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM stock_reservations WHERE reservation_id = 'res_2'")
    assert.equal(partial.rows[0]?.count, 0, 'a refused reservation holds nothing')

    // Expired holds do not count.
    assert.equal((await store.reserveStock('res_old', [{ slug: 'polvo-ollie', quantity: 1 }], stock, Date.now() - 1000)).ok, true)
    assert.equal((await store.reserveStock('res_3', [{ slug: 'polvo-ollie', quantity: 1 }], stock, later)).ok, true)

    await store.releaseReservation('res_1')
    assert.equal((await store.reserveStock('res_4', [{ slug: 'urso-mochi', quantity: 3 }], stock, later)).ok, true)

    // Deducted items are claimed once per product and stop counting as held.
    assert.equal(await store.claimStockItem('res_4', 'cs_4', 'urso-mochi', 3), true)
    assert.equal(await store.claimStockItem('res_4', 'cs_4', 'urso-mochi', 3), false)
    assert.equal((await store.reserveStock('res_5', [{ slug: 'urso-mochi', quantity: 3 }], stock, later)).ok, true)
    await store.releaseStockItem('res_4', 'urso-mochi')
    assert.equal(await store.claimStockItem('res_4', 'cs_4', 'urso-mochi', 3), true)
  } finally {
    await db.close()
  }
})


test('production never falls back to the local order store', () => {
  const previous = process.env.NODE_ENV
  try {
    process.env.NODE_ENV = 'production'
    assert.throws(() => createRuntimeOrderStore('  '), /DATABASE_URL is required/)
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous
  }
})

test('stock claims only become durable after the locked operation succeeds', async () => {
  const { db, store } = await createTestStore()
  try {
    await assert.rejects(store.withStockLock('urso', async (tx) => {
      assert.equal(await tx.claimStockItem('res_lock', 'cs_lock', 'urso', 1), true)
      throw new Error('sheet failed')
    }), /sheet failed/)
    const result = await store.withStockLock('urso', async (tx) => {
      return tx.claimStockItem('res_lock', 'cs_lock', 'urso', 1)
    })
    assert.equal(result, true, 'the failed transaction did not leave a claim')
    assert.equal(await store.withStockLock('urso', tx => tx.claimStockItem('res_lock', 'cs_lock', 'urso', 1)), false)
  } finally {
    await db.close()
  }
})

test('a refunded order is final and each deduction is returned once', async () => {
  const { db, store } = await createTestStore()
  try {
    await store.upsertOrder({ ...baseOrder, status: 'paid' })
    await store.claimStockItem('res_refund', 'cs_test_pg', 'urso-mochi', 2)
    await store.claimStockItem('res_refund', 'cs_test_pg', 'polvo-ollie', 1)
    await store.claimStockItem('res_other', 'cs_other', 'urso-mochi', 5)
    await store.markStockApplied('cs_test_pg')

    const polvo = { reservationId: 'res_refund', slug: 'polvo-ollie', quantity: 1 }
    const urso = { reservationId: 'res_refund', slug: 'urso-mochi', quantity: 2 }
    assert.deepEqual(await store.listUnreturnedStock('cs_test_pg'), [polvo, urso])

    assert.equal(await store.claimStockReturn('res_refund', 'urso-mochi'), true)
    assert.equal(await store.claimStockReturn('res_refund', 'urso-mochi'), false)
    assert.equal(await store.claimStockReturn('res_refund', 'dragao'), false)
    await store.releaseStockReturn('res_refund', 'urso-mochi')
    await assert.rejects(store.withStockLock('urso-mochi', async (tx) => {
      assert.equal(await tx.claimStockReturn('res_refund', 'urso-mochi'), true)
      throw new Error('sheet failed')
    }), /sheet failed/)
    assert.deepEqual(await store.listUnreturnedStock('cs_test_pg'), [polvo, urso], 'a failed return leaves no claim')
    assert.equal(await store.claimStockReturn('res_refund', 'urso-mochi'), true)
    assert.deepEqual(await store.listUnreturnedStock('cs_test_pg'), [polvo])
    assert.equal(await store.claimStockItem('res_refund', 'cs_test_pg', 'urso-mochi', 2), false, 'a returned item is not deducted again')

    await store.markRefunded('cs_test_pg')
    for (const status of ['pending', 'paid', 'failed'] as const) {
      assert.equal((await store.upsertOrder({ ...baseOrder, status })).status, 'refunded')
    }
    assert.equal((await store.getOrder('cs_test_pg'))?.stockApplied, true)
  } finally {
    await db.close()
  }
})

test('paid orders still work before the refund migration is applied', async () => {
  const { db, store } = await createTestStore()
  try {
    await db.exec(`
      ALTER TABLE order_stock_items DROP COLUMN returned_at;
      ALTER TABLE orders DROP CONSTRAINT orders_status_check;
      ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('pending', 'paid', 'failed'));
    `)
    assert.equal((await store.upsertOrder(baseOrder)).status, 'pending')
    assert.equal((await store.upsertOrder({ ...baseOrder, status: 'paid' })).status, 'paid')
    assert.equal(await store.claimStockItem('res_old', 'cs_test_pg', 'urso-mochi', 2), true)
    await store.markStockApplied('cs_test_pg')
    const later = Date.now() + 60_000
    assert.equal((await store.reserveStock('res_new', [{ slug: 'urso-mochi', quantity: 1 }], { 'urso-mochi': 1 }, later)).ok, true)
  } finally {
    await db.close()
  }
})

test('the webhook refunds a Postgres order once, across a failed sheet write', async () => {
  const { db, store } = await createTestStore()
  try {
    const session = {
      id: 'cs_test_pg',
      object: 'checkout.session',
      payment_status: 'paid',
      amount_total: 17980,
      payment_intent: 'pi_pg',
      metadata: { source: 'togurumi-shop', reservation_id: 'res_pg' },
    }
    let failReturn = true
    let returned = 0
    let deducted = 0
    const deps = {
      webhookSecret: 'whsec_test_placeholder_for_unit_tests',
      constructEvent: (payload: Buffer) => JSON.parse(payload.toString()),
      listLineItems: async () => baseOrder.items,
      orderStore: store,
      applyStock: async (_slug: string, quantity: number) => {
        deducted += quantity
        return null
      },
      findCheckoutSession: async () => session,
      returnStock: async (_slug: string, quantity: number) => {
        if (failReturn) throw new Error('sheet unavailable')
        returned += quantity
        return true
      },
    } as unknown as StripeWebhookDependencies
    const deliver = (id: string, type: string, object: object) => (
      handleStripeWebhook(deps, Buffer.from(JSON.stringify({ id, type, data: { object } })), 'signed')
    )
    const charge = { object: 'charge', refunded: true, payment_intent: 'pi_pg' }

    assert.equal((await deliver('evt_paid', 'checkout.session.completed', session)).body.status, 'paid')
    assert.equal((await deliver('evt_refund', 'charge.refunded', charge)).status, 500)
    assert.equal((await store.getOrder('cs_test_pg'))?.status, 'paid')
    failReturn = false
    assert.equal((await deliver('evt_refund', 'charge.refunded', charge)).body.status, 'refunded')
    assert.equal((await deliver('evt_refund_again', 'charge.refunded', charge)).body.status, 'refunded')
    assert.equal((await deliver('evt_paid_again', 'checkout.session.completed', session)).body.status, 'refunded')
    assert.equal(deducted, 2)
    assert.equal(returned, 2)
  } finally {
    await db.close()
  }
})

test('listOrders returns the newest orders first, up to the limit', async () => {
  const { db, store } = await createTestStore()
  for (const [index, sessionId] of ['cs_test_older', 'cs_test_middle', 'cs_test_newest'].entries()) {
    await store.upsertOrder({ ...baseOrder, sessionId })
    await db.query('UPDATE orders SET created_at = $2 WHERE session_id = $1', [sessionId, new Date(Date.UTC(2026, 10, 1 + index))])
  }
  assert.deepEqual((await store.listOrders(2)).map((order) => order.sessionId), ['cs_test_newest', 'cs_test_middle'])
  assert.equal((await store.listOrders(10)).length, 3)
})
