import { normalizeDni } from './identifiers.js'
import { titleCase } from './text.js'
import { businessDate } from './dates.js'

const filled = (value) => typeof value === 'string' && value.trim()

export function intakeError(order, customer) {
  return Object.values(intakeIssues(order, customer))[0] || null
}

export function intakeIssues(order, customer) {
  const issues = {}
  const legacy = order.isLegacy === true
  if (!filled(customer?.fullName)) issues.fullName = 'Ingresá el nombre del cliente.'
  if ((!legacy || String(customer?.dni || '').trim()) && !/^\d{6,8}$/.test(normalizeDni(customer?.dni))) issues.dni = 'Ingresá un DNI de entre 6 y 8 dígitos.'
  if (!legacy && !filled(customer?.address)) issues.address = 'Ingresá el domicilio del cliente.'
  if (order.noContact !== true && ![customer?.phone, customer?.phone2, customer?.phone3].some(filled)) issues.phone = 'Ingresá un teléfono o marcá Sin medio de comunicación.'
  if (!filled(order.deviceType)) issues.deviceType = 'Elegí el tipo de dispositivo.'
  if (!filled(order.brand)) issues.brand = 'Elegí la marca del dispositivo.'
  if (!filled(order.model)) issues.model = 'Elegí el modelo del dispositivo.'
  if (legacy) {
    if (!['number', 'string'].includes(typeof order.price) || String(order.price).trim() === '' || !Number.isFinite(Number(order.price)) || Number(order.price) < 0) issues.price = 'Ingresá un saldo pendiente válido, incluso si es cero.'
    return { ...issues, ...legacyMetadataIssues(order) }
  }
  if (!filled(order.conditions)) issues.conditions = 'Indicá el estado del equipo o Sin observaciones.'
  if (!filled(order.accessories)) issues.accessories = 'Indicá los accesorios o Sin accesorios.'
  if (!order.noPin && !filled(order.pin) && !(order.pattern?.length >= 3)) issues.pin = 'Ingresá la contraseña, el patrón o indicá que el cliente no dejó contraseña.'
  if (!filled(order.issue)) issues.issue = 'Completá las notas generales.'
  if (order.diagnosisType !== 'revision') {
    if (!filled(order.fix)) issues.fix = 'Indicá el trabajo a realizar.'
    if (!(Number(order.price) > 0)) issues.price = 'Ingresá el presupuesto del arreglo.'
  }
  return issues
}

export function legacyMetadataError(order) {
  return Object.values(legacyMetadataIssues(order))[0] || null
}

function legacyMetadataIssues(order) {
  const issues = {}
  const date = order.previousReceivedOn
  if (date != null && date !== '') {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) issues.previousReceivedOn = 'Ingresá una fecha anterior válida.'
    else {
      const parsed = new Date(`${date}T12:00:00Z`)
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date > businessDate(new Date())) issues.previousReceivedOn = 'Ingresá una fecha anterior válida, hasta hoy.'
    }
  }
  if (order.previousOrderNumber != null && (typeof order.previousOrderNumber !== 'string' || order.previousOrderNumber.length > 100)) issues.previousOrderNumber = 'El número de orden anterior admite hasta 100 caracteres.'
  return issues
}

export function repairName(name) {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').replace(/^cambio de\s+/i, '').replace(/^./u, (letter) => letter.toLocaleUpperCase('es'))
}

export function repairKey(name) {
  return repairName(name).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')
}

export function uniqueRepairs(names) {
  const seen = new Map()
  for (const name of names) {
    const value = repairName(name)
    const key = repairKey(value)
    if (key && !seen.has(key)) seen.set(key, value)
  }
  return [...seen.values()]
}

export function normalizeRepairs(value) {
  return uniqueRepairs(String(value || '').split(',').map(titleCase)).join(', ')
}

export function customerMatchesQuery(customer, query) {
  const q = query.trim().toLocaleLowerCase('es')
  if (!q) return false
  const digits = q.replace(/\D/g, '')
  return customer.fullName.toLocaleLowerCase('es').includes(q) ||
    !!digits && [customer.dni, customer.phone, customer.phone2, customer.phone3].some((value) => String(value || '').replace(/\D/g, '').includes(digits))
}

export function deviceModels(models, brand, deviceType) {
  return models.filter((model) => model.brand === brand && model.deviceType === deviceType)
}
