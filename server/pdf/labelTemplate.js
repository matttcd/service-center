import bwipjs from 'bwip-js'
import { businessDate } from '../../shared/dates.js'
import { normalizeRepairs } from '../../shared/intake.js'

const esc = (value) => String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export function labelDate(value) {
  return businessDate(value).split('-').reverse().join('/')
}
export function labelWork(order) {
  const work = normalizeRepairs(order.fix)
  return order.isLegacy ? `Equipo anterior · ${work || 'Trabajo anterior no informado'}` : work || (order.diagnosisType === 'revision' ? 'Revisión' : 'Reparación')
}
export function buildLabelHtml(order, customer, { labelWidthMm: width, labelHeightMm: height }) {
  const barcode = bwipjs.toSVG({ bcid: 'code128', text: order.orderNumber, height: 9, scale: 2, paddingwidth: 10 })
  return `<!doctype html><html lang="es"><meta charset="utf-8"><style>
    @page { size: ${width}mm ${height}mm; margin: 0; }
    * { box-sizing: border-box; } body { margin: 0; font-family: Arial,sans-serif; }
    .label { width: ${width}mm; height: ${height}mm; padding: 1.5mm; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${height < 35 ? '.3' : '.7'}mm; overflow: hidden; line-height: 1.1; }
    svg { width: 100%; height: ${Math.min(12, height * .24)}mm; flex-shrink: 0; }
    strong, p { margin: 0; max-width: 100%; text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex-shrink: 0; }
    strong { font-size: ${height < 35 ? 9 : 15}pt; } p { font-size: ${width < 45 || height < 35 ? 6 : 9}pt; }
    .work { white-space: normal; overflow-wrap: anywhere; font-size: ${width < 45 || height < 35 ? 6 : 8}pt; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; flex-shrink: 1; }
    small { font-size: ${height < 35 ? 6 : 7}pt; }
  </style><div class="label"><strong>${esc(customer?.fullName)}</strong><p>${esc(`${order.brand} ${order.model}`)}</p><p class="work">${esc(labelWork(order))}</p>${order.isLegacy && (order.previousOrderNumber || order.previousReceivedOn) ? `<p>${esc([order.previousOrderNumber && `Ref. ${order.previousOrderNumber}`, labelDate(order.previousReceivedOn)].filter(Boolean).join(' · '))}</p>` : ''}${barcode}<small>${esc(order.orderNumber)}</small><small>${esc(labelDate(order.createdAt))}</small></div></html>`
}
