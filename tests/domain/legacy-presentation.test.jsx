import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import OrderDetail from '../../src/pages/OrderDetail.jsx'
import OrderQueue from '../../src/components/OrderQueue.jsx'
import Orders from '../../src/pages/Orders.jsx'
import Terminados from '../../src/pages/Terminados.jsx'

const state = vi.hoisted(() => ({ order: null }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 'reception', role: 'recepcion' } }) }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ orders: [state.order], customers: [], technicians: [], config: {}, catalog: {}, catalogLists: { fixes: [], externalTechnicians: [] } }) }))
vi.mock('../../src/context/workspace.js', () => ({ useOrderDraft: () => [{}, () => {}], useWorkspaceState: (key, initial) => [key.startsWith('queue:') ? { ...initial, tab: 'avisar' } : typeof initial === 'function' ? initial() : initial, () => {}] }))
vi.mock('../../src/utils/useOrdersPage.js', () => ({ useOrdersPage: () => ({ data: { orders: [state.order], total: 1 } }) }))
vi.mock('../../src/context/notifications.js', () => ({ useNotify: () => () => {} }))
vi.mock('../../src/components/PrintOrderPanel.jsx', () => ({ default: () => null }))
vi.mock('../../src/components/OrderActionsMenu.jsx', () => ({ default: ({ children }) => <div>{children}</div> }))

const render = (element) => renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>).replace(/\s/g, ' ')

it('ofrece asignar externo, sin registrar un regreso que todavía no ocurrió', () => {
  state.order = { id: 'pending', orderNumber: 'OS1', status: 'en_tercero', externalTech: '', price: 65000, fix: 'Módulo', customerId: 'customer', brand: 'Asus', model: 'Vivobook' }
  const html = render(<OrderDetail orderId="pending" />)
  expect(html).toContain('Pendiente de asignar técnico externo')
  expect(html.match(/<footer[\s\S]*?<\/footer>/)[0]).toContain('Asignar técnico externo')
  expect(html.match(/<footer[\s\S]*?<\/footer>/)[0]).not.toContain('Registrar regreso')
})
beforeEach(() => {
  state.order = { id: 'legacy', customerId: 'customer', orderNumber: 'OS9001', brand: 'Samsung', model: 'A15', status: 'terminado', diagnosisType: 'visible', isLegacy: true, price: 0, advance: 0, receivedByName: 'Ana', createdAt: '2026-11-20T12:00:00Z' }
})

it('muestra el saldo cero y la carga real sin atribuir reparación ni presupuesto anterior', () => {
  const html = render(<OrderDetail orderId="legacy" />)
  for (const value of ['Equipo anterior', 'Saldo pendiente', '$ 0', 'Cargado en sistema', 'Cargó', 'Sin fecha registrada', 'Trabajo anterior no informado', 'Editar saldo pendiente']) expect(html).toContain(value)
  const footer = html.match(/<footer[\s\S]*?<\/footer>/)[0]
  expect(footer).not.toMatch(/Seña|Presupuesto|a definir/)
  expect(html).not.toContain('Por Ana')
  expect(html).toContain('ws-edit-work')
})

it('muestra la fecha civil y referencia anteriores por separado de la carga', () => {
  state.order.previousReceivedOn = '2025-01-01'
  state.order.previousOrderNumber = 'REF-45'
  const html = render(<OrderDetail orderId="legacy" />)
  expect(html).toContain('01/01/2025')
  expect(html).toContain('REF-45')
  expect(html).toContain('Cargado en sistema')
})

it('identifica al autor de una corrección como quien registró el trabajo anterior', () => {
  state.order.fix = 'Batería'
  state.order.history = [{ status: 'terminado', note: 'Arreglo: Batería', byName: 'Ana' }]
  const html = render(<OrderDetail orderId="legacy" />)
  expect(html).toContain('Registrado por Ana')
  expect(html).not.toContain('Por Ana')
  expect(html).not.toContain('<dt>Reparó</dt>')
})

it('identifica equipos anteriores en recepción sin presentar su trabajo como revisión', () => {
  const html = render(<OrderQueue reception />)
  expect(html).toContain('data-order-id="legacy"')
  expect(html).toContain('Equipo anterior')
  expect(html).toContain('Trabajo anterior no informado')
})

it.each([Orders, Terminados])('identifica equipos anteriores y su saldo cero en los listados', (Component) => {
  const html = render(<Component />)
  expect(html).toContain('Equipo anterior')
  expect(html).toContain('Saldo pendiente')
  expect(html).toContain('$ 0')
})
