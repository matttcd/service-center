import { useState } from 'react'
import { Plus, Search, X } from 'lucide-react'
import { repairName, repairKey, uniqueRepairs } from '../../shared/intake.js'
import { CHIP_SELECTED, CHIP_IDLE, CHIP_ADD } from '../utils/constants.js'
import Modal from './Modal.jsx'

export default function WorkPicker({ options, selected, onChange, type = 'repair' }) {
  const part = type === 'part'
  const noun = part ? 'repuesto' : 'arreglo'
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [custom, setCustom] = useState('')
  const choices = uniqueRepairs(options)
  const values = uniqueRepairs(selected).map((value) => choices.find((choice) => repairKey(choice) === repairKey(value)) || value)
  const frequent = choices.slice(0, 6)
  const filtered = choices.filter((value) => repairKey(value).includes(repairKey(query)))
  const duplicate = [...choices, ...values].find((value) => repairKey(value) === repairKey(custom))
  const toggle = (value) => onChange(values.includes(value) ? values.filter((item) => item !== value) : values.length < 8 ? [...values, value] : values)
  const close = () => { setOpen(false); setQuery(''); setCustom('') }
  const add = () => {
    const value = repairName(custom)
    if (!value || duplicate || values.length >= 8) return
    if (!values.includes(value)) onChange([...values, value])
    close()
  }
  return <div className="ws-work-picker">
    <div className="ws-work-choices" role="group" aria-label={part ? 'Repuestos necesarios' : 'Arreglo a realizar'}>
      {frequent.map((value) => <button type="button" key={value} aria-pressed={values.includes(value)} disabled={!values.includes(value) && values.length >= 8} className={values.includes(value) ? CHIP_SELECTED : CHIP_IDLE} onClick={() => toggle(value)}>{value}</button>)}
      {values.filter((value) => !frequent.includes(value)).map((value) => <button type="button" className={CHIP_SELECTED} aria-pressed="true" key={value} onClick={() => toggle(value)}>{value}<X size={14} aria-hidden="true" /></button>)}
      <button type="button" className={CHIP_ADD} aria-label={`Elegir otro ${noun}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><Plus size={14} />Otro</button>
    </div>
    <Modal open={open} onClose={close} title={`Elegir ${noun}`}>
      <div className="ws-form">
        <label><span className="inline-flex items-center gap-2"><Search size={16} />Buscar {noun}</span><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Buscar ${noun}...`} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} /></label>
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {!filtered.length && <p className="text-sm text-slate-500" role="status">No hay resultados.</p>}
          {filtered.map((value) => <button type="button" key={value} aria-pressed={values.includes(value)} disabled={!values.includes(value) && values.length >= 8} className={`ws-button w-full justify-start ${values.includes(value) ? 'primary' : ''}`} onClick={() => { toggle(value); close() }}>{value}</button>)}
        </div>
        <label>{part ? 'Otro repuesto' : 'Otro trabajo'}{part ? <input maxLength={100} value={custom} onChange={(event) => setCustom(event.target.value)} /> : <textarea value={custom} onChange={(event) => setCustom(event.target.value)} />}</label>
        {duplicate && <p role="status" className="text-sm text-amber-700 dark:text-amber-300">El {noun} «{duplicate}» ya existe. Seleccionalo en la lista.</p>}
        <button type="button" className="ws-button primary" disabled={!custom.trim() || !!duplicate || values.length >= 8} onClick={add}><Plus size={16} />Agregar</button>
      </div>
    </Modal>
  </div>
}
