# External Return Budget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans for the external workflow; metrics frontend is an independent delegated task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Regreso guiado, aprobación del nuevo presupuesto antes de derivar, y métricas para recepción.
**Architecture:** Estados existentes con destino persistente de presupuesto; una operación atómica registra resultado y decisión del regreso. Reutilizar edición, confirmación, retiro y métricas existentes.
**Tech Stack:** React, Express, Prisma/PostgreSQL, Vitest, Puppeteer.
**Spec:** ../specs/2026-11-23-external-return-budget-design.md

## Global Constraints
- Preservar trabajo local, sin commits/reset. Reutilizar checkout actual por continuidad con instalación y árbol sucio.
- Sin dependencias nuevas. Solo recepción/admin recibe, reabre o cambia el destino. No aprobar ni avisar órdenes reales.
- Nueva versión con copia previa e integridad. Nunca ejecutar tools/apply-maintenance.ps1.

## Review Focus
- Presupuesto cambiado después de Listo invalida aviso/aprobación; equipos anteriores se excluyen.
- Aprobado para externo no se filtra al taller ni permite enviar antes de aprobación.
- Regreso reparado con importe cambiado requiere aprobación; no se inventan cobros en retiros sin reparar.
- Conflictos entre envío, aviso, presupuesto y aprobación dejan datos consistentes.
- Cambio de perfil a técnico retira métricas y datos de presupuestos externos.

## Tasks
- [x] 1. Dominio y esquema: tests rojos en tests/shared/external-return.test.js y tests/domain/order-queue.test.jsx; agregar budgetDestination, migración aditiva y helper compartido para filtro de taller; actualizar colas/FSM y probar.
- [x] 2. API: tests rojos en tests/server/api.test.js; registro de regreso atómico con repaired/decision/fix/price/budgetDestination/rejectedCharge y expected; reapertura y destino en PUT existente; invalidación en Listo; aprobación para retiro y bloqueo de reenvío externo sin aprobación. Auditar cada cambio, conservar cargos y referencias; probar API.
- [x] 3. Pantalla: reemplazar checkbox de regreso por elección obligatoria y decisión condicional; editar trabajo/importe/destino en la misma ventana; reabrir presupuesto; elegir destino en presupuesto/respuesta; envío manual para externo aprobado. Delegado: acceso frontend de métricas; padre habilita API con receptionOnly. Probar navegador sin tocar producción.
- [x] 4. Validar y entregar: tests apropiados, lint/build, PostgreSQL y navegador del paquete; revisión independiente; paquete 1.2.18 con cliente Prisma actualizado y migración; respaldo/instalación/comparación de datos y salud.

## Execution Ledger
- Inicio: instalación 1.2.16. OS0029 ya en presupuesto/Respuesta por corrección auditada, sin aprobación.
- Ruling: destination default taller para datos previos; se elige destino en la respuesta de presupuesto existente, evitando adivinar en una migración.
- Ruling: guardar retiro sin reparar conserva presupuesto previo como referencia y solicita cargo de retiro explícito; no entrega físicamente el equipo.
- Ruling: otro chat instaló 1.2.17 durante este trabajo; se prepara 1.2.18 sobre ese paquete y con metadatos separados para preservar su instalación y los ajustes móviles.
- Verificación: 647 pruebas unitarias aprobadas. PostgreSQL real: circuito existente de 20 pruebas y escenarios nuevos de carreras, aprobación, reapertura y retiro cero aprobados. Navegador: regreso guiado, reenvío manual, métricas/SSE/cambio de perfil y controles móviles de 18px aprobados. Revisión independiente sin problemas importantes tras corregir versiones de aviso, respuesta y envío.
- Entrega instalada y verificada: 1.2.18-ecb037c12689, payload windows-build-OHqbbr. Respaldo db-1795472398395.dump. Servicios activos y salud HTTPS/LAN correctas. Comparación completa aprobada: 47 órdenes, 60 clientes, 238 eventos de historial y demás tablas conservados, incluidas imágenes y auditoría. Solo se agregó budgetDestination con default taller; no se aprobaron ni avisaron órdenes reales.
