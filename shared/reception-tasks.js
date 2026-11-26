import { hasPendingExternalReturn, isExternalDispatchPending } from './order-workspace.js'
import { partProgress } from './parts.js'

// Only business fields participate: reading a task or editing a customer cannot reopen it.
export function receptionTasks(order) {
  if (!order || order.deletedAt || order.status === 'entregado') return []
  const tasks = []
  const add = (kind, title, revision) => tasks.push({ orderId: order.id, kind, title, revision: JSON.stringify(revision) })
  if (order.status === 'presupuesto') {
    if (!order.price) add('quote_missing', 'Definir presupuesto', [order.fix, order.budgetDestination])
    else if (!order.notified && !order.noContact) add('quote_notice', 'Avisar nuevo presupuesto', [order.price, order.fix, order.budgetDestination])
    if (order.confirmed && order.budgetDestination === 'externo' && !order.externalTech?.trim()) {
      add('external_dispatch', 'Enviar presupuesto aprobado al técnico externo', [order.price, order.fix])
    }
  }
  if (isExternalDispatchPending(order)) add('external_dispatch', 'Enviar equipo al técnico externo', [order.price, order.fix])
  if (order.status === 'terminado' && !order.notified && !order.noContact && !order.isLegacy) {
    add('finished_notice', 'Avisar equipo terminado', [order.price, order.fix])
  }
  if (hasPendingExternalReturn(order)) {
    add('external_return', order.status === 'devuelto_externo' ? 'Resolver equipo devuelto del externo' : 'Registrar regreso del técnico externo', [order.status, order.externalTech, order.externalSentAt, order.externalReturnAt])
  }
  const parts = ['terminado', 'presupuesto_rechazado', 'en_tercero'].includes(order.status) ? [] : (order.spareParts || order.sparePartsLog || []).filter(part => !part.archived).sort((a, b) => String(a.id).localeCompare(String(b.id)))
  const pending = parts.filter(part => partProgress(part).pending > 0)
  if (pending.length) add('parts_handoff', 'Entregar repuestos al técnico', pending.map(part => [part.id, part.name, partProgress(part).pending]))
  if (order.status === 'falta_repuestos' && !parts.length) add('parts_missing', 'Definir repuestos necesarios', [])
  return tasks
}
