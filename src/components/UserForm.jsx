// ============================================
// UserForm: crear un nuevo usuario (solo admin)
// ============================================
import { useNotify } from '../context/notifications.js'
import { useState, useEffect, useRef } from 'react'
import Modal from './Modal.jsx'
import ConfirmDiscard from './ConfirmDiscard.jsx'
import { titleCase } from '../utils/helpers.js'

export default function UserForm({ open, onClose, onSubmit, user }) {
  const [form, setForm] = useState({ name: '', password: '', role: 'recepcion' })
  const [snapshot, setSnapshot] = useState('')
  const [confirming, setConfirming] = useState(false)
  const setError = useNotify('error')
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  useEffect(() => {
    if (!open) return
    const base = { name: user?.name || '', password: '', role: user?.role || 'recepcion' }
    setSnapshot(JSON.stringify(base))
    setForm(base)
    setError('')
    setConfirming(false)
  }, [open, user, setError])

  const dirty = JSON.stringify(form) !== snapshot

  const requestClose = () => {
    if (savingRef.current) return
    if (dirty && !confirming) {
      setConfirming(true)
      return
    }
    onClose()
  }

  const set = (key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }))
    setError('')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (savingRef.current) return
    if (!form.name.trim()) return setError('El nombre es obligatorio.')
    if ((!user || form.password) && form.password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.')
    savingRef.current = true; setSaving(true)
    try {
      const res = await onSubmit(user ? { name: titleCase(form.name), ...(form.password ? { password: form.password } : {}) } : { ...form, name: titleCase(form.name) })
      if (res?.error) return setError(res.error)
      onClose()
    } catch (error) { setError(error.message) }
    finally { savingRef.current = false; setSaving(false) }
  }

  const inputCls =
    'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white'

  return (
    <Modal open={open} onClose={requestClose} dismissible={!saving} title={user ? 'Editar perfil' : 'Nuevo usuario'}>
      {confirming ? (
        <ConfirmDiscard
          onStay={() => setConfirming(false)}
          onDiscard={onClose}
          message={user ? 'Los cambios del perfil todavía no se guardaron. Si salís, se perderán.' : 'El usuario todavía no se creó. Si salís, los datos que escribiste se perderán.'}
        />
      ) : (
      <form onSubmit={handleSubmit} className="space-y-4" aria-busy={saving}>
        <div>
          <label htmlFor="profile-name" className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
            Nombre completo
          </label>
          <input
            id="profile-name"
            type="text"
            disabled={saving}
            value={form.name}
            onChange={set('name')}
            placeholder="Ej: Laura Medina"
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="profile-password" className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
            Contraseña
          </label>
          <input
            id="profile-password"
            autoComplete="new-password"
            type="password"
            disabled={saving}
            value={form.password}
            onChange={set('password')}
            placeholder={user ? 'Dejar vacía para conservar la actual' : 'Al menos 8 caracteres'}
            className={inputCls}
          />
          {user && <p className="mt-1 text-xs text-slate-500">Dejala vacía para conservar la actual. Cambiarla cierra las sesiones de ese perfil.</p>}
        </div>
        <div>
          <label htmlFor="profile-role" className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
            Rol
          </label>
          <select id="profile-role" disabled={saving || !!user} value={form.role} onChange={set('role')} className={inputCls}>
            <option value="recepcion">Recepción</option>
            <option value="tecnico">Técnico (reparación)</option>
            <option value="admin">Administrador</option>
          </select>
        </div>

        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={requestClose}
            disabled={saving}
            className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 rounded-lg bg-primary-600 px-4 py-2.5 font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
          >
            {saving ? 'Guardando...' : user ? 'Guardar cambios' : 'Crear usuario'}
          </button>
        </div>
      </form>
      )}
    </Modal>
  )
}
