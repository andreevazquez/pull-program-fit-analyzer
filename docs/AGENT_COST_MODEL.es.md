# Agent Routing & Cost Model

**Estado:** política inicial para la Product Control Tower.

## 1. Qué debe hacer cada sistema

### Hermes

Usar Hermes como Product Orchestrator cuando se necesite:

- Entender la intención del Product Owner.
- Coordinar varios agentes o herramientas.
- Investigar fuentes externas.
- Usar browser y verificar una UI real.
- Mantener contexto entre producto, framework y decisiones.
- Pedir aprobaciones antes de publicar o tocar sistemas externos.
- Reconciliar resultados de Codex, research y QA.

### Codex

Usar Codex como Engineering Worker cuando el trabajo requiera:

- Leer muchos archivos del repo.
- Implementar cambios multi-file.
- Ejecutar tests y corregir fallas.
- Trabajar en worktrees separados.
- Hacer debugging con ciclos rápidos.
- Refactorizar código existente.
- Revisar un diff como segundo agente.
- Preparar cambios repetibles dentro del codebase.

Codex no debe decidir por sí solo el product scope, cambiar una fórmula de negocio sin contrato, publicar, hacer deploy ni modificar un sistema externo sin aprobación.

### Anthropic / Claude Haiku

Usar el modelo live del Planning Crew únicamente para:

- Orquestar una pregunta de supply chain.
- Elegir el orden de tools read-only.
- Priorizar evidencia.
- Redactar una respuesta ejecutiva.

El engine local conserva autoridad sobre números, clasificación, excepciones, fórmulas y audit verdict.

### Modelo local

Usar modelo local para:

- Clasificación de documentos.
- Extracción de claims.
- Detección preliminar de duplicados.
- Etiquetado de topics.
- Preparación de prompts.
- Tareas donde un error no cambie una decisión.

## 2. Routing inicial por rol

| Rol | Worker recomendado | Modelo / nivel | Motivo |
|---|---|---|---|
| Product Orchestrator | Hermes | razonamiento alto | Coordina producto y evidencia |
| Product UX Designer | Hermes + Codex | Hermes para criterio; Codex para código | Separa diseño de implementación |
| Research Scout | Hermes / web tools | research-first | Necesita fuentes y citations |
| RAG Curator | Codex + local | bajo/medio | Parsing, metadata y dedupe repetibles |
| Capability Scout | Hermes | medio | Decide skills, MCPs y adapters |
| Solution Architect | Hermes + Codex | alto | Decisión primero, validación en repo después |
| Backend / Engine Engineer | Codex | alto | Cambios multi-file, tests y runtime |
| Frontend Engineer | Codex + browser | medio/alto | Implementación y verificación visual |
| Code Steward | Codex distinto al implementador | medio/alto | Revisión independiente del diff |
| Security Reviewer | Codex + Hermes | alto | Código y threat model requieren doble revisión |
| QA / Evaluation | Codex | medio | Ejecuta suites y añade regresiones |
| Cost Controller | Hermes + scripts | determinístico | Los números de costo no deben depender del LLM |
| Release / Docs | Codex prepara; Hermes verifica | medio | Release reproducible con aprobación humana |
| Supply Chain Domain Expert | Hermes + local engine | domain-first | El engine y las fuentes mandan |

## 3. Model selection

No se fija un model ID en el framework sin consultar la disponibilidad del cliente instalado.

### Codex

- **Modelo fuerte / reasoning alto:** arquitectura difícil, debugging entre módulos, seguridad y revisión final.
- **Modelo equilibrado:** implementación normal, tests, documentación técnica y refactor.
- **Modelo económico:** extracción, boilerplate controlado y tareas de bajo riesgo.

La disponibilidad exacta y el consumo dependen de si Codex corre con la cuenta ChatGPT o con API key. No se debe mezclar el costo incluido de la suscripción con el costo por tokens de la API.

### Planning Crew live

Para la demo, el punto de partida es `claude-haiku-5-5`, sujeto a disponibilidad y saldo confirmados. La tarifa consultada para prompts de hasta 100K tokens es aproximadamente:

```text
$0.10 / MTok input
$0.50 / MTok output
```

### Codex API reference estimate

La tarifa consultada para `gpt-5.3-codex` es aproximadamente:

```text
$1.75 / MTok input
$14.00 / MTok output
$0.175 / MTok cached input
```

Estos precios son referencias de API. Codex usando una suscripción ChatGPT se mide por límites/credits del plan y no debe estimarse como si fuera API.

## 4. Estimación inicial

Supuestos de planeación, no consumo observado:

```text
Codex implementation:
100,000 input tokens + 20,000 output tokens

Codex review:
60,000 input tokens + 10,000 output tokens

Haiku live run:
60,000 input tokens + 8,000 output tokens
```

Estimación con las tarifas anteriores:

| Escenario | Estimación |
|---|---:|
| 1 Codex implementation | $0.455 |
| 1 Codex review | $0.245 |
| 10 implementations + 5 reviews | $5.775 |
| 1 Planning Crew live run | $0.010 |
| 30 Planning Crew live runs | $0.300 |

Estos números suben si se manda el repo completo, se repite contexto sin cache o se permiten demasiados turns. El objetivo es enviar solo el contexto mínimo y reutilizar cache cuando exista.

## 5. Presupuestos duros iniciales

### Codex task

```text
max_turns: 8
max_tool_calls: 30
max_wall_time_minutes: 20
max_files_changed: 12 unless approved
required_test_command: project-defined
review_required: true for production code
```

### Planning Crew live run

```text
max_turns: 5
max_tool_calls: 12
max_input_tokens: 60,000 target
max_output_tokens: 8,000 target
timeout: 120 seconds
model_call: opt-in
fallback: offline
external_writes: false
```

### Research Scout run

```text
max_sources: 10
max_pages_extracted: 10
max_new_claims: 25
corpus_write: proposal only
human_approval: required
```

## 6. Telemetry obligatoria

Cada ejecución debe registrar en `trace.json` o en el cost registry:

```text
run_id
worker
provider
model
mode: offline | mock | live | replay
input_tokens
cached_input_tokens
output_tokens
tool_calls
turns
latency_ms
estimated_cost_usd
actual_cost_usd (when provider reports it)
budget_usd
budget_status
fallback_used
```

El costo debe calcularse con una función determinística:

```text
cost = input_tokens / 1,000,000 × input_rate
      + cached_input_tokens / 1,000,000 × cached_rate
      + output_tokens / 1,000,000 × output_rate
```

## 7. Reglas de optimización

1. Ejecutar engine, RAG local y tests antes de llamar a un modelo externo.
2. Usar Codex para construir y revisar código, no para decidir product scope.
3. Usar dos agentes distintos para implementación y review.
4. Mandar al LLM solo el resumen determinístico y evidencia necesaria.
5. Cachear system prompt, tool schemas y corpus estable.
6. No mandar CSVs completos si el engine puede producir un resumen filtrado.
7. Cortar la corrida si supera turns, tools, tokens, timeout o presupuesto.
8. Fallback automático a offline cuando falle el modelo live.
9. Registrar costo estimado antes y costo real después.
10. No declarar un modelo `live` si la ejecución no ocurrió realmente.

## 8. Recomendación para Pull Program Fit

### Ahora

```text
Hermes: Product Orchestrator
Codex: implementación y tests del User Console / Procurement Readiness
Codex distinto: Code Steward review
Local: clasificación y preparación de corpus
Anthropic: apagado
```

### Después de validar offline

```text
Hermes: routing y aprobación
Claude Haiku: una corrida live pequeña
Engine/MCP: números y tools read-only
Audit: puede bloquear la respuesta
```

### Alternativa

Usar Codex para casi toda la implementación y reservar Hermes para coordinación. Es más barato para una fase puramente de código, pero se pierde parte de la verificación browser, research y control de producto que Hermes puede mantener en una sola conversación.

## 9. Regla de decisión

El worker más barato que pase la calidad requerida hace el trabajo. Si falla la evaluación, se escala al siguiente nivel; no se empieza siempre con el modelo más caro.
