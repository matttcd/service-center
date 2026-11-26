import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import OrderQueue from '../../src/components/OrderQueue.jsx'

const renderToStaticMarkup = element => renderMarkup(<MemoryRouter>{element}</MemoryRouter>)

const state = vi.hoisted(() => ({ orders: [], tab: 'mine', role: 'tecnico', search: '' }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ orders: state.orders, loading: false }) }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 'tech', role: state.role } }) }))
vi.mock('../../src/context/workspace.js', () => ({ useWorkspaceState: () => [{ tab: state.tab, search: state.search, scroll: 0 }, () => {}] }))
vi.mock('../../src/pages/OrderDetail.jsx', () => ({ default: () => null }))
vi.mock('../../src/components/OrderForm.jsx', () => ({ default: () => null }))
vi.mock('../../src/components/PrintOrderPanel.jsx', () => ({ default: () => null }))

afterEach(() => vi.restoreAllMocks())

it.each([false, true])('identifica modelos repetidos por orden y cliente (recepción: %s)', reception => {
  state.role = 'admin'; state.tab = reception ? 'presupuestar' : 'all'; state.search = ''
  state.orders = [
    { id: 'one', orderNumber: 'OS0001', customerName: 'Ana García' },
    { id: 'two', orderNumber: 'OS0002', customerName: 'Luis Muñoz' },
  ].map(order => ({ ...order, brand: 'Motorola', model: 'Moto G22', status: reception ? 'presupuesto' : 'en_reparacion', price: 0, fix: 'Módulo' }))
  const html = renderToStaticMarkup(<OrderQueue reception={reception} />)
  for (const order of state.orders) {
    const row = html.split(`data-order-id="${order.id}"`)[1].split('</button>')[0]
    expect(row).toContain(order.orderNumber)
    expect(row).toContain(order.customerName)
    expect(row.indexOf('>Módulo</span>')).toBeLessThan(row.indexOf(order.customerName))
  }
})

it.each(['available', 'all', 'mine'])('omite la línea del técnico fuera de En trabajo (%s)', tab => {
  state.role = tab === 'mine' ? 'tecnico' : 'recepcion'
  state.tab = tab; state.search = ''
  state.orders = [{ id: 'plain', status: 'recibido', brand: 'Samsung', model: 'A15', assignedTo: tab === 'available' ? null : 'tech', assignedToName: 'Miguel' }]
  const html = renderToStaticMarkup(<OrderQueue />)
  expect(html).toContain('data-order-id="plain"')
  expect(html.includes('ws-row-technician')).toBe(false)
})

it('deja los regresos pendientes en recepción y fuera de todas las vistas del taller', () => {
  state.orders = [{ id: 'returned', orderNumber: 'OS0014', status: 'devuelto_externo', brand: 'Samsung', model: 'A10', assignedTo: null }]
  state.search = ''
  for (const role of ['admin', 'recepcion', 'tecnico']) {
    state.role = role
    for (const tab of ['available', 'all', 'mine', 'working']) {
      state.tab = tab
      expect(renderToStaticMarkup(<OrderQueue />)).not.toContain('data-order-id="returned"')
    }
  }
  state.role = 'recepcion'; state.tab = 'externos'
  expect(renderToStaticMarkup(<OrderQueue reception />)).toContain('data-order-id="returned"')
  state.role = 'tecnico'; state.tab = 'mine'
})

it('mantiene los presupuestos destinados a externos fuera del taller incluso aprobados', () => {
  state.orders = [{ id: 'external-budget', status: 'presupuesto', price: 65000, confirmed: true, notified: true, budgetDestination: 'externo', brand: 'Oppo', model: 'A5m', assignedTo: null }]
  state.search = ''
  for (const role of ['admin', 'recepcion', 'tecnico']) {
    state.role = role; state.tab = 'available'
    expect(renderToStaticMarkup(<OrderQueue />)).not.toContain('data-order-id="external-budget"')
  }
  state.role = 'recepcion'; state.tab = 'externos'
  expect(renderToStaticMarkup(<OrderQueue reception />)).toContain('data-order-id="external-budget"')
})

it.each(['recepcion', 'admin'])('%s ve equipos en trabajo y el técnico responsable', (role) => {
  state.role = role; state.tab = 'working'
  state.orders = ['recibido', 'en_revision', 'en_reparacion', 'falta_repuestos', 'presupuesto', 'terminado', 'entregado', 'en_tercero'].map(status => ({ id: status, brand: 'Samsung', model: status, status, assignedTo: 'other-tech', assignedToName: 'Laura Medina' }))
  const html = renderToStaticMarkup(<OrderQueue />)
  expect(html).toContain('id="queue-working"')
  expect(html).toContain('En trabajo')
  for (const status of ['en_revision', 'en_reparacion', 'falta_repuestos']) expect(html).toContain(`data-order-id="${status}"`)
  for (const status of ['recibido', 'presupuesto', 'terminado', 'entregado', 'en_tercero']) expect(html).not.toContain(`data-order-id="${status}"`)
  expect(html.match(/Técnico: Laura Medina/g)).toHaveLength(3)
  state.search = 'Laura'
  expect(renderToStaticMarkup(<OrderQueue />)).toContain('data-order-id="en_reparacion"')
  state.search = ''; state.role = 'tecnico'
  expect(renderToStaticMarkup(<OrderQueue />)).not.toContain('id="queue-working"')
})

it('ofrece imprimir una plantilla desde recepción y conserva las acciones del taller', () => {
  state.role = 'recepcion'
  expect(renderToStaticMarkup(<OrderQueue reception />)).toContain('Imprimir plantilla')
  expect(renderToStaticMarkup(<OrderQueue />)).not.toContain('Imprimir plantilla')
  state.role = 'tecnico'
})

it.each(['mine', 'available', 'all'])('muestra el trabajo o Revisión en la cola %s del taller', (tab) => {
  state.role = 'tecnico'
  state.tab = tab
  state.orders = [
    { id: 'repair', diagnosisType: 'visible', fix: 'Módulo, Batería' },
    { id: 'review', diagnosisType: 'revision' },
    { id: 'blank', diagnosisType: 'revision', fix: '   ' },
    { id: 'diagnosed', diagnosisType: 'revision', fix: 'Limpieza' },
  ].map((order) => ({
    ...order, brand: 'Samsung', model: 'A15', status: 'recibido',
    assignedTo: tab === 'mine' ? 'tech' : null, issue: 'Notas generales del cliente',
  }))

  const html = renderToStaticMarkup(<OrderQueue />)
  expect(html).toContain('>Módulo, Batería</span>')
  expect(html.match(/>Revisión<\/span>/g)).toHaveLength(2)
  expect(html).toContain('>Limpieza</span>')
  expect(html).not.toContain('Notas generales del cliente')
})

it.each(['mine', 'available', 'all'])('el técnico solo ve presupuestos aprobados en %s, también en los contadores', (tab) => {
  state.role = 'tecnico'
  state.tab = tab
  state.orders = [
    { id: 'without-price', status: 'presupuesto', price: 0 },
    { id: 'without-notice', status: 'presupuesto', price: 45000 },
    { id: 'awaiting-response', status: 'presupuesto', price: 45000, notified: true },
    { id: 'no-contact', status: 'presupuesto', price: 45000, noContact: true },
    { id: 'approved', status: 'presupuesto', price: 45000, notified: true, confirmed: true },
    { id: 'review', status: 'en_revision' },
  ].map((order) => ({ ...order, assignedTo: tab === 'mine' ? 'tech' : null, brand: 'Samsung', model: 'A15' }))
  let html = renderToStaticMarkup(<OrderQueue />)
  for (const id of ['without-price', 'without-notice', 'awaiting-response', 'no-contact']) expect(html).not.toContain(`data-order-id="${id}"`)
  expect(html).toContain('data-order-id="approved"')
  expect(html).toContain('data-order-id="review"')
  expect(html.match(/class="sc-tab-count">(\d+)</g)).toEqual(tab === 'mine'
    ? ['class="sc-tab-count">2<', 'class="sc-tab-count">0<', 'class="sc-tab-count">2<']
    : ['class="sc-tab-count">0<', 'class="sc-tab-count">2<', 'class="sc-tab-count">2<'])
  state.orders = state.orders.map((order) => order.id === 'approved' ? { ...order, confirmed: false } : order)
  html = renderToStaticMarkup(<OrderQueue />)
  expect(html).not.toContain('data-order-id="approved"')
})

it.each(['recepcion', 'admin'])('%s conserva el seguimiento de los presupuestos pendientes', (role) => {
  state.role = role
  state.tab = 'all'
  state.orders = [{ id: 'pending', status: 'presupuesto', price: 45000, notified: true, confirmed: false }]
  expect(renderToStaticMarkup(<OrderQueue />)).toContain('data-order-id="pending"')
  state.role = 'tecnico'
})

describe('Tiempo de la cola del taller', () => {
  it('muestra el tiempo desde la aprobación aunque conserve estado y fecha de aceptación', () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-30T15:00:00Z'))
    state.tab = 'mine'
    state.orders = [{
      id: 'order', brand: 'Samsung', model: 'A15', status: 'presupuesto',
      assignedTo: 'tech', createdAt: '2026-10-29T10:00:00Z', acceptedAt: '2026-10-30T13:00:00Z',
      confirmed: true, history: [
        { at: '2026-10-30T13:00:00Z', status: 'presupuesto' },
        { at: '2026-10-30T14:57:00Z', status: 'presupuesto', note: 'Confirmado por el cliente' },
      ],
    }]
    const html = renderToStaticMarkup(<OrderQueue />)
    expect(html).toContain('Mis equipos')
    expect(html).toContain('title="Última actualización">· hace 3m')
    expect(html).not.toContain('hace 2h')
  })

  it('usa el ingreso cuando no hay historial, también en Sin asignar', () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-30T15:00:00Z'))
    state.tab = 'available'
    state.orders = [{ id: 'order', brand: 'Samsung', model: 'A15', status: 'recibido', createdAt: '2026-10-30T14:50:00Z' }]
    expect(renderToStaticMarkup(<OrderQueue />)).toContain('title="Última actualización">· hace 10m')
  })
})

it.each(['recepcion', 'admin'])('%s consulta el taller sin la pestaña Mis equipos', (role) => {
  state.role = role; state.tab = 'mine'
  const html = renderToStaticMarkup(<OrderQueue />)
  expect(html).not.toContain('Mis equipos')
  expect(html).not.toContain('id="queue-mine"')
  expect(html).toContain('Sin asignar')
  expect(html).toContain('Todos')
  expect(html).toContain('aria-labelledby="queue-all"')
  state.role = 'tecnico'
})
