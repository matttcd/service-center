import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, BellOff, Check, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useData } from '../context/DataContext.jsx'
import { api } from '../utils/api.js'
import { activatePush, deactivatePush, hasPushSubscription, pushAvailability } from '../utils/push.js'
import Modal from './Modal.jsx'

export default function ReceptionNotifications() {
  const { currentUser } = useAuth()
  const { orders, ordersRevision } = useData()
  const allowed = ['admin', 'recepcion'].includes(currentUser?.role) && !currentUser?.mustChangePassword
  const [open, setOpen] = useState(false)
  const [tasks, setTasks] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [pushActive, setPushActive] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushMessage, setPushMessage] = useState('')
  const sequence = useRef(0)
  const invalidate = useCallback(() => { sequence.current++ }, [])
  const refresh = useCallback(async () => {
    if (!allowed || !currentUser?.id) return
    const request = ++sequence.current
    setLoading(true)
    try {
      const result = await api('/reception/tasks')
      if (request !== sequence.current) return
      setTasks(result.tasks || [])
      setError('')
    } catch (error) {
      if (request === sequence.current) setError(error.message || 'No se pudieron actualizar las tareas.')
    } finally { if (request === sequence.current) setLoading(false) }
  }, [allowed, currentUser?.id])
  useEffect(() => {
    let live = true
    setTasks([])
    setOpen(false)
    setError('')
    setPushMessage('')
    hasPushSubscription().then(active => { if (live) setPushActive(active) })
    return () => { live = false; invalidate() }
  }, [currentUser?.id, currentUser?.role, invalidate])
  useEffect(() => { void refresh() }, [refresh, orders, ordersRevision])
  useEffect(() => {
    if (!allowed) return
    const onFocus = () => { void refresh(); hasPushSubscription().then(setPushActive) }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [allowed, refresh])
  if (!allowed) return null
  const unread = tasks.filter(task => !task.read).length
  const availability = pushAvailability()
  const markRead = async task => {
    try {
      await api(`/reception/tasks/${encodeURIComponent(task.id)}/read`, { method: 'PUT' })
      setTasks(previous => previous.map(row => row.id === task.id ? { ...row, read: true } : row))
      setError('')
    } catch (error) { setError(error.message) }
  }
  const togglePush = async () => {
    setPushBusy(true)
    setPushMessage('')
    try {
      if (pushActive) { await deactivatePush(); setPushActive(false); setPushMessage('Avisos fuera del sistema desactivados en este dispositivo.') }
      else { await activatePush(); setPushActive(true); setPushMessage('Avisos activados para este perfil en este dispositivo.') }
    } catch (error) { setPushMessage(error.message) }
    finally { setPushBusy(false) }
  }
  return <>
    <button type="button" onClick={() => { setOpen(true); void refresh() }} className="fixed right-4 top-3 z-30 flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 lg:bottom-5 lg:top-auto dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" aria-label={`Notificaciones de recepción, ${unread} sin leer${error ? ', no se pudieron actualizar' : ''}`} aria-haspopup="dialog">
      <Bell size={20} aria-hidden="true" />
      <span className="hidden text-sm lg:inline">Pendientes</span>
      {!!unread && <span className="rounded bg-blue-700 px-1.5 text-xs font-semibold text-white">{unread > 99 ? '99+' : unread}</span>}
      {!!error && <span aria-hidden="true" className="font-bold text-red-700">!</span>}
    </button>
    <Modal open={open} onClose={() => setOpen(false)} title="Pendientes de recepción" maxWidth="max-w-2xl">
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">{tasks.length} tareas pendientes · {unread} sin leer. Marcar como leída conserva la tarea hasta que se resuelva en la orden.</p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button className="ws-button" type="button" disabled={loading} onClick={refresh}><RefreshCw size={16} aria-hidden="true" />{loading ? 'Actualizando…' : 'Actualizar'}</button>
        <button className="ws-button" type="button" disabled={pushBusy || (!pushActive && !availability.supported)} onClick={togglePush}>{pushActive ? <BellOff size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}{pushBusy ? 'Esperá…' : pushActive ? 'Desactivar avisos' : 'Activar avisos en este dispositivo'}</button>
      </div>
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-300" role="status">{pushMessage || availability.message}</p>
      {!!error && <p role="alert" className="mb-4 text-sm text-red-700 dark:text-red-400">No se pudieron actualizar las tareas: {error} Usá Actualizar para reintentar.</p>}
      {!tasks.length && !loading && !error && <p className="py-8 text-center text-slate-600 dark:text-slate-300">No hay tareas pendientes de recepción.</p>}
      <ul className="divide-y divide-slate-200 dark:divide-slate-700">
        {tasks.map(task => <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
          <Link className="min-w-0 flex-1 rounded text-blue-700 underline-offset-4 hover:underline focus-visible:outline-2 dark:text-blue-300" to={`/ordenes/${encodeURIComponent(task.orderId)}`} onClick={() => { if (!task.read) void markRead(task); setOpen(false) }}>
            <span className="block text-sm font-semibold">{task.order?.orderNumber} · {task.title}</span>
            <span className="block text-sm text-slate-600 dark:text-slate-300">{[task.order?.brand, task.order?.model].filter(Boolean).join(' ')}</span>
          </Link>
          {task.read ? <span className="flex items-center gap-1 text-sm text-slate-500"><Check size={16} aria-hidden="true" />Leída</span> : <button type="button" className="ws-button" onClick={() => markRead(task)}>Marcar leída</button>}
        </li>)}
      </ul>
    </Modal>
  </>
}
