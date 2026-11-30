# Repuestos por equipo con entrega en un paso

**Objetivo:** mostrar equipo, orden, técnico y todos sus repuestos pendientes con iconos. Un único botón «Confirmar entrega» por equipo entrega los pendientes al técnico asignado. Sin desplegables, cantidades editables ni una confirmación adicional en esta pantalla.

**Arquitectura:** reutilizar los pendientes de `groupParts`, los iconos Lucide y los movimientos existentes. Agregar una operación de entrega conjunta en el servicio actual, dentro del bloqueo y transacción de la orden; sin nuevas tablas. Validar técnico, conjunto exacto de repuestos y cantidades vistas. Reintentar el mismo envío no duplica movimientos. Mantener entregas parciales, edición e historial en la ficha de la orden.

**Restricciones:** solo desarrollo y datos de prueba. No instalar, modificar órdenes reales, regenerar el paquete pendiente ni publicar en GitHub durante esta tarea. Sin dependencias nuevas. Recepción/admin confirman; el técnico retoma manualmente cuando todos los repuestos están entregados.

- [x] Pruebas rojas de vista simple, permisos, entrega conjunta y cambios concurrentes.
- [x] Servicio transaccional y botón por equipo, con estado de guardado/error y sin doble envío.
- [x] Pruebas unitarias, compilación y flujo real de desarrollo con Vite, PostgreSQL aislado y navegador en PC/móvil.
- [x] Revisión final y capturas del resultado. Mantener producción sin cambios.

## Evidencia

- `npm test`: 802 pruebas aprobadas. Compilación y lint con salida 0; lint conserva tres advertencias anteriores.
- `node scripts/verify-local.mjs --reception --parts-development`: aprobado. Vite de desarrollo en 5177, API en 8181 y PostgreSQL descartable. Sin conexión de pruebas a producción. Incluye 20 comprobaciones del flujo general y restauración de copias antiguas.
- Entrega conjunta: permisos, cambio de técnico, cantidades y solicitudes obsoletas rechazados sin entregas parciales; fallo forzado en la segunda pieza revierte también la primera. Entregas parciales anteriores conservadas. Dos peticiones concurrentes/reintentos dejan un solo movimiento por pieza y una sola entrada de historial.
- Navegador: equipo y todas sus piezas con iconos, un botón sin ventana adicional, retiro de la fila al entregar y continuación manual del técnico. PC y móvil sin desbordes. Respuesta perdida seguida de corrección desde otra recepción: se reintenta el cuerpo original sin duplicados y una nueva confirmación puede registrar la entrega.
- Revisión final sin bloqueos. Tipos de equipo personalizados usan un icono genérico; los regresos de externo pendientes de resolución no aparecen como entregables. UI y API comparten `canManageParts`.
- Capturas: `test-results/reception/parts-desktop.png` y `test-results/reception/parts-mobile.png`. Entorno de pruebas cerrado y eliminado. Sin instalar, cambiar el paquete pendiente ni subir estos cambios a GitHub.

## Refinamiento visual del 27/11

- Una tarjeta por equipo, con cabecera del dispositivo, repuestos debajo y técnico/botón al pie. Cuadrícula adaptable a una columna en celular, sin cambiar la operación de entrega.
- Todos los repuestos usan el mismo icono Lucide `Package`, según la indicación del usuario. Cantidad pendiente visible a la derecha.
- 803 pruebas aprobadas, compilación y lint con salida 0. Flujo real en Vite de desarrollo, PostgreSQL aislado y navegador aprobado; se comprobó que los repuestos quedan debajo de la cabecera y la acción debajo de las piezas.
- Capturas de PC y móvil actualizadas. La vista habitual de desarrollo sigue en `http://localhost:5175/recepcion`; no se instaló ni publicó este refinamiento.

## Prueba con muchos equipos del 27/11

- Se dejaron 12 equipos ficticios adicionales en la base `service_center_development`, con 3 a 8 tipos de repuesto por equipo (62 entradas nuevas). Son 13 tarjetas y 63 entradas contando el ejemplo anterior. No se modificaron órdenes reales.
- La prueba con rueda de desplazamiento detectó que el panel recortaba la lista. `sc-parts-panel` y `sc-parts-workspace` ahora limitan la altura y permiten desplazarse internamente hasta el último botón.
- Comprobación real en 1440, 820 y 390 píxeles: último equipo accesible y sin desbordes horizontales. Capturas en `test-results/parts-cards-many/desktop.png`, `tablet.png` y `mobile.png`.
- 803 pruebas y compilación aprobadas. El circuito PostgreSQL/Vite aislado también pasó, incluida una regresión de muchas tarjetas con ocho repuestos y desplazamiento real hasta el final en PC/celular.
- Los ejemplos siguen visibles en desarrollo. Sin instalación ni publicación de estos cambios.

## Prueba visual compacta

- A pedido del usuario, se muestra en desarrollo la alternativa recomendada: repuestos en dos columnas en PC/tablet y una en celular, tarjetas con altura natural e iconos de caja uniformes.
- Verificado con los mismos 13 equipos/63 entradas: sin desbordes y último botón accesible a 1440, 820 y 390 píxeles. La altura de la lista en PC pasa de 2630 a 1832 píxeles con los mismos datos.
- Cinco pruebas del componente y compilación aprobadas. Es un ajuste visual; no cambia la entrega conjunta.
- Capturas en `test-results/parts-cards-compact/desktop.png` y `mobile.png`. Las capturas anteriores se conservaron como `before-desktop.png` y `before-mobile.png` en esa carpeta. Sin instalar ni publicar.

## Prueba integrada con las demás pestañas

- Ante la preferencia de mantener el diseño del sistema, la prueba vigente en desarrollo usa filas a todo el ancho, buscador nativo fijo, tipografía y separadores existentes. Equipo y repuestos debajo; técnico y entrega a la derecha en PC y al pie en celular.
- Sin tarjetas elevadas ni iconos decorativos grandes. Los repuestos conservan el icono uniforme de caja y la cantidad; sigue existiendo un botón por equipo.
- Verificación visual con los 13 equipos: distribución válida, sin desbordes y último botón accesible en PC/tablet/celular. Cinco pruebas del componente y compilación aprobadas.
- Capturas en `test-results/parts-native-list/desktop.png` y `mobile.png`. Continúa como prueba local en `http://localhost:5175/recepcion`, sin instalar ni publicar.
