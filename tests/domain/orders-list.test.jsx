import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Orders from '../../src/pages/Orders.jsx'
import Clients from '../../src/pages/Clients.jsx'
import { orderQuery } from '../../src/utils/orderQuery.js'

const state = vi.hoisted(() => ({ values: {}, filters: null, orders: [] }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ customers: [{ id: 'customer', fullName: 'Ana Perez', createdAt: '2026-11-01' }], orders: [], catalog: { brands: [] } }) }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { role: 'admin' } }) }))
vi.mock('../../src/context/notifications.js', () => ({ useNotify: () => () => {} }))
vi.mock('../../src/context/workspace.js', () => ({ useWorkspaceState: (key, initial) => [key in state.values ? state.values[key] : typeof initial === 'function' ? initial() : initial, () => {}] }))
vi.mock('../../src/utils/useOrdersPage.js', () => ({ useOrdersPage: filters => { state.filters = filters; return { data: { orders: state.orders, total: state.orders.length }, loading: false } } }))
vi.mock('../../src/components/OrderForm.jsx', () => ({ default: () => null }))
vi.mock('../../src/components/PrintOrderPanel.jsx', () => ({ default: () => null }))
vi.mock('../../src/components/CustomerForm.jsx', () => ({ default: () => null }))

const render = Component => renderToStaticMarkup(<MemoryRouter><Component /></MemoryRouter>)
beforeEach(() => {
  state.values = {}; state.filters = null
  state.orders = [{ id: 'first', orderNumber: 'OS0002', customerName: 'Ana Perez', brand: 'Samsung', model: 'A15', status: 'recibido', price: 45000, diagnosisType: 'revision', createdAt: '2026-11-01' },
    { id: 'second', orderNumber: 'OS0001', customerName: 'Beto Perez', brand: 'Motorola', model: 'G20', status: 'recibido', price: 20000, diagnosisType: 'visible', createdAt: '2026-11-02' }]
})

it('incluye el orden en la consulta y la identidad de caché', () => {
  const query = orderQuery({ sortKey: 'customerName', sortDir: 'asc', limit: 25, offset: 25 })
  expect(query.get('sortKey')).toBe('customerName')
  expect(query.get('sortDir')).toBe('asc')
  expect(query.toString()).not.toBe(orderQuery({ sortKey: 'price', sortDir: 'asc', limit: 25, offset: 25 }).toString())
})

it('envía el orden al servidor y conserva la página recibida sin reordenarla', () => {
  state.values = { 'orders:sortKey': 'orderNumber', 'orders:sortDir': 'asc' }
  const html = render(Orders)
  expect(state.filters).toMatchObject({ sortKey: 'orderNumber', sortDir: 'asc' })
  expect(html.indexOf('data-mobile-order-id="first"')).toBeLessThan(html.indexOf('data-mobile-order-id="second"'))
  expect(html).toContain('aria-sort="ascending"')
  expect(html).toMatch(/<th[^>]*aria-sort="ascending"[^>]*><button/)
})

it('ofrece filas móviles con enlace nativo y los mismos importes especiales de escritorio', () => {
  state.orders = [{ ...state.orders[0], isLegacy: true, price: 32000, rejectedCharge: 5000 }]
  const html = render(Orders)
  expect(html).toContain('href="/ordenes/first"')
  expect(html.match(/Saldo pendiente/g)).toHaveLength(2)
  expect(html.match(/Retiro /g)).toHaveLength(2)
  expect(html).toContain('Más opciones')
})

it('permite abrir una orden desde la tabla de escritorio con un enlace de teclado', () => {
  const html = render(Orders)
  expect(html).toMatch(/<td[^>]*><a[^>]*aria-label="Abrir orden OS0002 de Ana Perez"[^>]*href="\/ordenes\/first"/)
})

it('cierra los filtros secundarios en móvil y cuenta filtros sin contar la búsqueda', () => {
  state.values = { 'orders:q': 'Samsung', 'orders:qInput': 'Samsung', 'orders:status': 'recibido', 'orders:onlyNotNotified': true }
  const html = render(Orders)
  expect(html).toContain('aria-controls="orders-secondary-filters" aria-expanded="false"')
  expect(html).toContain('Filtros (2)')
  expect(html).toContain('aria-pressed="true"')
})

it('da nombres accesibles a búsqueda, filtros, orden y tamaño de página', () => {
  const html = render(Orders)
  for (const label of ['Buscar órdenes', 'Estado de la orden', 'Tipo de equipo', 'Marca del equipo', 'Desde', 'Hasta', 'Ordenar por', 'Dirección del orden', 'Órdenes por página']) expect(html).toContain(`aria-label="${label}"`)
  const clients = render(Clients)
  expect(clients).toContain('aria-label="Buscar clientes"')
  expect(clients).toContain('aria-label="Clientes por página"')
})
