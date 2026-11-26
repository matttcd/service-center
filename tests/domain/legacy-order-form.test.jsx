import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import OrderForm from '../../src/components/OrderForm.jsx'
import OrderActionsMenu from '../../src/components/OrderActionsMenu.jsx'

const state = vi.hoisted(() => ({ role: 'recepcion', values: undefined }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ customers: [], catalog: { brands: [], models: [] }, catalogLists: {} }) }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { role: state.role } }) }))
vi.mock('../../src/context/workspace.js', () => ({ useOrderDraft: () => [{ values: state.values }, () => {}] }))
vi.mock('../../src/context/notifications.js', () => ({ useNotify: () => () => {} }))
// The server renderer has no document for the modal's portal.
vi.mock('../../src/components/Modal.jsx', () => ({ default: ({ open, title, children }) => open ? <section aria-label={title}>{children}</section> : null }))

const render = (props = {}) => renderToStaticMarkup(<OrderForm open onClose={() => {}} {...props} />)
afterEach(() => { state.role = 'recepcion'; state.values = undefined })

it('muestra presupuesto y seña con el mismo formato monetario', () => {
  state.values = { price: '123456.78', advance: '23456.50' }
  const html = render()
  expect(html).toContain('value="123.456,78"')
  expect(html).toContain('value="23.456,50"')
})

it('offers an accessible form menu only to reception and admin creating an order', () => {
  for (const role of ['recepcion', 'admin']) {
    state.role = role
    expect(render()).toContain('aria-label="Más opciones del formulario"')
  }
  state.role = 'tecnico'
  expect(render()).not.toContain('Más opciones del formulario')
  state.role = 'admin'
  expect(render({ order: { id: 'existing', orderNumber: 'OS1', status: 'recibido' } })).not.toContain('Más opciones del formulario')
})

it('restores legacy mode in the existing draft with optional intake details and required balance', () => {
  state.values = { isLegacy: true, previousReceivedOn: '2025-01-02', previousOrderNumber: 'Papel 7' }
  const html = render()
  expect(html).toContain('aria-label="Cargar equipo anterior"')
  expect(html).toContain('Trabajo anterior (opcional)')
  expect(html).toContain('Saldo pendiente ($) *')
  expect(html).toContain('value="2025-01-02"')
  expect(html).toContain('value="Papel 7"')
  for (const label of ['DNI (opcional)', 'Domicilio (opcional)', 'Con accesorios (opcional)', 'PIN / contraseña del equipo (opcional)']) expect(html).toContain(label)
  for (const label of ['Tipo de ingreso *', 'Servicio simple', 'Enviar a técnico externo', 'Seña ($) *']) expect(html).not.toContain(label)
  expect(html).toMatch(/required=""[^>]*placeholder="Saldo pendiente"/)
})

it('keeps ordinary intake requirements and hides legacy metadata', () => {
  const html = render()
  for (const label of ['DNI *', 'Domicilio *', 'Tipo de ingreso *', 'Presupuesto ($) *', 'Seña ($) *']) expect(html).toContain(label)
  expect(html).not.toContain('Fecha de ingreso anterior')
})

it('keeps legacy editing in its original mode even if a draft flag disagrees', () => {
  state.values = { isLegacy: false }
  const html = render({ order: { id: 'old', orderNumber: 'OS3', status: 'recibido', isLegacy: true, previousOrderNumber: 'Talonario 9' } })
  expect(html).toContain('Trabajo anterior (opcional)')
  expect(html).toContain('value="Talonario 9"')
  expect(html).not.toContain('Más opciones del formulario')
})

it('lets reception correct previous work on a finished legacy order while preserving other restrictions', () => {
  const order = { id: 'old', orderNumber: 'OS3', status: 'terminado', isLegacy: true }
  expect(render({ order })).not.toContain('<fieldset disabled=""')
  expect(render({ order: { ...order, isLegacy: false } })).toContain('<fieldset disabled=""')
  state.role = 'tecnico'
  expect(render({ order })).toContain('<fieldset disabled=""')
})

it('never submits its enclosing form from an actions menu trigger', () => {
  const html = renderToStaticMarkup(<OrderActionsMenu />)
  expect(html).toContain('type="button"')
  expect(html).toContain('Acciones')
})
