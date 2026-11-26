const fields = ['id', 'orderNumber', 'customerName', 'receivedByName', 'createdAt', 'deviceType', 'brand', 'model', 'pin', 'noPin', 'noContact', 'pattern', 'accessories', 'conditions', 'issue', 'fix', 'price', 'advance', 'diagnosisType', 'rejectedCharge', 'isLegacy', 'previousReceivedOn', 'previousOrderNumber']
// Invalida las vistas previas guardadas cuando cambia la plantilla del servidor.
const TEMPLATE_REVISION = 3

export function pdfSignature(order, customer, terms) {
  return JSON.stringify([TEMPLATE_REVISION, fields.map((key) => order?.[key]), customer?.fullName, customer?.dni, customer?.phone, customer?.phone2, customer?.phone3, customer?.address, terms])
}
