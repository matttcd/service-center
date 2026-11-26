import { normalizeDni } from '../shared/identifiers.js'
import { titleCase } from '../shared/text.js'

export const CUSTOMER_FIELDS = ['fullName', 'dni', 'phone', 'phone2', 'phone3', 'address']

export function customerData(input) {
  if (typeof input.fullName !== 'string' || !input.fullName.trim()) throw Object.assign(new Error('El nombre completo es obligatorio.'), { status: 400 })
  const dni = normalizeDni(input.dni)
  if (dni && !/^\d{6,8}$/.test(dni)) throw Object.assign(new Error('El DNI debe tener entre 6 y 8 dígitos.'), { status: 400 })
  return {
    fullName: titleCase(input.fullName), dni,
    phone: String(input.phone || ''), phone2: String(input.phone2 || ''), phone3: String(input.phone3 || ''),
    address: titleCase(input.address),
  }
}

export function publicCustomer(customer) {
  if (!customer) return customer
  const data = { ...customer }
  delete data.email
  return data
}
