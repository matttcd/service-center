import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { partProgress, partHasHistory, PART_TYPES } from '../../shared/parts.js'
import { formatDateTime } from '../utils/helpers.js'
import Modal from './Modal.jsx'
import WorkPicker from './WorkPicker.jsx'
import { randomId } from '../utils/randomId.js'

const labels = { pedido: 'Pedido al proveedor', llegada: 'Recibido del proveedor', disponible: 'Disponible en el local', entrega: 'Entregado al técnico' }

export default function PartsList({ order, parts = order.sparePartsLog || [], showOrder = false }) {
  const { movePart, updatePart, removePart, catalogLists } = useData()
  const { currentUser } = useAuth()
  const [operation, setOperation] = useState(null)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const [error, setError] = useState('')
  const reception = ['admin', 'recepcion'].includes(currentUser.role)
  const mayEdit = part => currentUser.role === 'admin' || currentUser.role === 'tecnico' && order.assignedTo === currentUser.id && part.by === currentUser.id
  const start = (part, kind, quantity, source) => {
    setError('')
    setOperation({ part, kind, quantity, max: quantity, name: part.name, keepName: partHasHistory(part), source, id: randomId(), recipientId: order.assignedTo })
  }
  const save = async event => {
    event.preventDefault()
    if (saving.current) return
    saving.current = true; setBusy(true); setError('')
    try {
      const { part, kind, quantity, source, name, id, recipientId } = operation
      const expected = { name: part.name, quantity: part.quantity }
      const result = kind === 'edit' ? await updatePart(order.id, part.id, { name, quantity, expected }) : kind === 'remove' ? await removePart(order.id, part.id, expected) : await movePart(order.id, part.id, { id, kind, quantity: source ? -source.quantity : quantity, ...(source ? { reversesId: source.id } : kind === 'entrega' ? { recipientId } : {}) })
      if (result.error) setError(result.error)
      else setOperation(null)
    } catch (error) { setError(error.message) }
    finally { saving.current = false; setBusy(false) }
  }
  return <div className="sc-parts-list">
    {parts.map(part => {
      const p = partProgress(part), untouched = !p.handed
      const movements = part.movements || []
      return <article className="sc-part-row" key={part.id}>
        <div><strong>{part.name} · {p.total}</strong>{showOrder && <p><Link to={`/ordenes/${order.id}`}>{order.orderNumber}</Link> · {order.customerName} · {order.brand} {order.model}</p>}<p className="sc-secondary">Técnico: {order.assignedToName || 'Sin asignar'}</p></div>
        {part.archived ? <p className="sc-secondary">Solicitud anterior · solo historial</p> : <p className="sc-part-progress">Pendientes de entrega: {p.pending} · Entregado al técnico: {p.handed}</p>}
        {!part.archived && <div className="ws-buttons">
          {reception && p.pending > 0 && <button className="ws-button primary" disabled={!order.assignedTo} onClick={() => start(part, 'entrega', p.pending)}>Entregar al técnico</button>}
          {mayEdit(part) && untouched && <><button className="ws-button" onClick={() => start(part, 'edit', part.quantity)}>Editar solicitud</button><button className="ws-button" onClick={() => start(part, 'remove', part.quantity)}>Quitar solicitud</button></>}
        </div>}
        {!part.archived && p.pending > 0 && !order.assignedTo && <p className="sc-secondary">Asigná un técnico en la orden para registrar la entrega.</p>}
        {movements.length > 0 && <details><summary>Historial ({movements.length})</summary><ol className="sc-part-history">{movements.map(m => <li key={m.id}>{m.reversesId ? 'Corrección · ' : ''}{labels[m.kind] || m.kind} · {m.quantity} · {m.byName}{m.recipientName ? ` · ${m.recipientName}` : ''} · {m.imported ? 'Fecha del movimiento no registrada' : formatDateTime(m.at)}{!part.archived && reception && m.kind === 'entrega' && !m.reversesId && !movements.some(other => other.reversesId === m.id) && <button className="ws-button" onClick={() => start(part, m.kind, m.quantity, m)}>Corregir entrega</button>}</li>)}</ol></details>}
      </article>
    })}
    {!parts.length && <p className="sc-secondary">Sin repuestos solicitados.</p>}
    <Modal open={!!operation} onClose={() => !busy && setOperation(null)} title={operation ? operation.source ? 'Corregir entrega' : operation.kind === 'edit' ? 'Editar solicitud' : operation.kind === 'remove' ? 'Quitar solicitud' : labels[operation.kind] : ''}>
      {operation && <form className="ws-form" onSubmit={save}><fieldset className="ws-form" disabled={busy}>
        <p>{order.orderNumber} · {operation.part.name}</p>
        {operation.kind === 'edit' && (operation.keepName ? <p>Este repuesto ya tiene historial; solo podés cambiar la cantidad.</p> : <WorkPicker type="part" options={catalogLists.parts?.length ? catalogLists.parts : PART_TYPES} selected={[operation.name]} onChange={names => { const name = names.find(n => n !== operation.name); if (name) setOperation({ ...operation, name }) }} />)}
        {operation.source ? <p>Se anulará la entrega de {operation.source.quantity} unidad(es). Volverán a quedar pendientes para el técnico. Si ya retomó la reparación, volverá a esperar repuestos.</p> : operation.kind !== 'remove' && <label>Cantidad<input type="number" required min="1" max={operation.kind === 'edit' ? 999 : operation.max} step="1" value={operation.quantity} disabled={busy} onChange={e => { setError(''); setOperation({ ...operation, id: randomId(), quantity: e.target.value === '' ? '' : Number(e.target.value) }) }} /></label>}
        {operation.kind === 'entrega' && !operation.source && <p>Recibe: <strong>{order.assignedToName}</strong></p>}
        {operation.kind === 'remove' && <p>La solicitud se quitará de pendientes y quedará registrada en el historial.</p>}
        <div className="ws-buttons"><button type="button" className="ws-button" disabled={busy} onClick={() => setOperation(null)}>Cancelar</button><button className="ws-button primary" disabled={busy}>{busy ? 'Guardando…' : 'Confirmar'}</button></div>
        {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
      </fieldset></form>}
    </Modal>
  </div>
}
