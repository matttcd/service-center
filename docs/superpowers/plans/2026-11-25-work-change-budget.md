# Cambio de trabajo y presupuesto

**Objetivo:** un trabajo distinto no puede heredar el presupuesto del anterior. Usar la edición transaccional existente y la cola Presupuestar, sin nuevos estados ni migraciones.

**Reglas:** normalizar el trabajo antes de comparar; borrar el importe previo si no se informa un importe diferente; conservar un presupuesto nuevo cargado en la misma edición. Invalidar aviso y aprobación, registrar el importe anterior y conservar seña, técnico y ubicación externa. Excluir equipos anteriores y órdenes entregadas. Al volver el ingreso a revisión, quitar el precio anterior sin saltar la revisión técnica.

- [x] Agregar regresiones HTTP para cambio de trabajo, repetición del importe viejo, presupuesto nuevo, concurrencia, normalización y exclusiones; observar fallos.
- [x] Corregir PUT de orden en su transacción existente y la validación de edición con presupuesto pendiente. Mantener el flujo inicial de diagnóstico sin precio.
- [ ] Probar el circuito real: no permite avisar/aprobar hasta presupuestar nuevamente; luego aviso, respuesta y reparación funcionan.
- [x] Ejecutar pruebas pertinentes, lint y compilación. Preparar entrega sobre 1.2.22 preservando configuración local, credenciales y datos; verificar antes de instalar.
- [x] Corregir solo OS0064 si sigue exactamente como fue consultada, con respaldo, control de versión y auditoría; no modificar otros presupuestos reales.
- [x] Pedido añadido: al derivar o enviar a externo, quitar assignedTo y acceptedAt en la misma transacción; incluir aprobación de presupuesto con equipo todavía afuera. Conservar la asignación anterior en el historial.

## Registro

- Pedido explícito del usuario: cambiar trabajo debe quitar presupuesto anterior y pasar a Presupuestar.
- Sin commits ni limpieza del checkout compartido. Nunca ejecutar tools/apply-maintenance.ps1.
- Verificación: 753 pruebas unitarias, lint sin errores, compilación y navegador de edición aprobados. Integridad del paquete y exclusión de secretos aprobadas.
- Límite: circuito PostgreSQL temporal no ejecutado; primer arranque detectó PG_BIN_DIR ausente y la ejecución corregida fue rechazada por el usuario. No repetir ni cambiar de método para eludir ese rechazo.
- Paquete 1.2.23-5856804c3a56 preparado sobre 1.2.22. No modifica esquema, runtimes, dependencias, configuración de acceso ni certificado local.
- Instalación y corrección de OS0064 NO ejecutadas: solicitud de ejecución de tools/deploy-update-1.2.23.ps1 rechazada por el usuario. Producción continúa en 1.2.22; no reintentar por otra vía ni afirmar que está actualizado.
- Ampliación autorizada antes de instalar: permitir derivar desde Presupuestar/Presupuesto sin aprobación únicamente para revisión y cotización. El envío elimina el precio no aprobado, conserva seña, desasigna al técnico interno y no registra aprobación. Reutilizar la selección de externo y el regreso existentes; un regreso reparado sin precio queda en Presupuestar. Proteger menú y confirmación de envío con la versión de presupuesto leída. No reenviar si el equipo ya está físicamente afuera.
- Ampliación terminada: 759 pruebas aprobadas, lint sin errores y build correcto. Navegador real con API de pruebas: menú, confirmación en escritorio y teléfono, selección de externo, envío explícito y regreso con presupuesto de $65000 aún sin aviso ni aprobación. Capturas verificadas en test-results/external-quote. El formulario permite continuar el mismo flujo de regreso existente.
- Paquete anterior sustituido por 1.2.23-c83e21c51d3a, tools/windows-build-8hpoIc/payload. Preparado desde el paquete 1.2.22, con comparación de todos los archivos fuera de servidor/interfaz/versión. Script de instalación actualizado al nuevo hash, NO ejecutado. Usuario indicó explícitamente revisar el flujo antes de instalar; esperar su autorización para instalar. OS0064 sigue sin corregir en producción.
- Instalación autorizada posteriormente con «instala» y completada el 25/11/2026: 1.2.23-c83e21c51d3a. Respaldo previo db-1795642673209.dump. Comparación completa antes/después aprobada: 74 órdenes, 86 clientes y todas las filas previas de las tablas verificadas conservadas. Credenciales y Caddyfile sin cambios. Servicios activos; HTTPS por localhost y taller.gringocelulares.com y HTTP del local correctos.
- OS0064 seguía exactamente como en la consulta: se retiró únicamente el importe anterior de $30000, con historial y auditoría. Quedó en Presupuestar; seña, técnico y demás datos conservados.
- Verificación publicada posterior aprobada con tools/verify-work-budget-production.mjs: salud 1.2.23, HTML y contenido SHA-256 del archivo /assets/index-DoSgsfdr.js coinciden con el paquete. La verificación es de lectura; las únicas escrituras de negocio de esta entrega fueron la corrección auditada de OS0064. El circuito PostgreSQL temporal continúa sin ejecutarse según el rechazo anterior; no se afirma que se haya ejecutado.
