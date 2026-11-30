# Siguiente sprint — Planning Crew y Procurement Readiness

## Pendientes acordados para la siguiente fase/sprint

La Fase 4 quedó cerrada localmente con datos sintéticos, focused tests, revisión independiente de Codex y `node scripts/release.mjs`. Estos pendientes no bloquean el cierre y pasan a Fase 5 o al siguiente sprint:

- **OTIF / Fill Rate / CCC:** reemplazar los datasets sintéticos por exportaciones reales controladas y mantener la etiqueta de calidad (`synthetic`, `partial`, `proxy` o `unavailable`) cuando aplique.
- **Supplier evidence:** ampliar comunicaciones sintéticas a más escenarios y definir el mapeo con evidencia real sin enviar correos ni ejecutar supplier actions.
- **SSE y routing de intents:** evaluar trace streaming y ampliar el router de preguntas sin convertir el bridge en backend live por defecto.
- **Cost dashboard:** hacer visible el presupuesto de turns, tool calls e input tokens por corrida.
- **Hardening fuera de localhost:** diseñar el siguiente límite de exposición antes de permitir un runtime remoto.

## Relación con handoff / hand-on

Este archivo es el índice local de continuidad. Se usa junto con los mecanismos de `handoff` y `hand-on` que ya existen en cloud y Codex para transferir trabajo, dividir tareas y retomar la ejecución cuando se agota el contexto o los tokens. No duplica esos registros ni crea un sistema paralelo.

Al cerrar cada fase, actualizar aquí únicamente:

- pendientes que pasan a la siguiente fase o sprint;
- decisión tomada y motivo;
- evidencia de tests, review y deploy;
- siguiente acción concreta para la próxima carga.

El handoff/hand-on externo conserva el detalle operativo de la sesión y sus splits de trabajo.

## Regla de alcance

Cerrar primero la integración offline local ya implementada. No adelantar los pendientes anteriores durante Fase 5 salvo que una corrección sea pequeña, aislada y no agregue ruido al objetivo de live controlado.

## Cierre de Fase 4

- Synthetic POs/order lines: 24 líneas; supplier communications locales: 11 registros; sin emails reales ni acciones externas.
- KPIs determinísticos: OTIF 71.4%, unit fill 98.7%, line fill 81.8%, late delivery 23.8%, promise coverage 66.7% y CCC 48.5 días.
- Excepciones: late/partial/open/missing promise/unknown part/unknown supplier/supplier mismatch/price variance/invalid unit cost/quantity/date; `impact_usd` permanece separado de `working_capital_usd`.
- EN/ES parity de la User Console y Procurement readiness verificada.
- Evidencia: `node test/procurement.mjs`, `node test/control-room.mjs`, `node scripts/release.mjs` y revisión Codex sin hallazgos abiertos después de corregir los P2/P1.

## Cierre de Fase 5

- Runtime guardrails centralizados en `mcp/crew-runtime.mjs`: modos cerrados `LIVE/OFFLINE/MOCK/REPLAY`, provenance explícito, endpoint Anthropic fijo y opt-in live obligatorio.
- Budgets verificables: turns por role, tool calls por role, input tokens y cost cap solo cuando el caller entrega pricing explícito; no se adivinan precios.
- `REPLAY` valida schema, tamaño, contenido key-like, request digest y `corpus_sha256`; nunca usa red.
- El bridge web permanece `OFFLINE`, local, read-only y sin acceso al modo live.
- Budget/refusal/error genera resultado estructurado, conserva trace y no publica secrets en transcripts.
- Evidencia: `node scripts/release.mjs`, `test/crew.mjs`, `test/crew-runtime.mjs`, suite completa y revisión independiente de Codex sin hallazgos abiertos.

## Siguiente acción: Fase 6

Validar el flujo final de demo y hacer el gate manual de una única corrida `LIVE`, solo con autorización explícita y datos sintéticos. La corrida real de Anthropic no se ejecutó durante Fase 5.

## Estado al cierre de Fase 3

- User Console conectada al bridge local offline.
- Trace incremental y reporte final verificados.
- Fallback determinístico verificado cuando el bridge no está disponible.
- CORS, CSP, TTL de jobs, routing case-insensitive y regresión CI cubiertos.
- No existe una corrida live de Anthropic validada; el runtime sigue etiquetado como `OFFLINE`.
