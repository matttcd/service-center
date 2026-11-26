import { useOrdersPage } from '../utils/useOrdersPage.js'
import { useWorkspaceState } from '../context/workspace.js'
import { orderAmounts } from '../../shared/order-workspace.js'
// ============================================
// Orders: listado de órdenes de servicio en tabla
// (estilo planilla, con ordenamiento, filtros y paginación)
// ============================================
import { useNotify } from '../context/notifications.js'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Printer, Search, ArrowUp, ArrowDown, ChevronUp, ChevronDown, ChevronsUpDown, X, FileSpreadsheet } from 'lucide-react'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import Card from '../components/Card.jsx'
import PageHeading from '../components/PageHeading.jsx'
import LoadingSpinner from '../components/LoadingSpinner.jsx'
import Badge from '../components/Badge.jsx'
import OrderForm from '../components/OrderForm.jsx'
import PrintOrderPanel from '../components/PrintOrderPanel.jsx'
import OrderActionsMenu from '../components/OrderActionsMenu.jsx'
import { ORDER_STATUS_LABEL, orderStatusTone, formatDate, formatMoney, titleCase } from '../utils/helpers.js'
import { DEVICE_TYPES } from '../../shared/fsm.js'
import { csvCell } from '../../shared/csv.js'
import { api } from '../utils/api.js'
import { orderQuery } from '../utils/orderQuery.js'
import './Orders.css'

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100]
const SORT_OPTIONS = [['orderNumber', 'N.º de orden'], ['customerName', 'Cliente'], ['model', 'Equipo'], ['diagnosisType', 'Tipo'], ['price', 'Precio'], ['status', 'Estado'], ['notified', 'Aviso'], ['createdAt', 'Fecha']]

function OrderPrice({ order: o }) {
  return <>{o.isLegacy ? <><span className="block text-xs font-normal">Saldo pendiente</span>{formatMoney(o.price)}</> : o.price ? formatMoney(o.price) : '—'}{o.rejectedCharge != null && <span className="block text-xs font-normal">Retiro {formatMoney(o.rejectedCharge)}</span>}</>
}

function SortableHeader({ col, sortKey, sortDir, onSort, children }) {
  const selected = sortKey === col
  const Icon = selected ? sortDir === 'asc' ? ArrowUp : ArrowDown : ChevronsUpDown
  return <th aria-sort={selected ? sortDir === 'asc' ? 'ascending' : 'descending' : 'none'} className={`group select-none whitespace-nowrap px-3 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500 hover:bg-slate-50 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 ${col === 'price' ? 'text-right' : 'text-left'}`}>
    <button type="button" onClick={() => onSort(col)} className="orders-sort-button">{children}<Icon size={12} className={`ml-1 inline${selected ? '' : ' opacity-40'}`} /></button>
  </th>
}

export default function Orders() {
  const { customers, catalog } = useData()
  const { currentUser } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()


  // Filtros
  const [q, setQ] = useWorkspaceState('orders:q', () => params.get('q') || '')
  const [qInput, setQInput] = useWorkspaceState('orders:qInput', () => params.get('q') || '')
  const [status, setStatus] = useWorkspaceState('orders:status', 'all')
  const [from, setFrom] = useWorkspaceState('orders:from', '')
  const [to, setTo] = useWorkspaceState('orders:to', '')
  const [brand, setBrand] = useWorkspaceState('orders:brand', 'all')
  const [deviceType, setDeviceType] = useWorkspaceState('orders:deviceType', 'all')
  const [onlyNotNotified, setOnlyNotNotified] = useWorkspaceState('orders:onlyNotNotified', false)
  const [onlyNotConfirmed, setOnlyNotConfirmed] = useWorkspaceState('orders:onlyNotConfirmed', false)
  const [filtersOpen, setFiltersOpen] = useWorkspaceState('orders:filtersOpen', false)

  // Ordenamiento
  const [sortKey, setSortKey] = useWorkspaceState('orders:sortKey', 'createdAt')
  const [sortDir, setSortDir] = useWorkspaceState('orders:sortDir', 'desc')

  // Paginación
  const [page, setPage] = useWorkspaceState('orders:page', 1)
  const [pageSize, setPageSize] = useWorkspaceState('orders:pageSize', PAGE_SIZE_OPTIONS[1])
  const [lastQuery, setLastQuery] = useWorkspaceState('orders:urlQuery', null)
  useEffect(() => {
    const query = params.get('q')
    if (query === lastQuery) return
    if (query !== null) { setQ(query); setQInput(query); setPage(1) }
    setLastQuery(query)
  }, [params, lastQuery, setLastQuery, setQ, setQInput, setPage])

  // Búsqueda con debounce para no consultar el servidor en cada tecla.
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300)
    return () => clearTimeout(t)
  }, [qInput, setQ])

  const pageResult = useOrdersPage({ status, q, from, to, brand, deviceType, onlyNotNotified, onlyNotConfirmed, sortKey, sortDir, limit: pageSize, offset: (page - 1) * pageSize })
  const pageData = pageResult.data || { orders: [], total: 0 }

  const [formOpen, setFormOpen] = useState(false)
  const [printing, setPrinting] = useState(null)
  const setNotice = useNotify('success')
  const [exporting, setExporting] = useState(false)
  const canCreate = ['recepcion', 'admin'].includes(currentUser?.role)

  const brands = useMemo(
    () => [...new Set([...(catalog.brands || []).map((brand) => brand.name), ...pageData.orders.map((o) => o.brand)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es-AR')),
    [pageData.orders, catalog.brands],
  )

  const totalPages = Math.max(1, Math.ceil(pageData.total / pageSize))
  const safePage = Math.max(1, Math.min(page, totalPages))
  const paged = pageData.orders

  const hasFilters = q.trim() || status !== 'all' || brand !== 'all' || deviceType !== 'all' || from || to || onlyNotNotified || onlyNotConfirmed
  const activeFilterCount = [status !== 'all', brand !== 'all', deviceType !== 'all', from, to, onlyNotNotified, onlyNotConfirmed].filter(Boolean).length

  const clearFilters = () => {
    setQ('')
    setQInput('')
    setStatus('all')
    setBrand('all')
    setDeviceType('all')
    setFrom('')
    setTo('')
    setOnlyNotNotified(false)
    setOnlyNotConfirmed(false)
    setPage(1)
  }

  const toggleSort = (key) => {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
    setPage(1)
  }

  const customerOf = (o) => customers.find((c) => c.id === o.customerId)

  const onCreated = (order) => {
    setPrinting({ order, customer: customerOf(order) })
  }

  const exportCsv = async () => {
    if (!pageData.total || exporting) return
    setExporting(true)
    try {
      const all = []
      let total = 0
      do {
        const params = orderQuery({ status, q, from, to, brand, deviceType, onlyNotNotified, onlyNotConfirmed, sortKey, sortDir, limit: 1000, offset: all.length })
        const result = await api(`/orders?${params}`)
        total = result.total
        if (total > 100000) throw new Error('Aplicá filtros para exportar hasta 100.000 órdenes por archivo.')
        if (!result.orders.length && all.length < total) throw new Error('El listado cambió durante la exportación. Volvé a intentarlo.')
        all.push(...result.orders)
      } while (all.length < total)
      const headers = ['Nº Orden', 'Fecha', 'Cliente', 'Tipo', 'Marca', 'Modelo', 'Problema', 'Reparación', 'Precio', 'Adelanto', 'Saldo', 'Estado', 'Técnico', 'Importe de retiro', 'Saldo a favor']
      const escape = csvCell
      const rows = all.map((o) => [
        escape(o.orderNumber),
        escape(formatDate(o.createdAt)),
        escape(o.customerName),
        escape(o.deviceType),
        escape(o.brand),
        escape(o.model),
        escape(o.issue),
        escape(o.fix),
        o.price || 0,
        o.advance || 0,
        orderAmounts(o).due,
        escape(ORDER_STATUS_LABEL[o.status] || o.status),
        escape(o.assignedToName || '—'),
        o.rejectedCharge ?? '',
        orderAmounts(o).credit,
      ].join(','))

      const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n')
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `ordenes_${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err) { setNotice({ text: err.message, error: true }) }
    finally { setExporting(false) }
  }

  const inputCls =
    'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white'

  const navBtn =
    'inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'

  return (
    <div className="orders-page space-y-6">
      <PageHeading title="Órdenes de servicio" description={pageResult.data ? `${pageData.total} orden(es)` : pageResult.loading ? '' : 'Listado no disponible'}>
        <div className="orders-heading-actions flex flex-wrap items-center gap-2">
          <div className="orders-mobile-only orders-more-actions">
            <OrderActionsMenu label="Más opciones">
              <button role="menuitem" onClick={exportCsv} disabled={pageData.total === 0 || exporting}><FileSpreadsheet size={16} />{exporting ? 'Exportando…' : 'Exportar CSV'}</button>
              {canCreate && <button role="menuitem" onClick={() => setPrinting({ template: true })}><Printer size={16} />Imprimir plantilla</button>}
            </OrderActionsMenu>
          </div>
          <button
            onClick={exportCsv}
            disabled={pageData.total === 0 || exporting}
            className="orders-desktop-only inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            title="Exportar todas las órdenes que coinciden con los filtros"
          >
            <FileSpreadsheet size={16} className="text-emerald-600 dark:text-emerald-400" />
            {exporting ? 'Exportando…' : 'Exportar CSV'}
          </button>
          {canCreate && (
            <>
              <button className="orders-desktop-only ws-button" onClick={() => setPrinting({ template: true })}><Printer size={16} />Imprimir plantilla</button>
              <button
                onClick={() => setFormOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary-700"
              >
                <Plus size={16} />
                Nueva orden
              </button>
            </>
          )}
        </div>
      </PageHeading>

      {/* Filtros */}
      <Card className="orders-filters p-4">
        <div className="orders-filter-layout">
          {/* Fila 1: búsqueda + selects */}
            <div className="orders-search relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                aria-label="Buscar órdenes"
                value={qInput}
                onChange={(e) => { setQInput(e.target.value); setPage(1) }}
                placeholder="Buscar por N.º, cliente o equipo..."
                className={`${inputCls} pl-9`}
              />
            </div>
            <button type="button" className="orders-filter-toggle orders-mobile-only ws-button" aria-controls="orders-secondary-filters" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(open => !open)}>
              Filtros{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}<ChevronDown size={16} className={filtersOpen ? 'rotate-180' : ''} />
            </button>
          <div id="orders-secondary-filters" className={`orders-secondary-filters${filtersOpen ? ' is-open' : ''}`}>
            <select aria-label="Estado de la orden" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className={inputCls}>
              <option value="all">Todos los estados</option>
              {Object.entries(ORDER_STATUS_LABEL).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
            <select aria-label="Tipo de equipo" value={deviceType} onChange={(e) => { setDeviceType(e.target.value); setPage(1) }} className={inputCls}>
              <option value="all">Todos los tipos</option>
              {DEVICE_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <select aria-label="Marca del equipo" value={brand} onChange={(e) => { setBrand(e.target.value); setPage(1) }} className={inputCls}>
              <option value="all">Todas las marcas</option>
              {brands.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          {/* Fila 2: fechas + filtros rápidos + limpiar */}
          <div className="orders-secondary-row flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="orders-dates flex gap-2">
              <input aria-label="Desde" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1) }} className={inputCls} title="Desde" />
              <input aria-label="Hasta" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1) }} className={inputCls} title="Hasta" />
            </div>
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <button
                aria-pressed={onlyNotNotified}
                onClick={() => { setOnlyNotNotified((v) => !v); setPage(1) }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  onlyNotNotified
                    ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400'
                    : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:bg-slate-800/50'
                }`}
              >
                Sin avisar
              </button>
              <button
                aria-pressed={onlyNotConfirmed}
                onClick={() => { setOnlyNotConfirmed((v) => !v); setPage(1) }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  onlyNotConfirmed
                    ? 'border-primary-300 bg-primary-50 text-primary-700 dark:border-primary-500/30 dark:bg-primary-500/10 dark:text-primary-400'
                    : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:bg-slate-800/50'
                }`}
              >
                Sin confirmar
              </button>
            </div>
            {hasFilters && (
              <button
                onClick={clearFilters}
                className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
              >
                <X size={13} />
                Limpiar
              </button>
            )}
          </div>
          </div>
        </div>
      </Card>

      <div className="orders-mobile-only orders-mobile-sort">
        <label htmlFor="orders-sort-key">Ordenar por</label>
        <select id="orders-sort-key" aria-label="Ordenar por" className={inputCls} value={sortKey} onChange={event => { setSortKey(event.target.value); setPage(1) }}>
          {SORT_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Dirección del orden" className={inputCls} value={sortDir} onChange={event => { setSortDir(event.target.value); setPage(1) }}>
          <option value="asc">Ascendente</option><option value="desc">Descendente</option>
        </select>
      </div>

      {pageResult.error && <div role="alert" className="ws-conflict"><p>{pageResult.error}</p><button className="ws-button" onClick={pageResult.retry}>Reintentar</button></div>}
      {/* Tabla */}
      <Card className="overflow-hidden" aria-busy={pageResult.loading}>
        {!pageResult.data ? pageResult.loading ? <LoadingSpinner label="Cargando órdenes…" /> : <p className="px-5 py-10 text-sm text-slate-400" role="status">No se pudieron cargar los equipos.</p> : paged.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-400">
            No hay órdenes que coincidan con la búsqueda.
          </p>
        ) : (
          <>
          <div className="orders-mobile-only orders-mobile-list">
            {paged.map(o => <Link key={o.id} to={`/ordenes/${o.id}`} data-mobile-order-id={o.id} className="orders-mobile-row">
              <div className="orders-mobile-equipment"><strong>{titleCase(o.brand)} {titleCase(o.model)}</strong><Badge tone={orderStatusTone(o.status)}>{ORDER_STATUS_LABEL[o.status]}</Badge></div>
              <div className="orders-mobile-customer">{titleCase(o.customerName)} · {o.orderNumber}</div>
              <div className="orders-mobile-price"><OrderPrice order={o} /></div>
            </Link>)}
          </div>
          <div className="orders-desktop-only overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/60">
                  {SORT_OPTIONS.map(([key, label]) => <SortableHeader key={key} col={key} sortKey={sortKey} sortDir={sortDir} onSort={toggleSort}>{key === 'orderNumber' ? 'Nº' : label}</SortableHeader>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paged.map((o, i) => (
                  <tr
                    key={o.id}
                    onClick={() => navigate(`/ordenes/${o.id}`)}
                    className={`cursor-pointer transition hover:bg-primary-50 dark:hover:bg-primary-500/10 ${
                      i % 2 === 1 ? 'bg-slate-50/60 dark:bg-slate-800/30' : ''
                    }`}
                  >
                    <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-900 dark:text-white"><Link aria-label={`Abrir orden ${o.orderNumber} de ${o.customerName}`} to={`/ordenes/${o.id}`} onClick={event => event.stopPropagation()} className="orders-order-link">{o.orderNumber}</Link></td>
                    <td className="max-w-[160px] truncate px-3 py-2.5 font-medium text-slate-700 dark:text-slate-200" title={o.customerName}>
                      {titleCase(o.customerName)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-700 dark:text-slate-200">{titleCase(o.brand)} {titleCase(o.model)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Badge tone={o.diagnosisType === 'revision' ? 'primary' : 'slate'}>
                        {o.isLegacy ? 'Equipo anterior' : o.diagnosisType === 'revision' ? 'Revisión' : 'Reparación'}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-slate-900 dark:text-white">
                      <OrderPrice order={o} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Badge tone={orderStatusTone(o.status)}>{ORDER_STATUS_LABEL[o.status]}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {['presupuesto', 'terminado'].includes(o.status) && (
                        o.noContact ? <Badge tone="slate">Sin comunicación</Badge> : o.notified ? (
                          <Badge tone="green">Avisado</Badge>
                        ) : (
                          <Badge tone="yellow">Sin avisar</Badge>
                        )
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-500 dark:text-slate-400">{formatDate(o.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        {/* Paginación */}
        {pageData.total > 0 && (
          <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 sm:flex-row dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Mostrando</span>
              <select
                aria-label="Órdenes por página"
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
              <span>por página · {pageData.total} en total</span>
            </div>
            <div className="flex items-center gap-2">
              <button className={navBtn} onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage <= 1}>
                <ChevronUp size={14} className="rotate-90" />
                Anterior
              </button>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {safePage} / {totalPages}
              </span>
              <button className={navBtn} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={safePage >= totalPages}>
                Siguiente
                <ChevronDown size={14} className="-rotate-90" />
              </button>
            </div>
          </div>
        )}
      </Card>

      {canCreate && <OrderForm open={formOpen} onClose={() => setFormOpen(false)} onCreated={onCreated} />}
      <PrintOrderPanel
        open={!!printing}
        order={printing?.order}
        template={!!printing?.template}
        customer={printing?.customer}
        onClose={() => setPrinting(null)}
      />
    </div>
  )
}
