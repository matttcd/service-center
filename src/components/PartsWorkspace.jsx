import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Gamepad2, Laptop, Monitor, Package, Printer, Search, Smartphone, Tablet, UserRound } from 'lucide-react'
import { groupParts, partProgress } from '../../shared/parts.js'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useNotify } from '../context/notifications.js'
import { randomId } from '../utils/randomId.js'

const deviceIcons = { Celular: Smartphone, Tablet, 'Notebook / PC': Laptop, 'Smart TV': Monitor, Consola: Gamepad2, Impresora: Printer }

function PartsDelivery({ order, parts }) {
  const { handoffParts } = useData()
  const { currentUser } = useAuth()
  const notify = useNotify('success')
  const saving = useRef(false), attempt = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const DeviceIcon = Object.hasOwn(deviceIcons, order.deviceType) ? deviceIcons[order.deviceType] : Package
  const reception = ['admin', 'recepcion'].includes(currentUser.role)
  const deliver = async () => {
    if (saving.current) return
    saving.current = true; setBusy(true); setError('')
    const snapshot = { recipientId: order.assignedTo, parts: parts.map(part => ({ partId: part.id, name: part.name, quantity: part.quantity, handedQty: partProgress(part).handed })) }
    const version = JSON.stringify(snapshot)
    if (attempt.current?.version !== version) attempt.current = { version, body: { ...snapshot, parts: snapshot.parts.map(part => ({ ...part, id: randomId() })) } }
    try {
      const result = await handoffParts(order.id, attempt.current.body)
      if (result.error) setError(result.error)
      else {
        attempt.current = null
        if (result.order?.sparePartsLog?.some(part => !part.archived && partProgress(part).pending > 0)) setError('La entrega anterior fue corregida o cambió el pedido. Revisá los pendientes y volvé a confirmar.')
        else notify(`Entrega registrada · ${order.orderNumber}${order.assignedToName ? ` · ${order.assignedToName}` : ''}.`)
      }
    } catch (error) { setError(error.message || 'No se pudo confirmar la entrega. Volvé a intentarlo.') }
    finally { saving.current = false; setBusy(false) }
  }
  return <article className="sc-parts-equipment" data-parts-order={order.id} aria-label={`${order.orderNumber} · ${order.brand} ${order.model}`} aria-busy={busy}>
    <header className="sc-parts-equipment-heading"><span className="sc-parts-device-icon"><DeviceIcon size={22} aria-hidden="true" /></span><div><h2><Link to={`/ordenes/${order.id}`}>{order.brand} {order.model}</Link></h2><p className="sc-secondary">{order.orderNumber}{order.customerName ? ` · ${order.customerName}` : ''}</p></div></header>
    {parts.length ? <ul className="sc-parts-needed" aria-label="Repuestos necesarios">{parts.map(part => {
      const pending = partProgress(part).pending
      return <li key={part.id}><span className="sc-parts-item-icon"><Package size={20} aria-hidden="true" /></span><span className="sc-parts-item-name">{part.name}</span><strong aria-label={`${pending} ${pending === 1 ? 'unidad pendiente' : 'unidades pendientes'}`}>×{pending}</strong></li>
    })}</ul> : <p className="sc-secondary">Sin repuestos definidos. Revisá la solicitud en la orden.</p>}
    <footer className="sc-parts-equipment-footer"><p className="sc-parts-recipient"><UserRound size={15} aria-hidden="true" />{order.assignedToName || 'Sin técnico asignado'}</p>
      {reception && parts.length > 0 && <button type="button" className="ws-button primary sc-parts-confirm" disabled={busy || !order.assignedTo} onClick={deliver} aria-describedby={error ? `parts-error-${order.id}` : undefined}><Check size={17} aria-hidden="true" />{busy ? 'Guardando…' : 'Confirmar entrega'}</button>}
    </footer>
    {parts.length > 0 && !order.assignedTo && <p className="sc-parts-message sc-secondary">Asigná un técnico en la orden para confirmar la entrega.</p>}
    {error && <p className="sc-parts-message text-red-700 dark:text-red-300" role="alert" id={`parts-error-${order.id}`}>{error}</p>}
  </article>
}

export default function PartsWorkspace() {
  const { orders } = useData()
  const [query, setQuery] = useState('')
  const equipment = new Map()
  for (const group of groupParts(orders)) for (const { order, part } of group.entries) {
    if (!equipment.has(order.id)) equipment.set(order.id, { order, parts: [] })
    equipment.get(order.id).parts.push(part)
  }
  for (const order of orders) if (!order.deletedAt && !order.isLegacy && order.status === 'falta_repuestos' && !(order.sparePartsLog || []).some(part => !part.archived)) equipment.set(order.id, { order, parts: [] })
  const rows = [...equipment.values()].filter(({ order, parts }) => `${order.orderNumber} ${order.brand} ${order.model} ${order.customerName || ''} ${order.assignedToName || ''} ${parts.map(part => part.name).join(' ')}`.toLocaleLowerCase('es').includes(query.trim().toLocaleLowerCase('es')))
  return <section className="sc-parts-workspace" aria-label="Repuestos pendientes de entrega">
    <label className="ws-search"><Search size={17} aria-hidden="true" /><span className="sr-only">Buscar repuesto, equipo u orden</span><input placeholder="Buscar repuesto, equipo u orden" value={query} onChange={e => setQuery(e.target.value)} /></label>
    <div className="sc-parts-equipment-list">{rows.map(({ order, parts }) => <PartsDelivery key={order.id} order={order} parts={parts} />)}</div>
    {!rows.length && <p className="ws-empty">{query ? 'No hay repuestos que coincidan con la búsqueda.' : 'No hay repuestos pendientes.'}</p>}
  </section>
}
