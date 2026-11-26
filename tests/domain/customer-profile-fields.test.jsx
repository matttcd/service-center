import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import CustomerForm from '../../src/components/CustomerForm.jsx'
import UserForm from '../../src/components/UserForm.jsx'
import AccountSettings from '../../src/pages/AccountSettings.jsx'
import OrderSheet from '../../src/components/OrderSheet.jsx'
import PatternPad from '../../src/components/PatternPad.jsx'
import { customerData, publicCustomer } from '../../server/customer-data.js'

vi.mock('../../src/context/notifications.js', () => ({ useNotify: () => () => {} }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { name: 'Ana', role: 'admin', email: 'antiguo@example.test' } }) }))
vi.mock('../../src/utils/storage.js', () => ({ loadTheme: () => 'light', saveTheme: () => {} }))

it('los formularios, la cuenta y la ficha usan teléfonos y perfiles sin correo', () => {
  for (const component of [<CustomerForm key="customer" open />, <UserForm key="user" open />, <AccountSettings key="account" />, <MemoryRouter key="sheet"><OrderSheet order={{ orderNumber: 'OS1234', conditions: 'Apagado' }} customer={{ fullName: 'Ana', email: 'antiguo@example.test' }} /></MemoryRouter>]) {
    const html = renderToStaticMarkup(component)
    expect(html).not.toMatch(/type="email"|Correo|Email|antiguo@example.test/)
  }
  expect(customerData({ fullName: 'Ana', dni: '30123456', email: 'antiguo@example.test' })).not.toHaveProperty('email')
  expect(publicCustomer({ id: 'customer', fullName: 'Ana', email: 'antiguo@example.test' })).toEqual({ id: 'customer', fullName: 'Ana' })
})

it('el patrón no muestra la explicación del modo por puntos', () => {
  const html = renderToStaticMarkup(<PatternPad />)
  expect(html).not.toContain('Hacé clic en los puntos en orden')
})
