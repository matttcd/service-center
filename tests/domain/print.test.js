import { expect, it, vi } from 'vitest'
vi.mock('../../src/utils/api.js', () => ({ api: vi.fn() }))
import { api } from '../../src/utils/api.js'
import { printOrderServer } from '../../src/utils/print.js'

it('solicita dos copias por defecto y permite elegir la cantidad para órdenes y plantillas', async () => {
  await printOrderServer('order-1', 'A4')
  expect(api).toHaveBeenLastCalledWith('/orders/order-1/print', { method: 'POST', body: { printer: 'A4', copies: 2, includeLabel: true } })
  await printOrderServer('order-1', 'A4', 3)
  expect(api).toHaveBeenLastCalledWith('/orders/order-1/print', { method: 'POST', body: { printer: 'A4', copies: 3, includeLabel: true } })
  await printOrderServer(null, null, 1)
  expect(api).toHaveBeenLastCalledWith('/order-template/print', { method: 'POST', body: { printer: null, copies: 1, includeLabel: true } })
})

it('permite imprimir únicamente las órdenes', async () => {
  await printOrderServer('order-1', null, 2, false)
  expect(api).toHaveBeenLastCalledWith('/orders/order-1/print', { method: 'POST', body: { printer: null, copies: 2, includeLabel: false } })
})
