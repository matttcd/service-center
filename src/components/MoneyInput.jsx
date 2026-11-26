import { useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { formatMoneyInput, parseMoneyInput } from '../utils/moneyInput.js'

export default function MoneyInput({ value, onChange, min = 0, ref, ...props }) {
  const inputRef = useRef(null)
  const caretRef = useRef(null)
  useImperativeHandle(ref, () => inputRef.current)
  const formatted = formatMoneyInput(value)

  useLayoutEffect(() => {
    const input = inputRef.current
    input.setCustomValidity(value !== '' && Number(value) < Number(min) ? `El importe mínimo es ${formatMoneyInput(min)}.` : '')
    if (caretRef.current !== null && document.activeElement === input) {
      input.setSelectionRange(caretRef.current, caretRef.current)
    }
    caretRef.current = null
  })

  const change = (text, caret) => {
    const next = parseMoneyInput(text)
    const input = inputRef.current
    if (next === null) { input.value = formatted; return }
    const display = formatMoneyInput(next)
    const count = text.slice(0, caret).replace(/[^\d,]/g, '').length
    let position = 0, seen = 0
    while (position < display.length && seen < count) {
      if (display[position] !== '.') seen++
      position++
    }
    input.value = display
    input.setSelectionRange(position, position)
    caretRef.current = position
    onChange(next)
  }

  const insert = (text) => {
    const input = inputRef.current
    const start = input.selectionStart
    change(input.value.slice(0, start) + text + input.value.slice(input.selectionEnd), start + text.length)
  }

  return <input {...props} ref={inputRef} type="text" inputMode="decimal" value={formatted}
    onChange={(event) => change(event.target.value, event.target.selectionStart)}
    onKeyDown={(event) => {
      if (event.key === '.' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault(); insert(',')
      }
      const input = event.currentTarget
      const start = input.selectionStart
      if (start !== input.selectionEnd) return
      // Saltar el separador permite borrar dígitos sin quedar atrapado en el punto.
      if (event.key === 'Backspace' && input.value[start - 1] === '.') input.setSelectionRange(start - 1, start - 1)
      if (event.key === 'Delete' && input.value[start] === '.') input.setSelectionRange(start + 1, start + 1)
    }}
    onPaste={(event) => {
      event.preventDefault()
      let text = event.clipboardData.getData('text').trim().replace(/^\$\s*/, '').replace(/\s/g, '')
      if (/^\d+\.\d{1,2}$/.test(text)) text = text.replace('.', ',')
      if (/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{0,2})?$/.test(text)) insert(text)
    }} />
}
