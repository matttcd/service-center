// Datos compartidos por la ficha, las colas y los documentos reales.
export const BUDGET_DESTINATIONS = ['taller', 'externo', 'retiro']
export function isExternalDispatchPending(order) {
  return order?.status === 'en_tercero' && !order.externalTech?.trim()
}
export function isExternalAway(order) {
  return !!(order?.externalTech?.trim() && order.externalSentAt && !order.externalReturnAt)
}
export function hasPendingExternalReturn(order) {
  return !isExternalDispatchPending(order) && (['en_tercero', 'devuelto_externo'].includes(order?.status) || order?.status === 'presupuesto' && isExternalAway(order))
}
export function budgetVersion(order) {
  return { status: order.status, price: order.price, fix: order.fix, budgetDestination: order.budgetDestination || 'taller', notified: order.notified, confirmed: order.confirmed }
}
export function externalReturnVersion(order) {
  const iso = value => value ? new Date(value).toISOString() : null
  return { ...budgetVersion(order), externalTech: order.externalTech || '', externalSentAt: iso(order.externalSentAt), externalReturnAt: iso(order.externalReturnAt) }
}

export function isWorkshopOrder(order) {
  return !order.isSimpleService && !(order.isExternal && order.status === 'recibido') &&
    ['recibido', 'en_revision', 'en_reparacion', 'presupuesto', 'falta_repuestos'].includes(order.status) &&
    (order.status !== 'presupuesto' || !order.budgetDestination || order.budgetDestination === 'taller')
}

export function orderAmounts(order) {
  const total = order.rejectedCharge ?? order.price ?? 0
  const balance = Math.round((total - (order.advance || 0)) * 100) / 100
  return { total, balance, due: Math.max(0, balance), credit: Math.max(0, -balance) }
}

export function receptionQueue(order) {
  if (['en_tercero', 'devuelto_externo'].includes(order.status) || (order.isExternal && order.status === 'recibido')) return 'externos'
  if (order.isSimpleService && order.status === 'recibido') return 'simples'
  if (order.status === 'presupuesto') {
    if (!order.price) return 'presupuestar'
    if (!order.notified && !order.noContact) return 'avisar'
    if (!order.confirmed) return 'respuesta'
    if (order.budgetDestination === 'externo') return 'externos'
    if (order.confirmed && order.isSimpleService) return 'simples'
  }
  if (order.status === 'falta_repuestos') return 'repuestos'
  if (order.status === 'terminado' && !order.notified && !order.noContact) return 'avisar'
  if (order.status === 'presupuesto_rechazado' || (order.status === 'terminado' && (order.notified || order.noContact))) return 'retiros'
  return null
}

export function acceptanceDate(order) {
  if (order.acceptedAt) return order.acceptedAt
  if (!order.assignedTo) return null
  const history = order.history || []
  // Los registros viejos no guardan el ID del destinatario de una reasignación.
  // Solo inferimos una toma propia y explícita, sin una asignación posterior.
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i]
    if (entry.note === 'Reingreso por garantía') return null
    if (entry.note?.startsWith('Asignado a ')) {
      return entry.by === order.assignedTo && ['en_revision', 'en_reparacion'].includes(entry.status) && history[i - 1]?.status === 'recibido' ? entry.at : null
    }
  }
  return null
}
