import { useRef, useState } from 'react'
import Modal from './Modal.jsx'
import WorkPicker from './WorkPicker.jsx'
import { PART_TYPES, suggestedParts } from '../../shared/parts.js'
import { useData } from '../context/DataContext.jsx'
import { randomId } from '../utils/randomId.js'

export default function PartsRequestModal({ open, onClose, order, draft, onDraftChange }) {
  const { catalogLists, requestParts } = useData()
  const options = catalogLists.parts?.length ? catalogLists.parts : PART_TYPES
  const initial = useRef(null)
  if (!initial.current) initial.current = { requestId: randomId(), parts: suggestedParts(order.fix, options).map(name => ({ name, quantity: 1 })) }
  const fields = draft || initial.current
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const [error, setError] = useState('')
  const patch = parts => { onDraftChange({ requestId: randomId(), parts }); setError('') }
  const save = async event => {
    event.preventDefault()
    if (saving.current) return
    saving.current = true; setBusy(true); setError('')
    try {
      const result = await requestParts(order.id, fields)
      if (result.error) setError(result.error)
      else { onDraftChange(undefined); onClose() }
    } catch (error) { setError(error.message) }
    finally { saving.current = false; setBusy(false) }
  }
  return <Modal open={open} onClose={onClose} title="Necesito repuestos">
    <form className="ws-form" onSubmit={save}>
      <p className="sc-secondary">{order.status === 'en_revision' ? 'Elegí las piezas. La orden sigue en revisión; la reparación no podrá iniciarse hasta que se entreguen.' : 'Elegí las piezas. La reparación quedará en espera de repuestos.'}</p>
      <fieldset disabled={busy}><legend>Repuestos necesarios</legend>
        <WorkPicker type="part" options={options} selected={fields.parts.map(p => p.name)} onChange={names => patch(names.map(name => fields.parts.find(p => p.name === name) || { name, quantity: 1 }))} />
      </fieldset>
      {fields.parts.map(part => <label key={part.name}>Cantidad · {part.name}<input type="number" min="1" max="999" step="1" required disabled={busy} value={part.quantity} onChange={event => patch(fields.parts.map(p => p.name === part.name ? { ...p, quantity: event.target.value === '' ? '' : Number(event.target.value) } : p))} /></label>)}
      <div className="ws-buttons"><button type="button" className="ws-button" onClick={onClose} disabled={busy}>Cancelar</button><button className="ws-button primary" disabled={busy || !fields.parts.length}>{busy ? 'Guardando…' : 'Solicitar repuestos'}</button></div>
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    </form>
  </Modal>
}
