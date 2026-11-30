import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import PartsWorkspace from '../../src/components/PartsWorkspace.jsx'

const state = vi.hoisted(() => ({ role: 'recepcion', orders: [] }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { role: state.role } }) }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ orders: state.orders }) }))
vi.mock('../../src/context/notifications.js', () => ({ useNotify: () => () => {} }))
const render = () => renderToStaticMarkup(<MemoryRouter><PartsWorkspace /></MemoryRouter>)
const order = { id: 'order', orderNumber: 'OS0001', status: 'falta_repuestos', deviceType: 'Celular', brand: 'Samsung', model: 'A10', assignedTo: 'tech', assignedToName: 'Isa', sparePartsLog: [{ id: 'module', name: 'Módulo', quantity: 2, handedQty: 1 }, { id: 'battery', name: 'Batería', quantity: 1, handedQty: 0 }] }

it('muestra el equipo con todos sus pendientes e iconos y un único botón de entrega', () => {
  state.role = 'recepcion'; state.orders = [order]
  const html = render()
  for (const text of ['Samsung A10', 'OS0001', 'Isa', 'Módulo', 'Batería', 'Confirmar entrega']) expect(html).toContain(text)
  expect(html.match(/lucide-package/g)).toHaveLength(2)
  expect(html.match(/Confirmar entrega/g)).toHaveLength(1)
  for (const text of ['<details', '<summary', 'input type="number"', 'Editar solicitud', 'Quitar solicitud']) expect(html).not.toContain(text)
})
it('no muestra repuestos entregados y exige técnico para confirmar', () => {
  state.orders = [{ ...order, assignedTo: null, sparePartsLog: [{ id: 'done', name: 'Pantalla', quantity: 1, handedQty: 1 }, order.sparePartsLog[1]] }]
  const html = render()
  expect(html).not.toContain('Pantalla')
  expect(html).toContain('Asigná un técnico')
  expect(html).toMatch(/disabled=""[^>]*>.*?Confirmar entrega/)
})
it('el técnico no dispone del botón de confirmar entrega', () => {
  state.role = 'tecnico'; state.orders = [order]
  expect(render()).not.toContain('Confirmar entrega')
  state.role = 'recepcion'
})
it('el equipo que regresó de externo espera una decisión de recepción antes de gestionar repuestos', () => {
  state.orders = [{ ...order, status: 'devuelto_externo' }]
  const html = render()
  expect(html).not.toContain('Confirmar entrega')
  expect(html).not.toContain('Asigná un técnico')
})
it('un tipo de equipo personalizado usa un icono genérico sin romper la pestaña', () => {
  state.orders = [{ ...order, deviceType: '__proto__' }]
  expect(render()).toContain('Confirmar entrega')
})
