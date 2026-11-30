# Siguiente sprint — Planning Crew y Procurement Readiness

## Pendientes acordados

Estas piezas quedan fuera del cierre actual de la Fase 3 y se mantienen como trabajo del siguiente sprint:

- **OTIF:** implementar con dataset sintético y contrato de datos aprobado: promise date, actual delivery date y delivered quantity.
- **Fill Rate:** sustituir el proxy actual por un indicador basado en order lines, ordered quantity y delivered/received quantity.
- **CCC:** completar el cálculo cuando existan DSO y DPO; no presentar `CCC = DIO` como indicador completo.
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

Cerrar primero la integración offline local ya implementada. No iniciar estas piezas durante este sprint salvo que una corrección sea pequeña, aislada y no agregue ruido al cierre.

## Estado al cierre de Fase 3

- User Console conectada al bridge local offline.
- Trace incremental y reporte final verificados.
- Fallback determinístico verificado cuando el bridge no está disponible.
- CORS, CSP, TTL de jobs, routing case-insensitive y regresión CI cubiertos.
- No existe una corrida live de Anthropic validada; el runtime sigue etiquetado como `OFFLINE`.
