/** @jsxRuntime automatic */
/** @jsxImportSource react */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { getMessages } from '../i18n/messages'
import type { OrderSummary } from '../lib/orders'
import OrderRows from './OrderRows'

const orders: OrderSummary[] = [
  { sessionId: 'cs_test_firstOrder0001', status: 'paid', createdAt: 1, customerName: 'Ana Compradora', itemCount: 2, firstItem: null, refund: 'requested' },
  { sessionId: 'cs_test_secondOrder002', status: 'pending', createdAt: 2, customerName: 'Bruno Cliente', itemCount: 1, firstItem: null, refund: null },
]

for (const locale of ['en-US', 'pt-BR', 'es-ES'] as const) {
  const t = getMessages(locale).orderAdmin
  const markLabels = { requested: t.refundRequested, approved: t.refundApproved, refunded: t.refundDone, declined: t.refundDeclined }
  const render = (hidden: boolean) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <OrderRows orders={orders} products={[]} locale={locale} t={t} markLabels={markLabels} hidden={hidden} />
      </MemoryRouter>,
    )

  test(`${locale}: hidden mode leaves no customer name in the list`, () => {
    const shown = render(false)
    assert.ok(shown.includes('Ana Compradora') && shown.includes('Bruno Cliente'))
    const hidden = render(true)
    for (const name of ['Ana Compradora', 'Bruno Cliente']) assert.ok(!hidden.includes(name), name)
    assert.ok(hidden.includes('#rder0001') && hidden.includes('#Order002'), 'order numbers stay')
  })
}
