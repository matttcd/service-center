import { repairKey, repairName, uniqueRepairs } from './intake.js'

export const PART_TYPES = ['Módulo', 'Batería', 'Pin de carga', 'Pantalla', 'Micrófono', 'Parlante', 'Botón de encendido', 'Flex', 'Cámara', 'Tapa trasera', 'Auricular', 'Conector de carga']

export function suggestedParts(fix, options = PART_TYPES) {
  const repairs = uniqueRepairs(String(fix || '').split(','))
  const keys = repairs.map(value => repairKey(value).replace(/^(?:cambiar|cambio de|reemplazar|reemplazo de)\s+/, ''))
  return options.filter(name => keys.includes(repairKey(name)))
}

export function partProgress(part) {
  const total = part.quantity ?? 0
  const handed = part.handedQty ?? 0
  return { total, handed, pending: total - handed }
}

export function partStatus(part) {
  const p = partProgress(part)
  return p.handed === p.total ? 'entregado' : 'necesario'
}

export function validPartQuantities(part) {
  const p = partProgress(part)
  return Number.isInteger(p.total) && p.total > 0 && p.total <= 2147483647 &&
    [p.handed, p.pending].every(n => Number.isInteger(n) && n >= 0) &&
    ['orderedQty', 'receivedQty', 'localQty'].every(key => part[key] === undefined || Number.isInteger(part[key]) && part[key] >= 0 && part[key] <= 2147483647)
}

export function hasPendingParts(order) {
  return (order?.sparePartsLog || order?.spareParts || []).some(part => !part.archived && partProgress(part).pending > 0)
}
export function canManageParts(order) {
  return !!order && !order.deletedAt && !order.isLegacy && ['recibido', 'en_revision', 'en_reparacion', 'falta_repuestos', 'presupuesto'].includes(order.status)
}

export function partHasHistory(part) {
  return (part.movements || []).length > 0 || ['orderedQty', 'receivedQty', 'localQty'].some(key => part[key] > 0)
}

export function partName(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(value)) return null
  return repairName(value)
}

export function groupParts(orders) {
  const groups = new Map()
  for (const order of orders) {
    if (!canManageParts(order)) continue
    for (const part of order.sparePartsLog || order.spareParts || []) {
      if (part.archived || partProgress(part).handed === part.quantity) continue
      const key = JSON.stringify([order.deviceType, order.brand, order.model, part.name].map(repairKey))
      if (!groups.has(key)) groups.set(key, { key, deviceType: order.deviceType, brand: order.brand, model: order.model, name: part.name, total: 0, pending: 0, handed: 0, entries: [] })
      const group = groups.get(key), progress = partProgress(part)
      for (const key of ['total', 'pending', 'handed']) group[key] += progress[key]
      group.entries.push({ order, part, progress })
    }
  }
  return [...groups.values()].sort((a, b) => `${a.brand} ${a.model} ${a.name}`.localeCompare(`${b.brand} ${b.model} ${b.name}`, 'es'))
}
