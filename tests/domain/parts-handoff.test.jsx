import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import PartsList from '../../src/components/PartsList.jsx'

const state = vi.hoisted(() => ({ role: 'recepcion' }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 'counter', role: state.role } }) }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ catalogLists: { parts: [] } }) }))
const render = (fields = {}, partFields = {}) => renderToStaticMarkup(<MemoryRouter><PartsList order={{ id: 'order', orderNumber: 'OS0001', assignedTo: 'tech', assignedToName: 'Técnico', ...fields }} parts={[{ id: 'part', name: 'Módulo', quantity: 2, handedQty: 0, orderedQty: 0, receivedQty: 0, localQty: 0, ...partFields }]} /></MemoryRouter>)

it('recepción registra entrega directa y ve únicamente pendientes y entregados', () => {
  state.role = 'recepcion'
  const html = render()
  expect(html).toContain('Entregar al técnico')
  expect(html).toContain('Pendientes de entrega: 2')
  for (const text of ['Registrar pedido', 'Registrar llegada', 'Ya está en el local', 'En camino', 'En local', 'Por pedir']) expect(html).not.toContain(text)
})
it('requiere un técnico asignado para registrar la entrega y oculta esa acción al técnico', () => {
  state.role = 'recepcion'
  expect(render({ assignedTo: null })).toMatch(/disabled=""[^>]*>Entregar al técnico/)
  state.role = 'tecnico'
  expect(render()).not.toContain('Entregar al técnico')
  state.role = 'recepcion'
})
it('mantiene visible el historial de solicitudes retiradas, sin mostrar entregas pendientes ni acciones', () => {
  const html = render({}, { archived: true, movements: [{ id: 'old', kind: 'llegada', quantity: 2, byName: 'Recepción anterior', imported: true }] })
  expect(html).toContain('Recibido del proveedor')
  expect(html).toContain('Recepción anterior')
  expect(html).toContain('Solicitud anterior')
  expect(html).not.toContain('Pendientes de entrega')
  expect(html).not.toContain('Entregar al técnico')
  expect(html).not.toContain('Corregir entrega')
})
