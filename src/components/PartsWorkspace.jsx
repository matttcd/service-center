import { useState } from 'react'
import { Search } from 'lucide-react'
import { groupParts } from '../../shared/parts.js'
import { useData } from '../context/DataContext.jsx'
import PartsList from './PartsList.jsx'
import { Link } from 'react-router-dom'

export default function PartsWorkspace() {
  const { orders } = useData()
  const [query, setQuery] = useState('')
  const missing = orders.filter(order => order.status === 'falta_repuestos' && !(order.sparePartsLog || []).some(part => !part.archived) && `${order.orderNumber} ${order.customerName} ${order.brand} ${order.model}`.toLocaleLowerCase('es').includes(query.toLocaleLowerCase('es')))
  const groups = groupParts(orders).filter(group => `${group.brand} ${group.model} ${group.name} ${group.entries.map(({ order }) => `${order.orderNumber} ${order.customerName} ${order.assignedToName}`).join(' ')}`.toLocaleLowerCase('es').includes(query.toLocaleLowerCase('es')))
  return <section className="sc-parts-workspace" aria-label="Pedidos de repuestos">
    <label className="ws-search"><Search size={17} aria-hidden="true" /><span className="sr-only">Buscar repuesto, equipo u orden</span><input placeholder="Buscar repuesto, equipo u orden" value={query} onChange={e => setQuery(e.target.value)} /></label>
    <p className="sc-secondary">Marcá la entrega al técnico en la orden correspondiente.</p>
    {groups.map(group => <details className="sc-parts-group" key={group.key} open={!!query}>
      <summary><strong>{group.brand} {group.model} · {group.name}</strong><span>{group.total} {group.total === 1 ? 'solicitado' : 'solicitados'} · {group.handed} {group.handed === 1 ? 'entregado' : 'entregados'} · {group.pending} {group.pending === 1 ? 'pendiente' : 'pendientes'} de entrega</span></summary>
      {group.entries.map(({ order, part }) => <PartsList key={part.id} order={order} parts={[part]} showOrder />)}
    </details>)}
    {missing.length > 0 && <div><h2>Repuestos sin definir</h2>{missing.map(order => <p key={order.id}><Link to={`/ordenes/${order.id}`}>{order.orderNumber} · {order.brand} {order.model}</Link> · Técnico: {order.assignedToName || 'Sin asignar'}</p>)}</div>}
    {!groups.length && !missing.length && <p className="ws-empty">{query ? 'No hay repuestos que coincidan con la búsqueda.' : 'No hay repuestos pendientes.'}</p>}
  </section>
}
