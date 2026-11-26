import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import OrderDetail from '../../src/pages/OrderDetail.jsx'

const order = { id: 'order', status: 'en_revision', diagnosisType: 'revision', assignedTo: 'tech', fix: '', notesLog: [] }
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 'tech', role: 'tecnico' } }) }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ orders: [order], customers: [], technicians: [], config: {}, catalogLists: { fixes: [], externalTechnicians: [] } }) }))
vi.mock('../../src/context/workspace.js', () => ({ useOrderDraft: () => [{ work: { value: 'Módulo, Batería', base: '', note: 'Conector con humedad' } }, () => {}] }))
vi.mock('../../src/context/notifications.js', () => ({ useNotify: () => () => {} }))
vi.mock('../../src/components/PrintOrderPanel.jsx', () => ({ default: () => null }))
// Renderiza el contenido del editor para revisar el formulario sin el portal del modal.
vi.mock('../../src/components/Modal.jsx', () => ({ default: ({ title, children }) => title === 'Diagnóstico y trabajo' ? children : null }))

it('separa las reparaciones seleccionadas de las notas opcionales del diagnóstico', () => {
  const html = renderToStaticMarkup(<MemoryRouter><OrderDetail orderId="order" /></MemoryRouter>)
  const form = html.slice(html.indexOf('<form class="ws-form ws-work-editor"'), html.indexOf('</form>'))
  expect(form).toContain('aria-label="Arreglo a realizar"')
  expect(form).toContain('aria-pressed="true"')
  expect(form).toContain('Notas del diagnóstico (opcional)')
  expect(form).toContain('Conector con humedad')
  expect(form.match(/<textarea/g)).toHaveLength(1)
  expect(form).not.toContain('Trabajo a realizar<textarea')
})
