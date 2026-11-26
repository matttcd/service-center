import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import Metrics from '../../src/pages/Metrics.jsx'

const state = vi.hoisted(() => ({ adminMetrics: null, adminMetricsError: '' }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => state }))

afterEach(() => { state.adminMetrics = null; state.adminMetricsError = '' })

it('muestra por día inicialmente y ofrece también semana y mes, con promedio en horas', () => {
  state.adminMetrics = { income: { today: 0, week: 0, month: 0 }, totals: { deliveredMonth: 0 }, avgRepairHoursByTech: [{ technicianId: 'tech', name: 'Miguel', count: 2, avgHours: 5.5 }], deliveredByDay: [], devicesByPeriod: { days: [], weeks: [], months: [] }, topBrands: [], topModels: [] }
  const html = renderToStaticMarkup(<Metrics />)
  expect(html).toContain('<option value="day" selected="">Por día</option>')
  expect(html).toContain('<option value="week">Por semana</option>')
  expect(html).toContain('<option value="month">Por mes</option>')
  expect(html).toContain('5,5 horas')
})

it('shows a loading status while the first metrics request is pending', () => {
  const html = renderToStaticMarkup(<Metrics />)
  expect(html).toContain('role="status"')
  expect(html).toContain('Cargando métricas')
  expect(html).not.toContain('Todavía no hay métricas')
})

it('replaces the loading status with the metrics error', () => {
  state.adminMetricsError = 'No se pudieron cargar las métricas.'
  const html = renderToStaticMarkup(<Metrics />)
  expect(html).toContain('role="alert"')
  expect(html).not.toContain('role="status"')
})

it.each([
  [{ date: '2026-11-24', label: '24/11/2026', count: 3 }],
  [{ label: '24/11/2026', count: 3 }],
])('muestra el día de la semana de las recepciones y la fecha completa al consultar la barra (%j)', day => {
  state.adminMetrics = { income: { today: 0, week: 0, month: 0 }, totals: { deliveredMonth: 0 }, avgRepairHoursByTech: [], deliveredByDay: [{ date: '2026-11-24', count: 2 }], devicesByPeriod: { days: [day], weeks: [], months: [] }, topBrands: [], topModels: [] }
  const html = renderToStaticMarkup(<Metrics />)
  const received = html.slice(html.indexOf('Equipos recibidos'), html.indexOf('</ul>', html.indexOf('Equipos recibidos')))
  expect(received).toContain('title="24/11/2026 · 3"')
  expect(received).toContain('class="sc-metric-label">mar</span>')
})

it('presenta recibidos y entregados antes de los ingresos de ancho completo', () => {
  state.adminMetrics = { income: { today: 0, week: 0, month: 0 }, totals: { deliveredMonth: 0 }, avgRepairHoursByTech: [], deliveredByDay: [], devicesByPeriod: { days: [], weeks: [], months: [] }, topBrands: [], topModels: [] }
  const html = renderToStaticMarkup(<Metrics />)
  expect(html.indexOf('Equipos recibidos')).toBeLessThan(html.indexOf('Entregas de los últimos 7 días'))
  expect(html.indexOf('Entregas de los últimos 7 días')).toBeLessThan(html.indexOf('Ingresos por entregas'))
  expect(html).toMatch(/class="[^"]*sc-metric-wide[^"]*"><h2>.*?Ingresos por entregas/)
})
