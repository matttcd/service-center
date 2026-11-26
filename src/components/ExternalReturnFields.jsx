import MoneyInput from './MoneyInput.jsx'
import WorkPicker from './WorkPicker.jsx'

export default function ExternalReturnFields({ draft, onChange, fixes }) {
  const budgeting = draft.returnChoice === 'budget'
  const pickup = draft.returnChoice === 'pickup'
  return <>
    <label>Siguiente paso<select required value={draft.returnChoice} onChange={event => onChange({ returnChoice: event.target.value, returnResult: null })}>
      <option value="">Seleccionar…</option><option value="external">Enviar a otro técnico externo</option><option value="workshop">Volver al taller</option><option value="pickup">Preparar retiro</option><option value="budget">Nuevo presupuesto</option>
    </select></label>
    {draft.returnChoice === 'external' && <p>Quedará pendiente de elegir técnico y confirmar la salida, para revisión y presupuesto. Se quita el presupuesto anterior; la reparación requiere aprobación del cliente.</p>}
    {draft.returnChoice === 'workshop' && <p>Volverá al taller sin técnico asignado. Recepción podrá asignarlo después.</p>}
    {pickup && <fieldset><legend>¿Se reparó?</legend><div className="ws-return-result">
      {[[true, 'Se reparó'], [false, 'No se reparó']].map(([value, label]) => <label key={label}><input type="radio" name="external-result" required checked={draft.returnResult === value} onChange={() => onChange({ returnResult: value })} />{label}</label>)}
    </div></fieldset>}
    {(pickup && draft.returnResult === true || budgeting) && <>
      <fieldset><legend>{draft.returnResult ? 'Trabajo realizado' : 'Trabajo a realizar'}</legend><WorkPicker options={fixes} selected={draft.returnFix.split(',').map(value => value.trim()).filter(Boolean)} onChange={values => onChange({ returnFix: values.join(', ') })} /></fieldset>
      <label>{draft.returnResult ? 'Importe final ($)' : 'Nuevo presupuesto ($)'}<MoneyInput required min={budgeting ? '0.01' : '0'} value={draft.returnPrice} onChange={value => onChange({ returnPrice: value })} /></label>
      {budgeting ? <><label>Después de aprobar<select value={draft.returnDestination} onChange={event => onChange({ returnDestination: event.target.value })}><option value="externo">Enviar a otro técnico externo</option><option value="taller">Continuar en el taller</option></select></label><p>Primero se avisa el nuevo presupuesto y se registra la respuesta. El envío se confirma cuando el equipo sale.</p></> : <p>Si cambia el trabajo o el importe, el nuevo presupuesto necesitará aviso y aprobación antes de quedar listo.</p>}
    </>}
    {draft.returnResult === false && draft.returnChoice === 'pickup' && <><label>Importe de revisión / retiro ($)<MoneyInput required min="0" value={draft.returnCharge} onChange={value => onChange({ returnCharge: value })} /></label><p>Ingresá cero si no corresponde cobrar. El retiro físico se registra después.</p></>}
  </>
}
