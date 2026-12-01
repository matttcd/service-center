import OrderActionsMenu from '../components/OrderActionsMenu.jsx'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { Printer, Trash2, Check, PackageCheck, Package, RotateCcw, Sticker, Save, Pencil, StickyNote, History, Truck, Wrench, ClipboardList, Camera } from 'lucide-react'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useOrderDraft } from '../context/workspace.js'
import { api } from '../utils/api.js'
import { loadSession } from '../utils/storage.js'
import { printOrderServer } from '../utils/print.js'
import { useNotify } from '../context/notifications.js'
import Modal from '../components/Modal.jsx'
import OrderSheet from '../components/OrderSheet.jsx'
import LoadingSpinner from '../components/LoadingSpinner.jsx'
import WorkPicker from '../components/WorkPicker.jsx'
import OrderForm from '../components/OrderForm.jsx'
import MoneyInput from '../components/MoneyInput.jsx'
import ExternalReturnFields from '../components/ExternalReturnFields.jsx'
import NotesModal from '../components/NotesModal.jsx'
import OrderPhotosModal from '../components/OrderPhotosModal.jsx'
import PartsRequestModal from '../components/PartsRequestModal.jsx'
import PartsList from '../components/PartsList.jsx'
import { partProgress, hasPendingParts } from '../../shared/parts.js'
import PrintOrderPanel from '../components/PrintOrderPanel.jsx'
import ConfirmModal from '../components/ConfirmModal.jsx'
import PickupModal from '../components/PickupModal.jsx'
import { ORDER_STATUS_LABEL, ROLE_LABEL, formatDateTime, formatMoney } from '../utils/helpers.js'
import { COMMON_FIXES } from '../utils/constants.js'
import { allowedTransitions } from '../../shared/fsm.js'
import { orderAmounts, receptionQueue, budgetVersion, externalReturnVersion, isExternalDispatchPending, hasPendingExternalReturn } from '../../shared/order-workspace.js'

const taskTitles = { presupuestar: 'Presupuestar', avisar: 'Avisar al cliente', respuesta: 'Registrar respuesta', repuestos: 'Gestionar repuestos', retiros: 'Registrar retiro', externos: 'Gestionar externo', simples: 'Finalizar servicio' }

export default function OrderDetail({ orderId, embedded = false, technical, onBack, hiddenSheet = false, onDismiss }) {
  const params = useParams()
  const location = useLocation()
  const id = orderId || params.id
  const navigate = useNavigate()
  const { currentUser } = useAuth()
  const { orders, customers, loading, config, technicians, catalogLists, assignTechnician, setOrderStatus, updateOrder, registerExternalReturn, toggleNotified, confirmOrder, printLabel, deleteOrder, editNote, deleteNote } = useData()
  const notify = useNotify('info')
  const [draft, patchDraft] = useOrderDraft(`order:${id}`)
  const [localOrder, setLocalOrder] = useState(null)
  const [fetchError, setFetchError] = useState('')
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const workInput = useRef(null)
  const priceInput = useRef(null)
  const [windowName, setWindowName] = useState(null)
  const [taskSnapshot, setTaskSnapshot] = useState(null)
  const [printOpen, setPrintOpen] = useState(false)
  const [askReprint, setAskReprint] = useState(false)
  const [pickup, setPickup] = useState(null)
  const [confirmation, setConfirmation] = useState(null)
  const order = orders.find((item) => item.id === id) || (localOrder?.id === id ? localOrder : null)
  const customer = customers.find((item) => item.id === order?.customerId) || order?.customer
  const isAdmin = currentUser.role === 'admin'
  const counter = ['admin', 'recepcion'].includes(currentUser.role)
  const own = isAdmin || currentUser.role === 'tecnico' && order?.assignedTo === currentUser.id
  const technicianView = currentUser.role === 'tecnico' || isAdmin && (technical ?? location.state?.technical) === true

  useEffect(() => {
    const active = orders.find((item) => item.id === id)
    if (active) { setLocalOrder(active); return }
    if (loading) return
    let live = true
    setFetchError('')
    api(`/orders/${id}`).then((result) => { if (live) setLocalOrder(result.order) }).catch((error) => { if (live) { setFetchError(error.message); if (error.status === 404) setLocalOrder(null) } })
    return () => { live = false }
  }, [orders, id, loading, retry])

  useEffect(() => {
    if (hiddenSheet && !busy && !pickup && windowName !== 'orden' && !askReprint && !printOpen) { setWindowName(null); onDismiss?.() }
  }, [hiddenSheet, busy, pickup, windowName, askReprint, printOpen, onDismiss])

  if (!order) return <div className="ws-order ws-empty">{fetchError ? <><p>{fetchError}</p><button className="ws-button" onClick={() => setRetry((value) => value + 1)}>Reintentar</button></> : <LoadingSpinner inline={embedded} label="Cargando orden…" />}</div>

  const run = async (operation, success, after) => {
    if (busyRef.current) return { error: 'Hay una operación en curso.' }
    busyRef.current = true; setBusy(true)
    try {
      const result = await operation()
      if (result?.error) { notify({ type: 'error', text: result.error }); return result }
      if (result?.order) setLocalOrder(result.order)
      try { after?.(result) } catch {
        notify({ type: 'info', text: 'Guardado. Volvé a abrir la orden para actualizar la vista.' })
        return result || { error: null }
      }
      if (success) notify({ type: result?.syncError ? 'info' : 'success', text: result?.syncError ? `${success} Pendiente de sincronizar.` : success })
      return result || { error: null }
    } catch (error) { notify({ type: 'error', text: error.message }); return { error: error.message } }
    finally { busyRef.current = false; setBusy(false) }
  }
  const status = (next, extras = {}, after) => run(() => setOrderStatus(id, next, extras), next === 'entregado' ? 'Equipo entregado.' : 'Estado actualizado.', after)
  const close = () => setWindowName(null)
  const bill = orderAmounts(order)
  const task = receptionQueue(order)
  const finished = order.status === 'entregado'
  const returnedExternal = order.status === 'devuelto_externo' && !!order.externalReturnAt
  const pendingExternal = isExternalDispatchPending(order) || order.status === 'recibido' && order.isExternal
  const registeringReturn = hasPendingExternalReturn(order)
  const receiveExternal = () => confirm('Registrar regreso', () => run(() => registerExternalReturn(id, { decision: 'receive', expected: externalReturnVersion(order) }), 'Llegada registrada. Pendiente de elegir el siguiente paso.'), false, `¿El equipo ya regresó de ${order.externalTech || 'servicio externo'}? Quedará en recepción para decidir cómo continuar.`)
  const workLocked = !returnedExternal && order.diagnosisType === 'revision' && !order.fix?.trim() && (!order.assignedTo || order.status !== 'en_revision')
  const taskDraft = { price: String(order.isLegacy ? order.price ?? 0 : order.price || ''), basePrice: taskSnapshot?.price ?? order.price, baseFix: taskSnapshot?.fix ?? order.fix, response: 'approve', charge: String(config.revisionFee ?? 0), external: '', budgetDestination: order.budgetDestination || 'taller', returnResult: null, returnChoice: '', returnFix: order.fix || '', returnPrice: String(order.price ?? 0), returnDestination: 'externo', returnCharge: '', ...draft.task }
  const setTask = (fields) => patchDraft({ task: { ...taskDraft, ...fields } })
  const openTask = (name = task) => {
    const version = name === 'externos' && registeringReturn ? externalReturnVersion(order) : budgetVersion(order)
    setTaskSnapshot(version)
    if (name === 'externos' && returnedExternal && JSON.stringify(draft.task?.returnVersion) !== JSON.stringify(version)) {
      setTask({ returnVersion: version, basePrice: order.price, baseFix: order.fix, returnChoice: '', returnResult: null, returnFix: order.fix || '', returnPrice: String(order.price ?? 0), returnDestination: 'externo', returnCharge: '' })
    }
    if (name === 'externos' && registeringReturn && !returnedExternal) { receiveExternal(); return }
    if (name === 'retiros') { setPickup({ early: !order.notified && !order.noContact }); return }
    const reopenDestination = order.externalReturnAt && !order.assignedTo ? 'externo' : 'taller'
    if (['presupuestar', 'precio', 'reabrir', 'respuesta'].includes(name) && draft.task && (draft.task.basePrice !== order.price || draft.task.baseFix !== order.fix)) {
      patchDraft({ task: name === 'reabrir' ? { budgetDestination: reopenDestination } : undefined })
    } else if (name === 'reabrir') setTask({ budgetDestination: reopenDestination })
    setWindowName(name)
  }
  const completeTask = async (event) => {
    event.preventDefault()
    let result
    if (['presupuestar', 'precio', 'reabrir'].includes(windowName)) result = await run(() => updateOrder(id, { price: Number(taskDraft.price), ...(windowName === 'reabrir' ? { reopenBudget: true } : {}), ...(!order.isLegacy && ['presupuesto', 'terminado'].includes(order.status) ? { budgetDestination: taskDraft.budgetDestination } : {}), expected: { status: taskSnapshot?.status ?? order.status, price: taskDraft.basePrice, fix: taskDraft.baseFix } }), order.isLegacy ? 'Saldo pendiente guardado.' : 'Presupuesto guardado.')
    if (windowName === 'avisar') result = await run(() => toggleNotified(id, true, { expected: taskSnapshot }), 'Aviso registrado.')
    if (windowName === 'respuesta') result = taskDraft.response === 'reject' ? await status('presupuesto_rechazado', { rejectedCharge: taskDraft.charge, expected: taskSnapshot }) : await run(() => confirmOrder(id, true, { budgetDestination: taskDraft.budgetDestination, expected: taskSnapshot }), 'Presupuesto aprobado.')
    if (windowName === 'simples') result = await status('terminado')
    if (windowName === 'externos') {
      if (returnedExternal) {
        const decision = taskDraft.returnChoice
        const fields = decision === 'budget' ? { fix: taskDraft.returnFix, price: Number(taskDraft.returnPrice), budgetDestination: taskDraft.returnDestination }
          : decision === 'pickup' ? { repaired: taskDraft.returnResult, ...(taskDraft.returnResult ? { fix: taskDraft.returnFix, price: Number(taskDraft.returnPrice) } : { rejectedCharge: taskDraft.returnCharge }) } : {}
        result = await run(() => registerExternalReturn(id, { decision, ...fields, expected: taskSnapshot || externalReturnVersion(order) }), 'Siguiente paso guardado.')
      }
      else result = await status('en_tercero', { externalTech: taskDraft.external, expected: taskSnapshot || budgetVersion(order) })
    }
    if (result && !result.error) { patchDraft({ task: undefined }); close() }
  }
  const startWorkEdit = () => { if (!draft.work) patchDraft({ work: { value: order.fix || '', base: order.fix || '', note: '' } }); setWindowName('trabajo') }
  const workValue = draft.work?.value || ''
  const saveWork = (event) => {
    event?.preventDefault()
    const sendToBudget = order.status === 'en_reparacion' && workValue !== draft.work.base
    const note = draft.work.note?.trim()
    const save = () => run(() => updateOrder(id, { fix: workValue, ...(note ? { note } : {}), expected: { fix: draft.work.base }, sendToBudget }), 'Trabajo guardado.', () => { patchDraft({ work: undefined }); close() })
    if (sendToBudget) confirm('Enviar a presupuesto', save)
    else return save()
  }
  const printPickup = () => run(async () => {
    const session = loadSession()
    const response = await fetch(`/api/orders/${id}/pickup-pdf`, { headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {} })
    if (!response.ok) throw new Error('No se pudo generar la constancia de retiro.')
    const url = URL.createObjectURL(await response.blob()); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60000)
  })
  const confirm = (title, operation, danger = false, message) => { setConfirmation({ title, operation, danger, message }) }
  const externalForQuote = order.status === 'presupuesto' && !order.confirmed
  const sendToExternal = () => {
    const send = () => status('en_tercero', { expected: budgetVersion(order) })
    if (externalForQuote) confirm('Enviar a externo para presupuestar', send, false, 'Se deriva para revisión y presupuesto, sin autorizar la reparación. Se quitan el presupuesto anterior y la asignación del técnico interno. Confirmá el envío cuando el equipo salga.')
    else return send()
  }
  const menu = [
    ...(counter ? [{ label: 'Imprimir orden', Icon: Printer, action: () => setPrintOpen(true) },
      { label: 'Imprimir etiqueta', Icon: Sticker, action: () => run(() => printLabel(id), 'Etiqueta enviada a la cola de impresión.') }] : []),
    ...(currentUser.role === 'tecnico' && own && !order.acceptedAt && ['en_revision', 'en_reparacion', 'falta_repuestos'].includes(order.status) ? [{ label: 'Aceptar trabajo', Icon: Check, action: () => run(() => api(`/orders/${id}/assign`, { method: 'POST', body: { userId: currentUser.id, accept: true } }), 'Trabajo aceptado.') }] : []),
    ...(counter && !finished ? [
      { label: 'Editar orden', Icon: Pencil, action: () => setWindowName('orden') },
      ...(order.isLegacy && !order.rejectedAt ? [{ label: 'Editar saldo pendiente', Icon: Pencil, action: () => openTask('precio') }] : []),
      ...(task !== 'externos' ? [{ label: order.assignedTo ? 'Reasignar técnico' : 'Asignar técnico', Icon: Wrench, action: () => { patchDraft({ technician: order.assignedTo || '' }); setWindowName('tecnico') } }] : []),
      ...(!registeringReturn ? [{ label: 'Retirar equipo', Icon: PackageCheck, action: () => setPickup({ early: !['terminado', 'presupuesto_rechazado'].includes(order.status) || !order.notified && !order.noContact }) }] : []),
    ] : []),
    ...(counter && task !== 'externos' && !registeringReturn && allowedTransitions(order).includes('en_tercero') ? [{ label: externalForQuote ? 'Enviar a externo para presupuestar' : 'Enviar a tercero', Icon: Truck, action: sendToExternal }] : []),
    ...(counter && order.status === 'presupuesto' && registeringReturn ? [{ label: 'Registrar regreso de externo', Icon: Truck, action: () => openTask('externos') }] : []),
    ...(counter && !order.isLegacy && order.status === 'terminado' ? [{ label: 'Reabrir presupuesto', Icon: ClipboardList, action: () => openTask('reabrir') }] : []),
    ...(counter && order.status === 'terminado' && !order.notified ? [{ label: 'Devolver al taller', Icon: RotateCcw, action: () => confirm('Devolver al taller sin técnico', () => status('recibido')) }] : []),
    ...(counter && order.status === 'presupuesto' && !registeringReturn ? [{ label: 'Devolver al taller', Icon: RotateCcw, action: () => order.assignedTo ? confirm('Devolver al taller', () => status('en_revision'), false, 'Volverá a revisión con el mismo técnico. El presupuesto necesitará un nuevo aviso y aprobación antes de reparar.') : notify({ type: 'error', text: 'Asigná un técnico antes de devolver el equipo a revisión.' }) }] : []),
    ...(counter && (order.status === 'en_tercero' || order.status === 'recibido' && order.isExternal) ? [{ label: 'Sacar de servicio externo', Icon: RotateCcw, action: () => confirm('Sacar de servicio externo', () => order.status === 'en_tercero' ? status('recibido', { cancelExternal: true }) : run(() => updateOrder(id, { isExternal: false, expected: { isExternal: order.isExternal } }), 'Servicio externo desmarcado.')) }] : []),
    ...(counter && ['presupuesto', 'terminado'].includes(order.status) && order.notified ? [{ label: 'Desmarcar aviso', Icon: RotateCcw, action: () => confirm('Desmarcar aviso', () => run(() => toggleNotified(id, false), 'Aviso desmarcado.')) }] : []),
    ...(counter && order.confirmed && order.status === 'presupuesto' ? [{ label: 'Desmarcar aprobación', Icon: RotateCcw, action: () => confirm('Desmarcar aprobación', () => run(() => confirmOrder(id, false), 'Aprobación desmarcada.')) }] : []),
    ...(own && (isAdmin || currentUser.role === 'tecnico') && ['en_revision', 'en_reparacion'].includes(order.status) ? [{ label: 'Necesito repuestos', Icon: Package, action: () => setWindowName('solicitarRepuestos') }] : []),
    ...(own && (isAdmin || currentUser.role === 'tecnico') && order.status === 'terminado' && allowedTransitions(order).includes('en_reparacion') ? [{ label: 'Volver a reparación', Icon: Wrench, action: () => confirm('Volver a reparación', () => status('en_reparacion')) }] : []),
    ...(counter && finished ? [{ label: 'Reimprimir constancia', Icon: Printer, action: printPickup }, { label: 'Reingresar por garantía', Icon: RotateCcw, action: () => confirm('Reingresar por garantía', () => status('recibido')) }] : []),
    ...(isAdmin ? [{ label: 'Eliminar', Icon: Trash2, action: () => confirm('Mover orden a la papelera', () => run(() => deleteOrder(id), 'Orden eliminada.', () => navigate('/ordenes')), true) }] : []),
  ]
  let technicalAction
  if (technicianView) {
    const canTake = !order.assignedTo || own
    if (['admin', 'tecnico'].includes(currentUser.role) && canTake && (order.status === 'recibido' || order.status === 'presupuesto' && order.confirmed)) technicalAction = { label: order.diagnosisType === 'revision' && order.status === 'recibido' ? 'Iniciar revisión' : 'Iniciar reparación', next: order.diagnosisType === 'revision' && order.status === 'recibido' ? 'en_revision' : 'en_reparacion' }
    if (own && order.status === 'en_revision') technicalAction = order.fix?.trim() ? { label: 'Enviar a recepción', next: 'presupuesto' } : { label: 'Registrar diagnóstico', work: true }
    if (own && order.status === 'en_reparacion') technicalAction = { label: 'Finalizar reparación', next: 'terminado' }
    if (own && order.status === 'falta_repuestos') technicalAction = { label: 'Retomar reparación', next: 'en_reparacion' }
    if (technicalAction?.next === 'en_reparacion') technicalAction.disabled = !allowedTransitions(order).includes('en_reparacion')
  }
  const advanceWork = () => {
    if (!technicalAction) return
    if (technicalAction.work) { startWorkEdit(); return }
    const assignedTo = order.assignedTo || (currentUser.role === 'tecnico' ? currentUser.id : draft.technician)
    if (!assignedTo) { setWindowName('tomar'); return }
    const apply = () => status(technicalAction.next, order.assignedTo ? {} : { assignedTo }, () => {
      patchDraft({ technician: undefined }); close()
      if (['en_revision', 'en_reparacion'].includes(technicalAction.next) && window.matchMedia('(max-width:1365px)').matches) requestAnimationFrame(() => {
        window.scrollTo({ top: 0, behavior: 'instant' })
        document.querySelector('.ws-sheet')?.scrollTo({ top: 0, behavior: 'instant' })
      })
    })
    if (windowName === 'tomar') return apply()
    confirm(technicalAction.label, apply)
  }
  const notes = order.notesLog || []
  const parts = (order.sparePartsLog || []).filter(part => !part.archived)
  const workEvent = [...(order.history || [])].reverse().find((entry) => entry.note?.startsWith('Arreglo:'))
  const workAuthor = workEvent?.byName || (!order.isLegacy && order.diagnosisType === 'visible' && order.fix ? order.receivedByName : null)
  const workRole = workEvent?.user?.role || (!workEvent ? order.received?.role : null)
  const footer = <>{!technicianView && <section className="ws-finance" aria-label="Importes">{order.isLegacy ? <p>Saldo pendiente <strong>{formatMoney(bill.balance)}</strong></p> : <><p>{order.rejectedCharge != null ? 'Importe de retiro' : 'Presupuesto'} <strong>{bill.total || order.rejectedCharge === 0 ? formatMoney(bill.total) : 'a definir'}</strong></p><p>Seña <strong>{formatMoney(order.advance)}</strong> · {(order.price || order.rejectedCharge != null) && bill.credit ? 'Saldo a favor' : 'Saldo'} <strong>{bill.total || order.rejectedCharge === 0 ? formatMoney(Math.abs(bill.balance)) : '—'}</strong></p>{order.rejectedCharge != null && <p>Presupuesto rechazado <strong>{formatMoney(order.price)}</strong></p>}</>}</section>}{technicianView ? technicalAction ? <button className="ws-button primary" disabled={busy || technicalAction.disabled} onClick={advanceWork}>{technicalAction.label}</button> : <p>{finished ? 'Equipo entregado' : order.status === 'presupuesto' ? order.confirmed ? 'Presupuesto aprobado' : order.price > 0 ? order.notified || order.noContact ? 'Pendiente de aprobación' : 'Presupuesto listo para avisar' : 'Pendiente de presupuesto' : 'Sin acciones pendientes'}</p> : counter && task ? <button className="ws-button primary" disabled={busy} onClick={() => task === 'externos' && !registeringReturn && !pendingExternal ? status('en_tercero') : openTask()}>{returnedExternal ? 'Elegir siguiente paso' : pendingExternal ? 'Asignar técnico externo' : registeringReturn ? 'Registrar regreso' : task === 'externos' && order.status === 'presupuesto' ? 'Enviar a externo' : taskTitles[task]}</button> : <p>Sin pendientes de recepción</p>}</>

  const sheet = <OrderSheet order={order} customer={customer} technical={technicianView} onBack={onBack || (() => navigate(-1))} footer={footer} tools={<>
    <button onClick={() => setWindowName('notas')}><StickyNote size={18} aria-hidden="true" />Notas <span className="ws-tool-count">{notes.length}</span></button>
    <button data-order-tool="photos" onClick={() => setWindowName('fotos')}><Camera size={18} aria-hidden="true" />Fotos <span className="ws-tool-count">{order.photoCount ?? 0}</span></button>
    <button onClick={() => setWindowName('repuestos')}><Package size={18} aria-hidden="true" />Repuestos <span className="ws-tool-count">{parts.length}</span></button>
    <button onClick={() => setWindowName('historial')}><History size={18} aria-hidden="true" />Historial <span className="ws-tool-count">{order.history?.length || 0}</span></button>
    {counter && <OrderActionsMenu>{menu.map(({ label, Icon, action }) => <button key={label} role="menuitem" disabled={busy} onClick={action}><Icon size={16} />{label}</button>)}</OrderActionsMenu>}
  </>}>
    <section><h3 className="ws-fact-label"><ClipboardList size={14} aria-hidden="true" />Notas generales</h3><p className="ws-read-value">{order.issue || 'Sin notas generales'}</p></section>
    <section className="ws-work"><div className="ws-section-heading"><h3>{order.isLegacy && !order.repairedBy ? 'Trabajo anterior' : order.rejectedCharge != null ? 'Trabajo propuesto · sin realizar' : ['terminado', 'entregado'].includes(order.status) ? 'Trabajo realizado' : 'Trabajo a realizar'}</h3>{(own || counter && (returnedExternal || order.isLegacy && order.status === 'terminado')) && !workLocked && !finished && order.status !== 'presupuesto_rechazado' && <button className="ws-button ws-edit-work" onClick={startWorkEdit}><Pencil size={14} /> Editar</button>}</div>
      <p className="ws-read-value">{order.fix || (order.isLegacy ? 'Trabajo anterior no informado' : 'Trabajo por definir')}</p>
      {workAuthor && <p className="ws-work-origin">{order.isLegacy ? 'Registrado por' : 'Por'} {workAuthor}{workRole && ` · ${ROLE_LABEL[workRole]}`}</p>}
      {(order.status === 'falta_repuestos' || hasPendingParts(order)) && <p className="ws-read-value">{parts.filter((part) => partProgress(part).pending > 0).map((part) => `${part.name} (${partProgress(part).pending} pendientes de entrega)`).join(' · ') || (parts.length ? 'Repuestos entregados al técnico · Podés retomar la reparación' : 'Falta definir los repuestos necesarios')}</p>}
      {!counter && menu.length > 0 && <div className="ws-buttons ws-technical-actions">{menu.map(({ label, Icon, action }) => <button key={label} type="button" className="ws-button" disabled={busy} onClick={action}><Icon size={16} />{label}</button>)}</div>}
    </section>
    {order.technicianNotes && !notes.some((note) => note.text === order.technicianNotes) && <section><h3>Notas del técnico</h3><p className="ws-read-value">{order.technicianNotes}</p></section>}
  </OrderSheet>
  return <>{hiddenSheet ? null : embedded ? sheet : <div className="ws-standalone">{sheet}</div>}
    {windowName === 'fotos' && <OrderPhotosModal key={order.id} order={order} currentUser={currentUser} onClose={close} />}
    <PrintOrderPanel open={printOpen} order={order} onClose={() => setPrintOpen(false)} />
    {windowName === 'orden' && <OrderForm open order={order} customer={customer} onClose={close} onUpdated={(updated) => { if (updated) setLocalOrder(updated); setAskReprint(true) }} />}
    <ConfirmModal open={askReprint} onClose={() => setAskReprint(false)} title="Volver a imprimir" message="La edición quedó guardada. ¿Querés imprimir nuevamente la orden y la etiqueta?" confirmLabel="Imprimir todo" cancelLabel="Ahora no" onConfirm={() => run(() => printOrderServer(id), null, (result) => {
      setAskReprint(false)
      notify(result.labelError ? { type: 'error', text: `Orden enviada. No se pudo imprimir la etiqueta: ${result.labelError}. Reintentá solo la etiqueta desde Acciones.` } : { type: 'success', text: 'Orden y etiqueta enviadas a la cola de impresión.' })
    })} />
    <Modal open={windowName === 'trabajo' && !!draft.work} onClose={() => { if (!busy) close() }} title={order.status === 'en_revision' ? 'Diagnóstico y trabajo' : 'Editar trabajo'} maxWidth="max-w-2xl">{draft.work && <form className="ws-form ws-work-editor" onSubmit={saveWork}>
      {draft.work.base !== order.fix && <div className="ws-conflict"><p>Trabajo actual: {order.fix || 'Trabajo por definir'}</p><button type="button" className="ws-button" disabled={busy} onClick={() => { patchDraft({ work: { ...draft.work, base: order.fix } }); workInput.current?.focus() }}>Conservar mi edición</button></div>}
      <fieldset ref={workInput} tabIndex={-1} disabled={busy}><legend>Trabajo a realizar</legend><WorkPicker options={catalogLists.fixes.length ? catalogLists.fixes : COMMON_FIXES} selected={draft.work.value.split(',').map((value) => value.trim()).filter(Boolean)} onChange={(values) => patchDraft({ work: { ...draft.work, value: values.join(', ') } })} /></fieldset>
      <label>Notas del diagnóstico (opcional)<textarea value={draft.work.note || ''} disabled={busy} onChange={(event) => patchDraft({ work: { ...draft.work, note: event.target.value } })} placeholder="Observaciones de la revisión…" /></label>
      <div className="ws-buttons"><button type="button" className="ws-button" disabled={busy} onClick={close}>Cerrar</button><button type="submit" className="ws-button primary" disabled={busy}><Save size={16} />{busy ? 'Guardando…' : 'Guardar'}</button></div>
    </form>}</Modal>
    <NotesModal open={windowName === 'notas'} onClose={close} notesLog={notes} isAssignedTech={own && !finished} currentUser={currentUser} draft={draft.notes} onDraftChange={(value) => patchDraft({ notes: value })} onSave={(text) => run(() => updateOrder(id, { note: text }), 'Nota guardada.')} onEdit={(noteId, text) => run(() => editNote(id, noteId, text))} onDelete={(noteId) => run(() => deleteNote(id, noteId))} />
    {windowName === 'solicitarRepuestos' && <PartsRequestModal open onClose={close} order={order} draft={draft.partsRequest} onDraftChange={value => patchDraft({ partsRequest: value })} />}
    <PickupModal open={!!pickup} onClose={() => setPickup(null)} order={order}  draft={draft.pickup} onDraftChange={(value) => patchDraft({ pickup: value })} onConfirm={(fields) => status('entregado', { ...(pickup?.early ? { retiro: true } : {}), pickup: fields }, () => patchDraft({ pickup: undefined, task: undefined }))} />
    <ConfirmModal open={!!confirmation} onClose={() => setConfirmation(null)} title={confirmation?.title} message={confirmation?.message || '¿Confirmar esta acción?'} onConfirm={confirmation?.operation} danger={confirmation?.danger} />
    <Modal open={windowName === 'historial'} onClose={close} title={`Historial · ${order.orderNumber}`}><ol className="ws-history">{[...(order.history || [])].reverse().map((entry, index) => <li key={entry.id || index}><p>{ORDER_STATUS_LABEL[entry.status]}</p><small>{entry.byName} · {formatDateTime(entry.at)}</small>{entry.note && <p>{entry.note}</p>}</li>)}</ol></Modal>
    <Modal open={['tecnico', 'tomar'].includes(windowName)} onClose={close} title={windowName === 'tomar' ? 'Iniciar trabajo' : order.assignedTo ? 'Reasignar técnico' : 'Asignar técnico'}><form className="ws-form" onSubmit={(event) => { event.preventDefault(); if (windowName === 'tomar') advanceWork(); else run(() => assignTechnician(id, draft.technician || null), 'Técnico asignado.', () => { patchDraft({ technician: undefined }); close() }) }}><label>Técnico<select disabled={busy} value={draft.technician ?? order.assignedTo ?? ''} onChange={(event) => patchDraft({ technician: event.target.value })}><option value="">Sin técnico</option>{technicians.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><div className="ws-buttons"><button type="button" className="ws-button" disabled={busy} onClick={close}>Cancelar</button><button className="ws-button primary" disabled={busy || windowName === 'tomar' && !draft.technician}>{busy ? 'Guardando…' : windowName === 'tomar' ? 'Iniciar' : 'Guardar'}</button></div></form></Modal>
    <Modal open={['presupuestar', 'precio', 'reabrir', 'avisar', 'respuesta', 'simples', 'externos'].includes(windowName)} onClose={close} title={`${windowName === 'externos' && returnedExternal ? 'Elegir siguiente paso' : windowName === 'externos' && pendingExternal ? 'Asignar técnico externo' : windowName === 'reabrir' ? 'Reabrir presupuesto' : taskTitles[windowName] || (order.isLegacy ? 'Saldo pendiente' : 'Presupuesto')} · ${order.orderNumber}`}><form className="ws-form" onSubmit={completeTask}>
      {['presupuestar', 'precio', 'reabrir', 'respuesta', 'externos'].includes(windowName) && (taskDraft.basePrice !== order.price || taskDraft.baseFix !== order.fix) && <div className="ws-conflict"><p>La orden cambió. Presupuesto actual: {formatMoney(order.price)}. Trabajo actual: {order.fix || 'Sin definir'}. Cerrá y volvé a abrir esta ventana para revisar los datos actualizados.</p></div>}
      {['presupuestar', 'precio', 'reabrir'].includes(windowName) && <label>{order.isLegacy ? 'Saldo pendiente ($)' : 'Presupuesto ($)'}<MoneyInput ref={priceInput} required min={windowName === 'presupuestar' ? '0.01' : '0'} value={taskDraft.price ?? ''} onChange={(price) => setTask({ price })} /></label>}
      {!order.isLegacy && (windowName === 'reabrir' || windowName === 'presupuestar' && order.status === 'presupuesto' || windowName === 'respuesta' && taskDraft.response === 'approve') && <label>Después de aprobar<select value={taskDraft.budgetDestination} onChange={event => setTask({ budgetDestination: event.target.value })}><option value="taller">Continuar en el taller</option><option value="externo">Enviar a técnico externo</option>{(order.budgetDestination === 'retiro' || windowName === 'reabrir') && <option value="retiro">Dejar listo (reparación terminada)</option>}</select></label>}
      {windowName === 'reabrir' && <p>Volverá a presupuesto. El aviso y la aprobación anteriores quedarán sin efecto.</p>}
      {windowName === 'avisar' && <><p>{order.status === 'terminado' ? 'Equipo listo para retirar' : 'Presupuesto'} · {formatMoney(bill.total)}</p><p>{customer?.phone || 'Sin teléfono registrado'}</p></>}
      {windowName === 'respuesta' && <>{order.noContact && <p>Sin medio de comunicación · respuesta en el local</p>}<label>Respuesta<select value={taskDraft.response || 'approve'} onChange={(event) => setTask({ response: event.target.value })}><option value="approve">Aprobó el presupuesto</option><option value="reject">Rechazó el presupuesto</option></select></label>{taskDraft.response === 'reject' && <label>Importe de retiro ($)<MoneyInput required value={taskDraft.charge ?? ''} onChange={(charge) => setTask({ charge })} /></label>}</>}
      {windowName === 'externos' && returnedExternal && <><p>Regreso de {order.externalTech || 'servicio externo'}</p><fieldset disabled={busy}><ExternalReturnFields draft={taskDraft} onChange={setTask} fixes={catalogLists.fixes.length ? catalogLists.fixes : COMMON_FIXES} /></fieldset></>}
      {windowName === 'externos' && !registeringReturn && <><label>Técnico externo<select required value={taskDraft.external || ''} onChange={(event) => setTask({ external: event.target.value })}><option value="">Seleccionar…</option>{catalogLists.externalTechnicians.map((name) => <option key={name}>{name}</option>)}</select></label>{order.status === 'presupuesto' && order.confirmed && <p>Presupuesto aprobado: {formatMoney(order.price)}. Confirmá el envío cuando el equipo salga.</p>}{!order.confirmed && !order.price && <p>Envío para revisión y presupuesto. La reparación requiere la aprobación del cliente.</p>}{!catalogLists.externalTechnicians.length && <p className="sc-secondary">No hay técnicos externos configurados. Un administrador puede cargarlos en Ajustes → Técnicos externos.</p>}</>}
      {windowName === 'simples' && <p>Presupuesto {formatMoney(order.price)} · Seña {formatMoney(order.advance)}</p>}
      <div className="ws-buttons"><button type="button" className="ws-button" disabled={busy} onClick={close}>Cerrar</button><button className="ws-button primary" disabled={busy || windowName === 'externos' && returnedExternal && (!taskDraft.returnChoice || taskDraft.returnChoice === 'pickup' && taskDraft.returnResult === null)}><Check size={16} />{['presupuestar', 'precio', 'reabrir'].includes(windowName) ? order.isLegacy ? 'Guardar saldo pendiente' : 'Guardar presupuesto' : windowName === 'avisar' ? 'Registrar aviso' : windowName === 'externos' ? returnedExternal ? 'Guardar siguiente paso' : 'Confirmar envío' : windowName === 'simples' ? 'Finalizar servicio' : 'Guardar respuesta'}</button></div>
    </form></Modal>
    <Modal open={['repuestosGestion', 'repuestos'].includes(windowName)} onClose={close} title={`Repuestos · ${order.orderNumber}`}><div className="ws-form"><PartsList order={order} parts={order.sparePartsLog || []} />{own && ['en_revision', 'en_reparacion', 'falta_repuestos'].includes(order.status) && <button className="ws-button primary" onClick={() => setWindowName('solicitarRepuestos')}>Necesito repuestos</button>}</div></Modal>
  </>
}
