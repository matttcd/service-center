// ============================================
// Contexto global de datos (obtenidos de la API)
// ============================================
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../utils/api.js'
import { useAuth } from './AuthContext.jsx'
import { loadSession } from '../utils/storage.js'
import { todayISO, toTime } from '../utils/helpers.js'
import { createRefreshQueue } from '../utils/refreshQueue.js'
import { businessDate } from '../../shared/dates.js'
import { orderQuery } from '../utils/orderQuery.js'

const DataContext = createContext(null)

const ACTIVIDAD_PAGE_SIZE = 50

export function DataProvider({ children }) {
  const { currentUser, logout, updateSession } = useAuth()
  const [data, setData] = useState({
    customers: [],
    orders: [],
    users: [],
    technicians: [],
    config: null,
    catalog: { brands: [], models: [] },
  })
  const [actividad, setActividad] = useState([])
  const [actividadHasMore, setActividadHasMore] = useState(false)
  const [actividadError, setActividadError] = useState('')
  const [adminMetrics, setAdminMetrics] = useState(null)
  const [adminMetricsError, setAdminMetricsError] = useState('')
  const metricsRequests = useRef(0)
  const canViewMetrics = currentUser?.role === 'admin' || currentUser?.role === 'recepcion'
  const [loading, setLoading] = useState(true)
  const [dataError, setDataError] = useState('')
  const [ordersRevision, setOrdersRevision] = useState(0)
  const [ordersPage, setOrdersPage] = useState({ orders: [], total: 0 })
  const [ordersLoading, setOrdersLoading] = useState(false)
  const pageCache = useRef(new Map())
  const pageRequests = useRef(0)
  const cacheSession = useRef(null)
  const cacheRevision = useRef(0)
  const hasLoaded = useRef(false)
  const today = todayISO()

  const refreshSequence = useRef(0)
  const invalidateRefresh = useCallback(() => { refreshSequence.current++ }, [])

  const doRefresh = useCallback(async ({ silent = false, saved = false } = {}) => {
    let syncError = ''
    const requestToken = loadSession()?.token
    const sequence = ++refreshSequence.current
    if (!silent && !hasLoaded.current) setLoading(true)
    const bootstrap = async () => {
      try { return await api('/bootstrap') }
      catch (error) {
        if (error.code !== 'DATABASE_UNAVAILABLE') throw error
        // Retry the read once; never repeat the mutation that saved a photo.
        await new Promise(resolve => setTimeout(resolve, 1000))
        if (requestToken !== loadSession()?.token || sequence !== refreshSequence.current) throw error
        return api('/bootstrap')
      }
    }
    try {
      const [res, act] = await Promise.all([
        bootstrap(),
        api(`/actividad?page=1&limit=${ACTIVIDAD_PAGE_SIZE}`).catch(() => null),
      ])
      if (requestToken !== loadSession()?.token || sequence !== refreshSequence.current) return
      setDataError('')
      hasLoaded.current = true
      cacheRevision.current++
      setData({
        customers: res.customers || [],
        orders: res.orders || [],
        users: res.users || [],
        technicians: res.technicians || [],
        config: res.config || null,
        catalog: res.catalog || { brands: [], models: [] },
      })
      if (act) {
        // Si ya se cargaron más páginas, no pisarlas: solo la primera se recarga.
        setActividad((prev) => (prev.length > ACTIVIDAD_PAGE_SIZE ? prev : act.logs || []))
        setActividadHasMore((act.page || 1) < (act.pages || 1))
        setActividadError('')
      } else {
        setActividadError('No se pudieron cargar los movimientos.')
      }
    } catch (err) {
      if (requestToken !== loadSession()?.token || sequence !== refreshSequence.current) return
      if (err.status === 401) logout()
      else if (err.code !== 'PASSWORD_CHANGE_REQUIRED') {
        syncError = err.message
        setDataError(saved ? '' : err.message)
      }
    } finally {
      if (requestToken === loadSession()?.token && sequence === refreshSequence.current) setLoading(false)
    }
    // Avisa a la vista de órdenes para que reconsulte su página paginada.
    setOrdersRevision((v) => v + 1)
    return { syncError }
  }, [logout])

  // Debounce: una mutación y el evento SSE disparan refresh casi al mismo
  // tiempo; colapsamos ambos en una sola descarga de bootstrap. En la carga inicial
  // pasamos immediate: true para no retrasar la interfaz innecesariamente.
  const refreshQueue = useMemo(() => createRefreshQueue(doRefresh), [doRefresh])
  const refresh = useCallback((opts = {}) => refreshQueue.schedule(opts), [refreshQueue])

  const loadAdminMetrics = useCallback(async () => {
    if (!canViewMetrics || currentUser?.mustChangePassword) return
    const token = loadSession()?.token
    const request = ++metricsRequests.current
    try {
      const m = await api('/metrics')
      if (token !== loadSession()?.token || request !== metricsRequests.current) return
      setAdminMetrics(m)
      setAdminMetricsError('')
    } catch (err) {
      if (token !== loadSession()?.token || request !== metricsRequests.current) return
      setAdminMetricsError(err.status === 403 ? 'Necesitás rol de administrador o recepción.' : 'No se pudieron cargar las métricas.')
    }
  }, [canViewMetrics, currentUser?.mustChangePassword])

  useEffect(() => {
    metricsRequests.current++
    setAdminMetrics(null)
    setAdminMetricsError('')
    hasLoaded.current = false
    pageCache.current.clear()
    cacheRevision.current++
    cacheSession.current = loadSession()?.token || null
    pageRequests.current++
    setOrdersPage({ orders: [], total: 0 })
    if (currentUser?.mustChangePassword) {
      setLoading(false)
      return
    }
    if (!currentUser) {
      setData({ customers: [], orders: [], users: [], technicians: [], config: null, catalog: { brands: [], models: [] } })
      setActividad([])
      setActividadError('')
      setLoading(false)
      setDataError('')
      return
    }
    refresh({ immediate: true })
    if (canViewMetrics) loadAdminMetrics()

    // Canal de tiempo real: recibe avisos cuando algo cambió y recarga en silencio.
    const token = loadSession()?.token
    if (!token) return
    let es
    let connected = false
    const connect = () => {
      const session = loadSession()
      if (!session || session.user.id !== currentUser.id || session.user.role !== currentUser.role) return
      es = new EventSource(`/api/events?token=${encodeURIComponent(session.token)}`)
      es.addEventListener('connected', () => {
        refresh({ silent: true })
        if (connected && canViewMetrics) loadAdminMetrics()
        connected = true
      })
      es.addEventListener('data-changed', () => {
        refresh({ silent: true })
        if (canViewMetrics) loadAdminMetrics()
      })
      es.onerror = () => {
        // Un error tras conectar puede indicar una sesión expirada.
        if (connected) refresh({ silent: true })
      }
    }
    connect()
    // Reconnect without a page reload or a blocking initial load, both of
    // which would unmount the gallery and discard the selected camera file.
    const hidePage = () => es?.close()
    const showPage = event => { if (event.persisted) { es?.close(); connect() } }
    window.addEventListener('pagehide', hidePage)
    window.addEventListener('pageshow', showPage)
    return () => {
      es?.close()
      window.removeEventListener('pagehide', hidePage)
      window.removeEventListener('pageshow', showPage)
      refreshQueue.cancel()
      invalidateRefresh()
    }
  }, [currentUser, canViewMetrics, refresh, refreshQueue, loadAdminMetrics, invalidateRefresh])

  // Ejecuta una mutación y refresca en silencio. Si el refresh falla no se
  // reporta como error: la mutación ya se aplicó (el SSE la sincroniza).
  const run = async (promise, { background = false } = {}) => {
    const session = loadSession()?.token
    let result
    try { result = await promise } catch (err) { return { error: err.message, status: err.status } }
    if (session !== loadSession()?.token) return { error: 'La sesión cambió.' }
    if (result?.user?.id === currentUser?.id) updateSession(result.user)
    invalidateRefresh()
    if (result?.order) setData((previous) => ({ ...previous, orders: [...previous.orders.filter((order) => order.id !== result.order.id), result.order] }))
    if (result?.customer) setData((previous) => ({ ...previous, customers: [...previous.customers.filter((customer) => customer.id !== result.customer.id), result.customer] }))
    if (result?.user) setData((previous) => ({ ...previous,
      users: [...previous.users.filter((user) => user.id !== result.user.id), result.user],
      technicians: [...previous.technicians.filter((user) => user.id !== result.user.id), ...(result.user.active && result.user.role === 'tecnico' ? [result.user] : [])],
    }))
    cacheRevision.current++
    // Un fallo de sincronización no convierte un guardado confirmado en fallido.
    const synchronizationRequest = refresh({ silent: true, saved: true }).catch((error) => ({ syncError: error.message }))
    // La orden devuelta ya confirma el guardado; no bloquear la ficha por la recarga global.
    const synchronization = background || result?.order ? undefined : await synchronizationRequest
    return { ...result, error: null, syncError: synchronization?.syncError }
  }

  // Carga la vista paginada de órdenes (histórico) desde el servidor,
  // en lugar de traer todo el dataset en cada bootstrap.
  const loadOrders = useCallback(async (filters = {}) => {
    const params = orderQuery(filters)
    const session = loadSession()?.token
    const request = ++pageRequests.current
    const revision = cacheRevision.current
    setOrdersLoading(true)
    try {
      const res = await api(`/orders?${params.toString()}`)
      const page = { orders: res.orders || [], total: res.total || 0 }
      if (session !== loadSession()?.token) throw new Error('La sesión cambió.')
      if (revision === cacheRevision.current) pageCache.current.set(params.toString(), page)
      if (pageCache.current.size > 20) pageCache.current.delete(pageCache.current.keys().next().value)
      if (request === pageRequests.current) setOrdersPage(page)
      return page
    } catch (err) {
      if (err.status === 401 && session === loadSession()?.token) logout()
      throw err
    } finally {
      if (request === pageRequests.current) setOrdersLoading(false)
    }
  }, [logout])
  const getCachedOrders = useCallback((filters) => cacheSession.current === loadSession()?.token ? pageCache.current.get(orderQuery(filters).toString()) || null : null, [])

  // ---------- Clientes ----------
  const addCustomer = (fields) => run(api('/customers', { method: 'POST', body: fields }), { background: true })
  const updateCustomer = (id, fields) =>
    run(api(`/customers/${id}`, { method: 'PUT', body: fields }))
  const deleteCustomer = (id) => run(api(`/customers/${id}`, { method: 'DELETE' }))

  // ---------- Catálogo ----------
  const addCatalogBrand = async (name) => {
    try {
      const res = await api('/catalog/brands', { method: 'POST', body: { name } })
      await refresh({ silent: true })
      return { error: null, brand: res.brand }
    } catch (err) {
      return { error: err.message }
    }
  }
  const addCatalogModel = async (brand, name, deviceType) => {
    try {
      const res = await api('/catalog/models', { method: 'POST', body: { brand, name, deviceType } })
      await refresh({ silent: true })
      return { error: null, model: res.model }
    } catch (err) {
      return { error: err.message }
    }
  }

  // ---------- Órdenes ----------
  const addOrder = (fields) => run(api('/orders', { method: 'POST', body: fields }), { background: true })

  const deleteOrder = (id) => run(api(`/orders/${id}`, { method: 'DELETE' }))

  // Cambia el estado de una orden.
  const setOrderStatus = (orderId, status, extras = {}) => run(api(`/orders/${orderId}/status`, { method: 'POST', body: { status, ...extras } }))

  // Actualiza notas / presupuesto del técnico.
  const updateOrder = (orderId, fields) =>
    run(api(`/orders/${orderId}`, { method: 'PUT', body: fields }))
  const registerExternalReturn = (orderId, fields) => run(api(`/orders/${orderId}/external-return`, { method: 'POST', body: fields }))
  const requestParts = (orderId, body) => run(api(`/orders/${orderId}/parts/request`, { method: 'POST', body }))
  const movePart = (orderId, partId, body) => run(api(`/orders/${orderId}/parts/${partId}/movements`, { method: 'POST', body }))
  const handoffParts = (orderId, body) => run(api(`/orders/${orderId}/parts/handoff`, { method: 'POST', body }))
  const updatePart = (orderId, partId, body) => run(api(`/orders/${orderId}/parts/${partId}`, { method: 'PUT', body }))
  const removePart = (orderId, partId, expected) => run(api(`/orders/${orderId}/parts/${partId}`, { method: 'DELETE', body: { expected } }))

  // Editar una nota existente en notesLog.
  const editNote = (orderId, noteId, text) =>
    updateOrder(orderId, { editNote: { id: noteId, text } })

  // Eliminar una nota existente de notesLog.
  const deleteNote = (orderId, noteId) =>
    updateOrder(orderId, { deleteNote: { id: noteId } })

  // Agregar un repuesto faltante.
  const addSparePart = (orderId, name, quantity) =>
    updateOrder(orderId, { addSparePart: { name, quantity } })

  // Editar un repuesto existente.
  const editSparePart = (orderId, partId, data) =>
    updateOrder(orderId, { editSparePart: { id: partId, ...data } })

  // Eliminar un repuesto existente.
  const deleteSparePart = (orderId, partId) =>
    updateOrder(orderId, { deleteSparePart: { id: partId } })

  // Marca / desmarca "cliente avisado".
  const toggleNotified = (orderId, notified, fields = {}) => run(api(`/orders/${orderId}/notified`, { method: 'POST', body: { ...fields, notified } }))

  // Marca / desmarca confirmación del cliente sobre el arreglo.
  const confirmOrder = (orderId, confirmed, fields = {}) => run(api(`/orders/${orderId}/confirm`, { method: 'POST', body: { ...fields, confirmed } }))

  // Asigna el técnico encargado de una orden.
  const assignTechnician = (orderId, userId) => run(api(`/orders/${orderId}/assign`, { method: 'POST', body: { userId } }))

  // Imprime la etiqueta ZPL del equipo.
  const printLabel = async (orderId) => {
    try {
      const res = await api(`/orders/${orderId}/label`, { method: 'POST' })
      return { error: res.ok ? null : res.error }
    } catch (err) {
      return { error: err.message }
    }
  }

  // ---------- Actividad ----------
  const loadMoreActividad = async () => {
    const nextPage = Math.floor(actividad.length / ACTIVIDAD_PAGE_SIZE) + 1
    try {
      const act = await api(`/actividad?page=${nextPage}&limit=${ACTIVIDAD_PAGE_SIZE}`)
      setActividad((prev) => [...prev, ...(act.logs || [])])
      setActividadHasMore((act.page || 1) < (act.pages || 1))
    } catch {
      // Silencioso: el usuario puede reintentar con "Ver más".
    }
  }

  // ---------- Usuarios ----------
  const addUser = (fields) => run(api('/users', { method: 'POST', body: fields }), { background: true })
  const updateUser = async (id, fields) => {
    const request = api(`/users/${id}`, { method: 'PUT', body: fields })
    if (id !== currentUser?.id || !fields.password) return run(request, { background: true })
    try {
      const result = await request
      logout()
      return { ...result, error: null, reauthenticate: true }
    } catch (error) { return { error: error.message } }
  }
  const toggleUserActive = (id) => run(api(`/users/${id}/toggle`, { method: 'POST' }))

  // ---------- Configuración ----------
  const saveConfig = async (fields) => run(api('/config', { method: 'POST', body: fields }))

  // Guarda las listas editables (accesorios / condiciones / arreglos).
  const saveCatalogLists = async (lists) => run(api('/catalog/lists', { method: 'PUT', body: lists }))

  // ---------- Derivados / listas por estado ----------
  const derived = useMemo(() => {
    const byStatus = (s) => data.orders.filter((o) => o.status === s)

    const byLastActivity = (list) =>
      [...list].sort((a, b) => {
        const last = (o) => o.history?.[o.history.length - 1]?.at || o.createdAt
        return toTime(last(b)) - toTime(last(a))
      })

    return {
      readyOrders: byLastActivity(byStatus('terminado').filter((o) => o.notified)),
      externosOrders: byLastActivity(byStatus('en_tercero')),
      pendingBudgetOrders: byLastActivity(
        byStatus('presupuesto').filter((o) => o.price && o.notified && !o.confirmed),
      ),
      porAvisarOrders: byLastActivity(
        data.orders.filter(
          (o) => !o.notified && (
            (o.status === 'presupuesto' && o.price) ||
            o.status === 'terminado'
          ),
        ),
      ),
      faltaRepuestosOrders: byLastActivity(byStatus('falta_repuestos')),
      presupuestoSinPrecioOrders: byLastActivity(
        byStatus('presupuesto').filter((o) => !o.price),
      ),
      ingresaronHoyOrders: data.orders.filter(
        (o) => businessDate(o.createdAt) === today,
      ),
    }
  }, [data.orders, today])

  const value = {
    loading,
    dataError,
    today,
    refresh,
    customers: data.customers,
    orders: data.orders,
    ordersPage: ordersPage.orders,
    ordersTotal: ordersPage.total,
    ordersLoading,
    loadOrders,
    getCachedOrders,
    ordersRevision,
    users: data.users,
    technicians: data.technicians,
    config: data.config,
    catalog: data.catalog,
    catalogLists: {
      accessories: data.catalog?.accessories || [],
      conditions: data.catalog?.conditions || [],
      fixes: data.catalog?.fixes || [],
      parts: data.catalog?.parts || [],
      terms: data.catalog?.terms || [],
      externalTechnicians: data.catalog?.externalTechnicians || [],
    },
    actividad,
    actividadHasMore,
    actividadError,
    adminMetrics,
    adminMetricsError,
    loadAdminMetrics,
    ...derived,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    addCatalogBrand,
    addCatalogModel,
    addOrder,
    deleteOrder,
    setOrderStatus,
    updateOrder,
    registerExternalReturn,
    requestParts,
    movePart,
    handoffParts,
    updatePart,
    removePart,
    editNote,
    deleteNote,
    addSparePart,
    editSparePart,
    deleteSparePart,
    toggleNotified,
    confirmOrder,
    assignTechnician,
    printLabel,
    loadMoreActividad,
    addUser,
    updateUser,
    toggleUserActive,
    saveConfig,
    saveCatalogLists,
  }

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}

export function useData() {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useData debe usarse dentro de <DataProvider>')
  return ctx
}
