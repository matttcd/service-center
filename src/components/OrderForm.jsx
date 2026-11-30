import { intakeIssues, customerMatchesQuery, deviceModels, repairName, normalizeRepairs } from '../../shared/intake.js'
import './OrderForm.css'
import WorkPicker from './WorkPicker.jsx'
import MoneyInput from './MoneyInput.jsx'
import { formatDni, normalizeDni } from '../utils/helpers.js'
import { useFormDraft } from '../utils/useFormDraft.js'
import { useOrderDraft } from '../context/workspace.js'
// ============================================
// OrderForm: alta de una orden de servicio (un solo dispositivo)
// Marcas/modelos con badges del catálogo + "otro" (búsqueda y alta en BD).
// ============================================
import { useNotify } from '../context/notifications.js'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Plus, Search, ListPlus, X, Smartphone, Tablet, Laptop, Monitor, Gamepad2, Printer, HelpCircle } from 'lucide-react'
import Modal from './Modal.jsx'
import PatternPad from './PatternPad.jsx'
import { useData } from '../context/DataContext.jsx'
import { titleCase, sentenceCase, normalizeList, uid } from '../utils/helpers.js'
import {
  BRAND_BADGE_COUNT,
  MODEL_BADGE_COUNT,
  COMMON_FIXES,
  CHIP_SELECTED as chipSelected,
  CHIP_IDLE as chipIdle,
  CHIP_ADD as chipAdd,
} from '../utils/constants.js'
import { DEVICE_TYPES } from '../../shared/fsm.js'
import AccessoryPicker from './AccessoryPicker.jsx'
import { api } from '../utils/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { changedFields, equipmentEditRequest } from '../utils/orderEdits.js'
import { businessDate } from '../../shared/dates.js'
import OrderActionsMenu from './OrderActionsMenu.jsx'

const DEVICE_TYPE_ICONS = {
  'Celular': Smartphone,
  'Tablet': Tablet,
  'Notebook / PC': Laptop,
  'Smart TV': Monitor,
  'Consola': Gamepad2,
  'Impresora': Printer,
  'Otro': HelpCircle,
}

const ACCESSORY_FALLBACK = ['Funda', 'Cargador', 'Vidrio templado', 'SIM', 'SD', 'Auriculares']
const CONDITION_FALLBACK = ['Apagado', 'Mojado', 'Golpeado', 'Display Roto', 'No se pudo probar funciones básicas']

const splitList = (value) => (value || '').split(',').map((item) => item.trim()).filter(Boolean)

export default function OrderForm({ open, onClose, onCreated, order, customer, onUpdated }) {
  const { customers, catalog, addCustomer, updateCustomer, addOrder, updateOrder, addCatalogBrand, addCatalogModel, catalogLists } = useData()
  const { currentUser } = useAuth()
  const [orderDraft, patchOrderDraft] = useOrderDraft(order ? `edit-order:${order.id}` : 'new-order')
  const [base] = useState(() => orderDraft.base || { order, customer: customer || customers.find((item) => item.id === order?.customerId) || order?.customer })
  const [requestId, setRequestId] = useState(() => orderDraft.requestId || uid())
  const original = base.order
  const originalCustomer = base.customer
  const [fields, patchFields, clearFields] = useFormDraft({
    custQuery: '', selectedCustomerId: original?.customerId || '',
    newCustomer: Object.fromEntries(['fullName', 'dni', 'phone', 'phone2', 'phone3', 'address'].map((key) => [key, originalCustomer?.[key] || ''])),
    brand: original?.brand || '', model: original?.model || '',
    deviceType: original?.deviceType ? DEVICE_TYPES.includes(original.deviceType) ? original.deviceType : 'Otro' : '',
    customDeviceType: original?.deviceType && !DEVICE_TYPES.includes(original.deviceType) ? original.deviceType : '',
    accessories: splitList(original?.accessories), customAccessory: '', conditions: splitList(original?.conditions).map(sentenceCase),
    noContact: original?.noContact || false, pin: original?.pin || '', noPin: original?.noPin || false, pattern: original?.pattern || [],
    diagnosisType: original?.diagnosisType || 'visible', isSimpleService: original?.isSimpleService || false,
    isExternal: original?.isExternal || false, issue: original?.issue || '', fixes: splitList(original?.fix),
    price: original ? String(original.price || 0) : '', advance: String(original?.advance || 0),
    isLegacy: original?.isLegacy || false, previousReceivedOn: original?.previousReceivedOn || '', previousOrderNumber: original?.previousOrderNumber || '',
  }, orderDraft.values, (values) => patchOrderDraft({ values, requestId: values ? requestId : undefined, base: values && order ? base : undefined }))
  const { custQuery, selectedCustomerId, newCustomer, brand, model, deviceType, customDeviceType, accessories, customAccessory, conditions, noContact, pin, noPin, pattern, diagnosisType, isSimpleService, isExternal, issue, fixes, price, advance } = fields
  const isLegacy = original ? !!original.isLegacy : !!fields.isLegacy
  const setCustQuery = (value) => patchFields({ custQuery: typeof value === 'function' ? value(fields.custQuery) : value })
  const setSelectedCustomerId = (value) => patchFields({ selectedCustomerId: typeof value === 'function' ? value(fields.selectedCustomerId) : value })
  const setNewCustomer = (value) => patchFields({ newCustomer: typeof value === 'function' ? value(fields.newCustomer) : value })
  const setBrand = (value) => patchFields({ brand: typeof value === 'function' ? value(fields.brand) : value })
  const setModel = (value) => patchFields({ model: typeof value === 'function' ? value(fields.model) : value })
  const setDeviceType = (value) => patchFields({ deviceType: typeof value === 'function' ? value(fields.deviceType) : value })
  const setCustomDeviceType = (value) => patchFields({ customDeviceType: typeof value === 'function' ? value(fields.customDeviceType) : value })
  const setConditions = (value) => patchFields({ conditions: typeof value === 'function' ? value(fields.conditions.map(sentenceCase)) : value })
  const setPin = (value) => patchFields({ pin: typeof value === 'function' ? value(fields.pin) : value })
  const setNoPin = (value) => patchFields({ noPin: typeof value === 'function' ? value(fields.noPin) : value })
  const setPattern = (value) => patchFields({ pattern: typeof value === 'function' ? value(fields.pattern) : value })
  const setDiagnosisType = (value) => patchFields({ diagnosisType: typeof value === 'function' ? value(fields.diagnosisType) : value })
  const setIsSimpleService = (value) => patchFields({ isSimpleService: typeof value === 'function' ? value(fields.isSimpleService) : value })
  const setIsExternal = (value) => patchFields({ isExternal: typeof value === 'function' ? value(fields.isExternal) : value })
  const setIssue = (value) => patchFields({ issue: typeof value === 'function' ? value(fields.issue) : value })
  const setFixes = (value) => patchFields({ fixes: typeof value === 'function' ? value(fields.fixes) : value })
  const setPrice = (value) => patchFields({ price: typeof value === 'function' ? value(fields.price) : value })
  const setAdvance = (value) => patchFields({ advance: typeof value === 'function' ? value(fields.advance) : value })
  const savingRef = useRef(false)
  const [customerSearch, setCustomerSearch] = useState(false)
  const [phoneCount, setPhoneCount] = useState(1)
  const inform = useNotify('info')
  const [picker, setPicker] = useState(null) // null | 'brand' | 'model'
  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerNew, setPickerNew] = useState('')
  const setError = useNotify('error')
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [filteredCatalog, setFilteredCatalog] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const [serverError, setServerError] = useState('')
  const formRef = useRef(null)
  const serverErrorRef = useRef(null)
  const formId = useId()
  const fieldId = (field) => `${formId}-${field}`

  const accessoryOptions = catalogLists?.accessories?.length ? catalogLists.accessories : ACCESSORY_FALLBACK
  const conditionOptions = (catalogLists?.conditions?.length ? catalogLists.conditions : CONDITION_FALLBACK).map(sentenceCase)
  const fixOptions = catalogLists?.fixes?.length ? catalogLists.fixes : COMMON_FIXES

  useEffect(() => {
    if (!open) return
    setError('')
  }, [open, setError])

  // Fetch de marcas y modelos cuando cambia el tipo de dispositivo.
  useEffect(() => {
    if (!open || !deviceType || deviceType === 'Otro') {
      setFilteredCatalog(null)
      return
    }
    let cancelled = false
    api(`/catalog?deviceType=${encodeURIComponent(deviceType)}`).then((res) => {
      if (cancelled) return
      if (res && res.brands) setFilteredCatalog({ deviceType, brands: res.brands, models: res.models || [] })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [open, deviceType])

  // Badges de marcas y modelos según el catálogo (ordenado por uso).
  const filteredBrands = useMemo(() => {
    if (filteredCatalog?.deviceType === deviceType) return filteredCatalog.brands
    return catalog.brands || []
  }, [catalog.brands, filteredCatalog, deviceType])
  const topBrands = useMemo(() => filteredBrands.slice(0, BRAND_BADGE_COUNT), [filteredBrands])
  const brandModels = useMemo(
    () => {
      const models = filteredCatalog?.deviceType === deviceType ? filteredCatalog.models : (catalog.models || [])
      return deviceModels(models, brand, deviceType).slice(0, MODEL_BADGE_COUNT)
    },
    [catalog.models, brand, filteredCatalog, deviceType],
  )
  const allBrandModels = useMemo(
    () => {
      const models = filteredCatalog?.deviceType === deviceType ? filteredCatalog.models : (catalog.models || [])
      return deviceModels(models, brand, deviceType)
    },
    [catalog.models, brand, filteredCatalog, deviceType],
  )

  const pickerList = picker === 'brand' ? filteredBrands : allBrandModels
  const pickerFiltered = pickerList.filter((x) =>
    x.name.toLowerCase().includes(pickerQuery.trim().toLowerCase()),
  )

  const customerMatches = useMemo(() => customers.filter((c) => customerMatchesQuery(c, custQuery)).slice(0, 30), [customers, custQuery])
  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) || (originalCustomer?.id === selectedCustomerId ? originalCustomer : null)
  const chooseCustomer = (customer) => {
    patchFields({ selectedCustomerId: customer.id, custQuery: '', newCustomer: { fullName: customer.fullName, dni: customer.dni || '', address: customer.address || '', phone: customer.phone || '', phone2: customer.phone2 || '', phone3: customer.phone3 || '' } })
    setPhoneCount(customer.phone3 ? 3 : customer.phone2 ? 2 : 1)
    setCustomerSearch(false)
    if (order) patchOrderDraft({ customerBase: customer })
  }
  const loadDniCustomer = () => {
    if (order && selectedCustomerId) return
    const dni = normalizeDni(newCustomer.dni)
    const existing = customers.find((c) => dni && normalizeDni(c.dni) === dni && c.id !== selectedCustomerId)
    if (existing) { chooseCustomer(existing); inform('Cliente cargado por DNI.') }
  }

  const requestClose = () => { if (!saving) onClose() }

  const addFromPicker = (name) => {
    if (picker === 'brand') {
      setBrand(name)
      setModel('')
    } else {
      setModel(name)
    }
    setPicker(null)
    setPickerQuery('')
    setPickerNew('')
  }

  const addNewPickerItem = async () => {
    const v = pickerNew.trim()
    if (!v) return
    if (picker === 'brand') {
      const res = await addCatalogBrand(v)
      if (res.error) return setError(res.error)
      addFromPicker(res.brand.name)
    } else {
      if (!brand) return setError('Elegí primero la marca.')
      const res = await addCatalogModel(brand, v, deviceType === 'Otro' ? customDeviceType.trim() || 'Otro' : deviceType)
      if (res.error) return setError(res.error)
      addFromPicker(res.model.name)
    }
  }

  const dataForSave = () => {
    const accList = [...accessories, customAccessory.trim()].filter(Boolean)
    return {
      deviceType: deviceType === 'Otro' ? titleCase(customDeviceType.trim()) : deviceType,
      brand, model,
      accessories: accList.map(titleCase).join(', '),
      conditions: conditions.map(sentenceCase).join(', '),
      pin: noPin ? '' : pin.trim(), noPin, noContact,
      pattern: noPin ? null : pattern.length >= 3 ? pattern : null,
      diagnosisType, isSimpleService, isExternal,
      issue: sentenceCase(issue.trim()),
      fix: (isLegacy || diagnosisType === 'visible' ? fixes : original?.diagnosisType === 'revision' ? splitList(original.fix) : []).map(repairName).map(titleCase).join(', '),
      price: isLegacy ? Number(price) : Number(price) || 0, advance: Number(advance) || 0,
      ...(isLegacy ? { isLegacy: true, previousReceivedOn: fields.previousReceivedOn || null, previousOrderNumber: fields.previousOrderNumber.trim() || null } : {}),
      ...(isLegacy && !order ? { diagnosisType: 'visible', isSimpleService: false, isExternal: false, advance: 0 } : {}),
    }
  }
  const validate = () => {
    const issues = intakeIssues({ ...dataForSave(), ...(isLegacy ? { price } : {}) }, newCustomer)
    if (original?.status === 'presupuesto' && original.price === 0 && Number(price) === 0) delete issues.price
    return issues
  }
  const issues = submitted ? validate() : {}
  const fieldProps = (field) => ({ id: fieldId(field), 'data-intake-field': field, 'aria-invalid': !!issues[field], 'aria-describedby': issues[field] ? fieldId(`${field}-error`) : undefined })
  const groupProps = (field) => ({ ...fieldProps(field), role: 'group', tabIndex: -1, 'aria-labelledby': fieldId(`${field}-label`) })
  const fieldError = (field) => issues[field] && <span id={fieldId(`${field}-error`)} className="sc-intake-error">{issues[field]}</span>

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (savingRef.current) return
    const data = dataForSave()
    const existing = !(order && selectedCustomerId) && customers.find((c) => normalizeDni(c.dni) && normalizeDni(c.dni) === normalizeDni(newCustomer.dni) && c.id !== selectedCustomerId)
    if (existing) { chooseCustomer(existing); return inform('Cliente cargado por DNI. Revisá sus datos antes de guardar.') }
    setSubmitted(true)
    const errors = validate()
    const firstField = Object.keys(errors)[0]
    if (firstField) {
      setError(errors[firstField])
      requestAnimationFrame(() => {
        const target = firstField === 'deviceType' && deviceType === 'Otro' ? 'customDeviceType' : firstField
        const field = formRef.current?.querySelector(`[data-intake-field="${target}"]`)
        const input = field?.matches('input,textarea,select') ? field : field?.querySelector('input:not(:disabled),textarea:not(:disabled),select:not(:disabled),button:not(:disabled)') || field
        input?.focus({ preventScroll: true })
        input?.scrollIntoView({ block: 'center', behavior: 'auto' })
      })
      return
    }
    savingRef.current = true
    setSaving(true)
    setError('')
    setServerError('')
    try {
      let cid = selectedCustomerId
      const customerFields = { ...newCustomer, fullName: titleCase(newCustomer.fullName), address: titleCase(newCustomer.address), dni: normalizeDni(newCustomer.dni) }
      if (order) {
        delete data.isLegacy
        if (normalizeRepairs(data.fix) === normalizeRepairs(original.fix)) data.fix = original.fix
        if (data.conditions === normalizeList(original.conditions, 'sentence')) data.conditions = original.conditions
        const payload = equipmentEditRequest(original, { ...data, pattern: data.pattern || [], customerId: selectedCustomerId || null })
        const customerBase = orderDraft.customerBase || (selectedCustomerId === original.customerId ? originalCustomer : selectedCustomer)
        const customerChanges = selectedCustomerId ? changedFields(customerBase || {}, customerFields) : customerFields
        if (Object.keys(customerChanges).length) {
          payload.customer = customerChanges
          payload.expectedCustomer = Object.fromEntries(Object.keys(customerChanges).map((key) => [key, customerBase?.[key] || '']))
        }
        if (!Object.keys(payload.expected).length && !payload.customer) { onClose(); return }
        payload.expected.status = original.status
        const result = await updateOrder(order.id, payload)
        if (result.error) { if (result.status === 409) setConflict(true); throw new Error(result.error) }
        clearFields()
        setSubmitted(false)
        patchOrderDraft({ base: undefined, customerBase: undefined })
        onClose()
        onUpdated(result.order)
        return
      }
      if (!cid) {
        const result = await addCustomer({ ...customerFields, reuseExisting: true })
        if (result.error) throw new Error(result.error)
        cid = result.id
        if (result.reused && result.customer) {
          chooseCustomer(result.customer)
          return inform('Cliente cargado por DNI. Revisá sus datos antes de guardar.')
        }
        setSelectedCustomerId(cid)
      } else if (Object.entries(customerFields).some(([key, value]) => (selectedCustomer?.[key] || '') !== value)) {
        const result = await updateCustomer(cid, customerFields)
        if (result.error) throw new Error(result.error)
      }
      const res = await addOrder({ requestId, customerId: cid, ...data })
      if (res.error) throw new Error(res.error)
      clearFields()
      setSubmitted(false)
      setRequestId(uid())
      onClose()
      onCreated(res.order)
    } catch (error) {
      const message = error instanceof Error && error.name === 'Error' && typeof error.message === 'string' && error.message.trim()
        ? error.message.trim()
        : 'No se pudo guardar. Tus datos se conservaron. Intentá nuevamente.'
      setServerError(message)
      setError(message)
      requestAnimationFrame(() => { serverErrorRef.current?.focus(); serverErrorRef.current?.scrollIntoView({ block: 'center', behavior: 'auto' }) })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const inputCls =
    'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white'
  const labelCls = 'mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300'

  return (
    <Modal open={open} onClose={requestClose} dismissible={!saving} title={order ? `Editar orden · ${order.orderNumber}` : isLegacy ? 'Cargar equipo anterior' : 'Nueva orden de servicio'} maxWidth="max-w-3xl">
        <form ref={formRef} noValidate onSubmit={handleSubmit} className="sc-intake-form space-y-5">
          {conflict && <div className="ws-conflict"><p>La orden o el cliente cambió en otra sesión. Tu edición se conservó.</p><button type="button" className="ws-button" onClick={() => { clearFields(); patchOrderDraft({ base: undefined, customerBase: undefined }); onClose() }}>Descartar esta edición y revisar los datos actuales</button></div>}

          {/* Cliente */}
          <div>
            <div className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-300">
              Cliente
            </div>

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="ws-button" onClick={() => setCustomerSearch(true)}><Search size={16} />Buscar cliente</button>
              {selectedCustomer && <button type="button" className="ws-button" onClick={() => { patchFields({ selectedCustomerId: '', newCustomer: { fullName: '', dni: '', phone: '', phone2: '', phone3: '', address: '' } }); setPhoneCount(1) }}>Nuevo cliente</button>}
              </div>
              {!order && ['admin', 'recepcion'].includes(currentUser.role) && <OrderActionsMenu label="Más opciones del formulario" iconOnly disabled={saving}><button type="button" role="menuitem" disabled={saving} onClick={() => { if (!savingRef.current) patchFields({ isLegacy: !isLegacy }) }}>{isLegacy ? 'Volver a orden nueva' : 'Cargar equipo anterior'}</button></OrderActionsMenu>}
            </div>
            <p className="mb-3 text-sm text-slate-500">{selectedCustomer ? `Cliente: ${selectedCustomer.fullName}` : 'Nuevo cliente'}</p>
            {order && selectedCustomer && <p className="mb-3 text-sm text-slate-500">Los cambios en los datos del cliente también se aplican a su ficha.</p>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className={labelCls}>Nombre completo *<input {...fieldProps('fullName')} required type="text" value={newCustomer.fullName} onChange={(e) => setNewCustomer((f) => ({ ...f, fullName: e.target.value }))} placeholder="Nombre completo *" className={inputCls} />{fieldError('fullName')}</label>
              <label className={labelCls}>{isLegacy ? 'DNI (opcional)' : 'DNI *'}<input {...fieldProps('dni')} required={!isLegacy} type="text" inputMode="numeric" value={formatDni(newCustomer.dni)} onBlur={loadDniCustomer} onChange={(e) => { const dni = normalizeDni(e.target.value); patchFields({ newCustomer: { ...newCustomer, dni }, ...(!order && selectedCustomer && dni !== normalizeDni(selectedCustomer.dni) ? { selectedCustomerId: '' } : {}) }) }} placeholder="DNI" className={inputCls} />{fieldError('dni')}</label>
              <label className={labelCls}>{isLegacy ? 'Domicilio (opcional)' : 'Domicilio *'}<input {...fieldProps('address')} required={!isLegacy} type="text" value={newCustomer.address} onChange={(e) => setNewCustomer((f) => ({ ...f, address: e.target.value }))} placeholder="Domicilio" className={inputCls} />{fieldError('address')}</label>
              {['phone', 'phone2', 'phone3'].slice(0, Math.max(phoneCount, newCustomer.phone3 ? 3 : newCustomer.phone2 ? 2 : 1)).map((key, index) => <label key={key} className={labelCls}>{index ? `Teléfono ${index + 1}` : noContact ? 'Teléfono (opcional)' : 'Teléfono *'}<input {...fieldProps(key)} aria-invalid={!!issues.phone} aria-describedby={issues.phone ? fieldId('phone-error') : undefined} type="tel" required={!index && !noContact && ![newCustomer.phone2, newCustomer.phone3].some((value) => value?.trim())} value={newCustomer[key] || ''} onChange={(e) => setNewCustomer((f) => ({ ...f, [key]: e.target.value }))} placeholder={index ? `Teléfono ${index + 1}` : 'Teléfono'} className={inputCls} />{!index && fieldError('phone')}</label>)}
            </div>
            {Math.max(phoneCount, newCustomer.phone3 ? 3 : newCustomer.phone2 ? 2 : 1) < 3 && <button type="button" className="ws-button mt-2" onClick={() => setPhoneCount(Math.max(phoneCount, newCustomer.phone2 ? 2 : 1) + 1)}><Plus size={15} />Agregar teléfono</button>}
            <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={noContact} onChange={(e) => patchFields({ noContact: e.target.checked })} />Sin medio de comunicación · confirma en el local</label>
          </div>

          {/* Dispositivo */}
          <div className="space-y-4">
            <div>
              <div id={fieldId('deviceType-label')} className={labelCls}>Tipo de dispositivo *</div>
              <div {...groupProps('deviceType')} className="grid grid-cols-3 gap-2 pt-1 sm:grid-cols-4">
                {DEVICE_TYPES.map((t) => {
                  const Icon = DEVICE_TYPE_ICONS[t]
                  return (
                    <button
                      key={t}
                      type="button"
                      title={t}
                      aria-pressed={deviceType === t}
                      onClick={() => {
                        setDeviceType(t)
                        setBrand('')
                        setModel('')
                      }}
                      className={`inline-flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-xs transition ${
                        deviceType === t
                          ? 'border-primary-600 bg-primary-50 text-primary-600 dark:border-primary-400 dark:bg-primary-500/15 dark:text-primary-400'
                          : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Icon size={20} />
                      <span>{t}</span>
                    </button>
                  )
                })}
              </div>
              {deviceType === 'Otro' && (
                <label htmlFor={fieldId('customDeviceType')} className={`${labelCls} mt-2`}>Tipo de dispositivo personalizado<input
                  {...fieldProps('customDeviceType')}
                  aria-invalid={!!issues.deviceType}
                  aria-describedby={issues.deviceType ? fieldId('deviceType-error') : undefined}
                  type="text"
                  value={customDeviceType}
                  onChange={(e) => setCustomDeviceType(e.target.value)}
                  placeholder="Describí el tipo de dispositivo..."
                  className={`${inputCls} mt-2`}
                  autoFocus
                /></label>
              )}
              {fieldError('deviceType')}
            </div>

            {/* Marca */}
            {deviceType !== 'Otro' && (
            <div>
              <div id={fieldId('brand-label')} className={labelCls}>Marca *</div>
              <div {...groupProps('brand')}>
              {deviceType ? (
              <div className="flex flex-wrap items-center gap-2">
                {topBrands.map((b) => (
                  <button key={b.id} type="button" onClick={() => { setBrand(b.name); setModel('') }}
                    className={brand === b.name ? chipSelected : chipIdle}>
                    {b.name}
                  </button>
                ))}
                <button type="button" onClick={() => { setPicker('brand'); setPickerQuery(''); setPickerNew('') }}
                  className={chipAdd}>
                  <ListPlus size={13} />
                  Otra
                </button>
                {brand && !topBrands.some((b) => b.name === brand) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white">
                    {brand}
                    <button type="button" onClick={() => { setBrand(''); setModel('') }} aria-label="Quitar marca">
                      <X size={12} />
                    </button>
                  </span>
                )}
              </div>
              ) : (
              <p className="text-sm text-slate-400">Elegí el tipo de dispositivo primero.</p>
              )}
              </div>
              {fieldError('brand')}
            </div>
            )}

            {/* Modelo */}
            {deviceType === 'Otro' && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div><label htmlFor={fieldId('brand')} className={labelCls}>Marca *</label><input {...fieldProps('brand')} value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Marca (o Sin marca)" className={inputCls} />{fieldError('brand')}</div>
              <div><label htmlFor={fieldId('model')} className={labelCls}>Modelo *</label><input {...fieldProps('model')} value={model} onChange={(e) => setModel(e.target.value)} placeholder="Modelo o identificación del equipo" className={inputCls} />{fieldError('model')}</div>
            </div>}
            {deviceType !== 'Otro' && (
            <div>
              <div id={fieldId('model-label')} className={labelCls}>Modelo *</div>
              <div {...groupProps('model')}>
              {deviceType ? (
              <div className="flex flex-wrap items-center gap-2">
                {brand ? (
                  brandModels.length ? (
                    brandModels.map((m) => (
                      <button key={m.id} type="button" onClick={() => setModel(m.name)}
                        className={model === m.name ? chipSelected : chipIdle}>
                        {m.name}
                      </button>
                    ))
                  ) : (
                    <span className="text-sm text-slate-400">Sin modelos cargados para {brand}.</span>
                  )
                ) : (
                  <span className="text-sm text-slate-400">Elegí primero la marca.</span>
                )}
                {brand && (
                  <button type="button" onClick={() => { setPicker('model'); setPickerQuery(''); setPickerNew('') }}
                    className={chipAdd}>
                    <ListPlus size={13} />
                    Otro
                  </button>
                )}
                {model && !brandModels.some((m) => m.name === model) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white">
                    {model}
                    <button type="button" onClick={() => setModel('')} aria-label="Quitar modelo">
                      <X size={12} />
                    </button>
                  </span>
                )}
              </div>
              ) : (
              <p className="text-sm text-slate-400">Elegí el tipo de dispositivo primero.</p>
              )}
              </div>
              {fieldError('model')}
            </div>
            )}

            <div>
              <div id={fieldId('conditions-label')} className={labelCls}>{isLegacy ? 'Estado en que entra el equipo (opcional)' : 'Estado en que entra el equipo *'}</div>
              <div {...groupProps('conditions')} className="flex flex-wrap items-center gap-2 pt-1">
                {[...new Set([...conditionOptions, 'Sin observaciones'])].map((c) => (
                  <button key={c} type="button"
                    onClick={() => setConditions((list) => (list.includes(c) ? list.filter((x) => x !== c) : c === 'Sin observaciones' ? [c] : list.length >= 8 ? list : [...list.filter((x) => x !== 'Sin observaciones'), c]))}
                    aria-pressed={conditions.some((value) => sentenceCase(value) === c)}
                    className={conditions.some((value) => sentenceCase(value) === c) ? chipSelected : chipIdle}>
                    {c}
                  </button>
                ))}
              </div>
              {fieldError('conditions')}
            </div>

            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
              <div className="flex flex-col justify-around gap-4">
                <div>
                  <label htmlFor={fieldId('pin')} className={labelCls}>{isLegacy ? 'PIN / contraseña del equipo (opcional)' : 'PIN / contraseña del equipo *'}</label>
                  <input {...fieldProps('pin')} type="text" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="PIN o contraseña" disabled={noPin} className={`${inputCls} ${noPin ? 'opacity-50 cursor-not-allowed' : ''}`} />
                  {fieldError('pin')}
                  <label className="flex items-center gap-2 mt-1 text-sm text-slate-500 dark:text-slate-400 select-none cursor-pointer">
                    <input type="checkbox" checked={noPin} onChange={(e) => { setNoPin(e.target.checked); if (e.target.checked) { setPin(''); setPattern([]) } }} className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500" />
                    El cliente no dejó contraseña
                  </label>
                </div>
                <div>
                  <div id={fieldId('accessories-label')} className={labelCls}>{isLegacy ? 'Con accesorios (opcional)' : 'Con accesorios *'}</div>
                  <div {...groupProps('accessories')}>
                  <AccessoryPicker options={accessoryOptions} selected={accessories} onChange={patchFields} custom={customAccessory} />
                  </div>
                  {fieldError('accessories')}
                </div>
              </div>
              <div className="flex flex-col">
                <div id={fieldId('pattern-label')} className={labelCls}>Patrón de desbloqueo</div>
                <div className="pt-1" role="group" aria-labelledby={fieldId('pattern-label')} aria-describedby={issues.pin ? fieldId('pin-error') : undefined}>
                  <PatternPad key={noPin ? 'nopin' : 'pin'} value={pattern} onChange={setPattern} disabled={noPin} />
                </div>
              </div>
            </div>
          </div>

          {/* Ingreso */}
          {!isLegacy && <div>
            <div id={fieldId('diagnosisType-label')} className={labelCls}>Tipo de ingreso *</div>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={fieldId('diagnosisType-label')}>
              <button type="button" onClick={() => setDiagnosisType('visible')}
                aria-pressed={diagnosisType === 'visible'}
                disabled={!!order && !['recibido', 'en_revision'].includes(order.status)}
                className={diagnosisType === 'visible' ? chipSelected : chipIdle}>
                Reparación
              </button>
              <button type="button" onClick={() => setDiagnosisType('revision')}
                aria-pressed={diagnosisType === 'revision'}
                disabled={!!order && !['recibido', 'en_revision'].includes(order.status)}
                className={diagnosisType === 'revision' ? chipSelected : chipIdle}>
                Revisión
              </button>
            </div>
            {order && !['recibido', 'en_revision'].includes(order.status) && <p className="mt-2 text-sm text-slate-500">El tipo de ingreso se corrige mientras el equipo está recibido o en revisión.</p>}
            <label className="mt-2 flex items-center gap-2 cursor-pointer text-sm text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={isSimpleService} onChange={(e) => setIsSimpleService(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500" />
              Servicio simple
            </label>
            <label className="mt-2 flex items-center gap-2 cursor-pointer text-sm text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={isExternal || order?.status === 'en_tercero'} disabled={!!order && order.status !== 'recibido'} onChange={(e) => setIsExternal(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-amber-500 focus:ring-amber-500" />
              Enviar a técnico externo
            </label>
          </div>}

          {isLegacy && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className={labelCls}>Fecha de ingreso anterior (opcional)<input {...fieldProps('previousReceivedOn')} type="date" value={fields.previousReceivedOn} max={businessDate(new Date())} onChange={(e) => patchFields({ previousReceivedOn: e.target.value })} className={inputCls} />{fieldError('previousReceivedOn')}</label>
            <label className={labelCls}>Número de orden anterior (opcional)<input {...fieldProps('previousOrderNumber')} value={fields.previousOrderNumber} maxLength={100} onChange={(e) => patchFields({ previousOrderNumber: e.target.value })} placeholder="Número de orden anterior" className={inputCls} />{fieldError('previousOrderNumber')}</label>
          </div>}

            <div>
            <label htmlFor={fieldId('issue')} className={labelCls}>{isLegacy ? 'Chequeos / notas generales (opcional)' : 'Chequeos / notas generales *'}</label>
            <textarea {...fieldProps('issue')} value={issue} onChange={(e) => setIssue(e.target.value)} maxLength={200} placeholder="Chequeos y notas generales..." className={inputCls} rows={3} />
            {fieldError('issue')}
            <p className="mt-1 text-right text-xs text-slate-400">{issue.length} / 200</p>
          </div>

          {(isLegacy || diagnosisType === 'visible' || !!original?.fix?.trim()) && (
            <div className="space-y-4">
              {(isLegacy || diagnosisType === 'visible') && <div>
                <div id={fieldId('fix-label')} className={labelCls}>{isLegacy ? 'Trabajo anterior (opcional)' : 'Arreglo a realizar *'}</div>
                <fieldset disabled={!!order && (!!order.rejectedAt || currentUser.role !== 'admin' && !['recibido', 'devuelto_externo'].includes(order.status) && !(isLegacy && currentUser.role === 'recepcion' && order.status === 'terminado') && !(order.status === 'en_revision' && diagnosisType !== original.diagnosisType))} {...groupProps('fix')}><WorkPicker options={fixOptions} selected={fixes} onChange={setFixes} /></fieldset>
                {fieldError('fix')}
              </div>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={fieldId('price')} className={labelCls}>{isLegacy ? 'Saldo pendiente ($) *' : 'Presupuesto ($) *'}</label>
                  <MoneyInput {...fieldProps('price')} value={price} required={isLegacy} disabled={!!order?.rejectedAt} onChange={setPrice} placeholder={isLegacy ? 'Saldo pendiente' : 'Costo del arreglo'} className={inputCls} />
                  {fieldError('price')}
                </div>
                {!isLegacy && <div>
                  <label htmlFor={fieldId('advance')} className={labelCls}>Seña ($) *</label>
                  <MoneyInput id={fieldId('advance')} value={advance} onChange={setAdvance} placeholder="0" className={inputCls} />
                </div>}
              </div>
            </div>
          )}

          {serverError && <div ref={serverErrorRef} role="alert" tabIndex={-1} className="sc-intake-error sc-intake-server-error">{serverError}</div>}
          <div className="flex gap-3 pt-1">
            <button type="button" onClick={requestClose}
              className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
              Cancelar
            </button>
            <button type="submit" disabled={saving}
              className="flex-1 rounded-lg bg-primary-600 px-4 py-2.5 font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50">
              {saving ? 'Guardando...' : order ? 'Guardar cambios' : 'Guardar'}
            </button>
          </div>

          <Modal open={customerSearch} onClose={() => setCustomerSearch(false)} title="Buscar cliente">
            <div className="space-y-3">
              <label className={labelCls}>Nombre, DNI o teléfono<input autoFocus value={custQuery} onChange={(e) => setCustQuery(e.target.value)} placeholder="Buscar cliente" className={inputCls} /></label>
              <div className="max-h-64 space-y-1 overflow-y-auto pr-2">
                {customerMatches.map((customer) => <button type="button" key={customer.id} className="block w-full rounded-lg p-3 text-left text-sm hover:bg-primary-50 dark:hover:bg-slate-700" onClick={() => chooseCustomer(customer)}><strong>{customer.fullName}</strong><p>DNI {formatDni(customer.dni) || '—'} · {[customer.phone, customer.phone2, customer.phone3].filter(Boolean).join(' · ') || 'Sin teléfono'}</p></button>)}
                {custQuery.trim() && !customerMatches.length && <p className="text-sm text-slate-500">Sin resultados</p>}
              </div>
            </div>
          </Modal>

          {/* Picker "otro" de marca/modelo */}
          <Modal
            open={!!picker}
            onClose={() => setPicker(null)}
            title={picker === 'brand' ? 'Elegir marca' : `Elegir modelo (${brand})`}
          >
            <div className="space-y-4">
              <div>
                <label htmlFor={fieldId('pickerQuery')} className={labelCls}>Buscar {picker === 'brand' ? 'marca' : 'modelo'}</label>
                <div className="relative">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  id={fieldId('pickerQuery')}
                  type="text"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Buscar..."
                  className={`${inputCls} pl-9`}
                  autoFocus
                />
                </div>
              </div>

              <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-800">
                {pickerFiltered.length === 0 && (
                  <p className="px-2 py-3 text-center text-sm text-slate-400">No hay resultados.</p>
                )}
                {pickerFiltered.map((x) => (
                  <button key={x.id} type="button" onClick={() => addFromPicker(x.name)}
                    className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 transition hover:bg-primary-50 dark:text-slate-200 dark:hover:bg-primary-500/10">
                    {x.name}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <label htmlFor={fieldId('pickerNew')} className="sr-only">{picker === 'brand' ? 'Marca nueva' : 'Modelo nuevo'}</label>
                <input
                  id={fieldId('pickerNew')}
                  type="text"
                  value={pickerNew}
                  onChange={(e) => setPickerNew(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNewPickerItem() } }}
                  placeholder={picker === 'brand' ? 'Marca nueva...' : 'Modelo nuevo...'}
                  className={inputCls}
                />
                <button type="button" onClick={addNewPickerItem}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary-700">
                  <Plus size={15} />
                  Agregar
                </button>
              </div>
            </div>
          </Modal>
        </form>
    </Modal>
  )
}
