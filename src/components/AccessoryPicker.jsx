import { Plus, X } from 'lucide-react'
import { CHIP_SELECTED, CHIP_IDLE } from '../utils/constants.js'

export default function AccessoryPicker({ options, selected, onChange, custom }) {
  const toggle = (name) => {
    if (selected.includes(name)) onChange({ accessories: selected.filter((value) => value !== name) })
    else if (name === 'Sin accesorios') onChange({ accessories: [name] })
    else if (selected.length < 10) onChange({ accessories: [...selected.filter((value) => value !== 'Sin accesorios'), name] })
  }
  const add = () => {
    const name = custom.trim()
    if (!name) return
    const accessories = !selected.includes(name) && selected.length < 10 ? [...selected.filter((value) => value !== 'Sin accesorios'), name] : selected
    onChange({ accessories, customAccessory: '' })
  }
  return <div className="flex flex-wrap items-center gap-2 pt-1" role="group" aria-label="Accesorios">
    {[...new Set([...options, 'Sin accesorios'])].map((name) => <button key={name} type="button" aria-pressed={selected.includes(name)} onClick={() => toggle(name)} className={selected.includes(name) ? CHIP_SELECTED : CHIP_IDLE}>{name}</button>)}
    {selected.filter((name) => !options.includes(name) && name !== 'Sin accesorios').map((name) => <span key={name} className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-primary-50 px-3 py-1.5 text-xs font-semibold text-primary-700 dark:border-primary-500/30 dark:bg-primary-500/10 dark:text-primary-300">{name}<button type="button" onClick={() => toggle(name)} aria-label={`Quitar ${name}`} className="transition hover:text-red-500"><X size={12} /></button></span>)}
    <span className="flex items-center gap-1">
      <label><span className="sr-only">Otro accesorio</span>
      <input type="text" aria-label="Otro accesorio" value={custom} onChange={(event) => onChange({ customAccessory: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add() } }} placeholder="Otro..." className="!w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
      </label>
      <button type="button" onClick={add} className={CHIP_IDLE} aria-label="Agregar accesorio"><Plus size={13} /></button>
    </span>
  </div>
}
