# Regreso externo, nuevo presupuesto y métricas de recepción

Diseño aprobado por el usuario en el chat: separar resultado del externo, autorización del nuevo importe y envío físico. Recepción tendrá acceso a las mismas métricas de lectura que administración.

## Comportamiento
- Registrar regreso exige elegir si se reparó; no hay respuesta preseleccionada. Sin reparar permite nuevo presupuesto, taller, retiro sin reparar con cargo explícito (incluido cero), o dejar pendiente de decisión.
- Nuevo presupuesto se guarda con trabajo, importe y destino posterior: taller, externo o retiro si el trabajo ya está terminado. Guardado atómico y nuevo aviso/aprobación obligatorios.
- Aprobado para externo queda en recepción, en Externos, pendiente de envío manual; no ingresa al taller. Aprobado para retiro vuelve a Listo y requiere el aviso de retiro correspondiente.
- Editar importe/trabajo en Listo reabre presupuesto (excepto equipos anteriores). Reabrir presupuesto explícitamente permite elegir destino y corrige estados Listo erróneos. No se modifican entregados ni presupuestos rechazados.
- La OS0029 ya fue corregida a Respuesta, con $65000 y aviso posterior al cambio. No se alterará ni se aprobará automáticamente.

## Decisiones
Extender los estados actuales con un único campo persistente `budgetDestination` (`taller`, `externo`, `retiro`, default `taller`). El resultado del regreso se registra en el historial existente. Sin nuevas dependencias. El asistente guiado evita el checkbox implícito y los múltiples guardados; agregar únicamente otro botón no resolvería el reenvío sin aprobación ni la pérdida del destino después de recargar.

## Seguridad y compatibilidad
Solo recepción/admin registra regresos, reabre presupuestos y decide destino. Importe, trabajo y destino se validan en servidor. Proteger guardados contra cambio simultáneo de estado, trabajo, importe y aprobación. Conservar importes, señas, historial y referencias de visitas externas. La migración agrega un campo con default; no infiere destinos de órdenes históricas.

## Verificación y entrega
Pruebas de estados/colas, API y permisos, datos PostgreSQL reales y navegador en móvil/escritorio. Recepción ve métricas; técnicos siguen excluidos. Actualización con respaldo, paquete inmutable, comprobación de integridad y comparación de datos. Sin mensajes ni impresiones reales.
