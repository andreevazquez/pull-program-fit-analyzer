# Deck outline · Planning Crew

## Slide 1 · De recomendación a decisión auditable
**Pull Program Fit + Planning Crew**

Subtítulo: Engine determinístico, evidence local y audit trail.

## Slide 2 · La pregunta ejecutiva
**¿Qué cambia, por qué cambia y qué riesgo queda abierto?**

No mostrar una lista de features. Mostrar la decisión como cadena de evidencia.

## Slide 3 · Arquitectura
`Parts + demand → Engine MCP → RAG local → Supply Risk → Planning Decision → Audit`

Nota: sample sintético; no se envían datos reales.

## Slide 4 · La oficina
Tres estaciones:

- Valeria · Supply Risk Lead
- Mateo · Planning Decision Lead
- Lucía · Audit Lead

La animación reproduce eventos, no actividad inventada.

## Slide 5 · Supply Risk
Exception discovery, lead-time exposure y supplier risk.

Evidencia: eventos #02–#06.

## Slide 6 · Planning Decision
Parts change-only, recommendation explanation y supplier agreement.

Evidencia: eventos #07–#17.

## Slide 7 · El conflicto es visible
`vmi_min_lead_time_weeks_AY`

El sistema conserva el conflicto documental y lo eleva al Audit.

## Slide 8 · Audit
23/23 números revalidados; 0 fail; 1 warning.

Evidencia: eventos #18–#29.

## Slide 9 · Por qué importa
La salida no es solo “VMI” o “MRP”:

- recomendación;
- razones;
- evidencia;
- riesgo residual;
- trazabilidad.

## Slide 10 · Roadmap
1. Offline: trazabilidad local.
2. Mock: probar el contrato del modelo.
3. Live: conectar Claude con presupuesto controlado.
4. Operación: conectar fuentes reales solo después de validar governance.

## Nota de costo
La demo de hoy no usa Anthropic. El diseño conserva el mismo Control Room para live, pero limita el uso futuro a contexto mínimo, tools determinísticas y turns acotados.
