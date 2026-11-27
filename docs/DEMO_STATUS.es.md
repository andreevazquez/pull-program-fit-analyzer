# Demo ejecutivo — seguimiento de trabajo

**Fecha objetivo:** lunes 30 de noviembre de 2026, 10:00 a. m. (Ciudad de México).

**Actualizado:** viernes 27 de noviembre de 2026, 10:54 a. m. (CST), después del cierre P1, la revisión independiente y el release local v27.

**Alcance:** demo local con agentes, MCP y RAG sobre datos sintéticos; decisiones y cálculos defendibles ante un VP y arquitectos de Claude.

Este archivo es la fuente local de seguimiento del proyecto. Actualizarlo cuando cambien estado, responsable, evidencia o bloqueo; no confundir planes con resultados ni incluir secretos, datos personales o archivos reales de clientes. El estado Git y las pruebas deben comprobarse de nuevo antes de actuar. No hacer push, deploy, publicaciones ni enviar mensajes sin autorización expresa de Ricardo.

## Semáforo

- **Verde:** terminado y verificado con evidencia vigente.
- **Amarillo:** en curso o construido sin validación completa.
- **Rojo:** bloqueado o con fallas relevantes.
- **Gris:** no iniciado.

## Estado y plan (fechas tentativas)

| Entregable | Jue 26 | Vie 27 | Sáb 28 | Dom 29 | Estado y evidencia |
|---|:---:|:---:|:---:|:---:|---|
| Analyzer y engine de referencia | ■ | | | | Verde: `node scripts/release.mjs` pasó 19 suites sobre el estado actual y dejó cache-busters en `v=27`. |
| Tres roles, MCP y RAG local | ■ | ■ | | | Amarillo: prototipo CLI verificado en `offline`/`mock`; las protecciones P1 de cifras, entidad, unidad, value kinds y urgencia de what-if fueron auditadas. Aún no es un demo `live` validado. |
| Corregir y auditar P1/P2 | ■ | ■ | | | Verde para P1: `test/crew-numeric-verification.mjs` 76/76, pruebas de crew/verifier y revisión independiente de Sonnet cerraron el flujo de urgencia/mitigación. P2 y la prueba `live` permanecen pendientes. |
| Validar Claude Code + MCP en vivo | | ■ | ■ | | Gris: pendiente; sin afirmar que los tres roles o handoffs ya funcionan bajo Claude Code. |
| Agent Control Room | | | ■ | ■ | Gris: concepto visual de eventos reales; no implementado ni probado. |
| Suite completa, seguridad y documentación | | ■ | ■ | ■ | Amarillo: release local pasó 19 suites y la documentación se reconcilió con esa evidencia; falta commit/push y verificación remota de CI/deploy. |
| Guion, ensayo y fallback | | | | ■ | Gris: pendiente; el fallback offline debe etiquetarse como no generativo. |

## RACI

R = ejecuta; A = responsable de la decisión o aceptación; C = consultado; I = informado. Los agentes no sustituyen la aprobación humana de Ricardo.

| Actividad | Ricardo | Hermes | Claude Code | Codex |
|---|:---:|:---:|:---:|:---:|
| Objetivo y alcance | A | R | C | C |
| Implementación normal | A | C | R | I |
| Auditoría de cambios escritos por Claude | I | A | I | R |
| Corrección temporal por Codex ante bloqueo | A | C | Revisor independiente pendiente | R |
| Aceptación del demo y decisión de publicar | A | R | C | C |

Quien implementa una modificación nunca es su único revisor. Si se cambian roles por cuota, registrar quién hizo cada cambio y quién debe revisarlo.

## Riesgos y decisiones

1. **P1 cerrado en alcance:** el verificador cubre cifras, etiquetas, entidad, unidad, value kinds y urgencia/mitigación de what-if por parte y supplier. Las rutas de truncamiento fallan de forma conservadora. Una revisión independiente de Sonnet declaró `CERRADO P1`. El análisis sigue siendo léxico y fail-closed; no demuestra semántica humana completa.
2. **Pendientes posteriores:** P2 y la validación `live` siguen abiertos. La regla de herramientas prohibidas, evidencia, fallas y cobertura deben revalidarse por hallazgo antes de declararse cerradas fuera del alcance P1.
3. **Cuota Claude:** la última corrida terminó al alcanzar el límite de cinco horas; se reportó reapertura a las 11:50 a. m. del 26 de noviembre (Ciudad de México). Verificar disponibilidad antes de reanudar; no reintentar en bucle.
4. **Privacidad y seguridad:** solo datos sintéticos en el demo. Si se utiliza un LLM externo, los prompts y resultados enviados salen de la máquina; no cargar datos reales. No asumir que un prompt bloquea toda prompt injection.
5. **Experiencia:** el Control Room debe mostrar eventos reales y distinguir live, mock, offline y replay; nunca simular actividad como si fuera ejecución real.
6. **Alcance técnico:** la ruta actual del crew es CLI; no asumir que la web la ejecuta. Docker y automatización de loops siguen pendientes de decisión y no bloquean por sí solos un demo local seguro.

## Próximos pasos

1. **Commit y CI remoto:** revisar diff, crear commit y hacer push solo con autorización de Ricardo; comprobar GitHub Actions y el deploy por lectura remota.
2. **Hermes + Claude:** probar un flujo pequeño de Claude Code + MCP en `live`, solo con datos sintéticos, una API key configurada y traza etiquetada `live`.
3. **Implementador designado:** priorizar el siguiente hallazgo P2 por incrementos, con regresión previa y auditoría de autor distinto.

## Handoff

Usar `handoff-seguro` para transferir una tarea con repo, branch, HEAD, cambios, evidencia, responsable y revisor. El handoff no reemplaza este tablero ni autoriza acciones nuevas. Mantener handoffs con datos sensibles fuera del repo.
