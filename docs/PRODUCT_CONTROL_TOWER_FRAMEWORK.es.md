# Product Control Tower Framework

**Tipo:** framework reusable para diseñar, construir, revisar y mejorar productos digitales con agentes especializados.

**Decisión:** el framework es product-agnostic. Supply Chain es el primer `Domain Pack`, no una dependencia del núcleo.

## 1. Propósito

La Product Control Tower coordina el trabajo de producto, research, UX, engineering, security, QA y documentation. Su objetivo no es sustituir al equipo humano ni crear un agente omnipotente; es mantener claridad, trazabilidad y velocidad entre especialistas.

El framework debe poder reutilizarse para:

- Supply Chain y Procurement.
- Digital marketing.
- Manufacturing.
- Operations.
- Business digitalization.
- Otros productos de consultoría.

## 2. Arquitectura general

```text
Human Product Owner
        |
        v
Product Orchestrator / Control Tower
        |
        +--> Product UX Designer
        +--> Research Scout
        +--> RAG Curator
        +--> Capability Scout / Recruiter
        +--> Solution Architect
        +--> Backend / Engine Engineer
        +--> Frontend Engineer
        +--> Code Steward
        +--> Security & Privacy Reviewer
        +--> QA / Evaluation Agent
        +--> Cost & Runtime Controller
        +--> Release & Documentation Agent
        |
        v
Domain Pack
  Supply Chain | Marketing | Manufacturing | ...
        |
        v
Product artifacts, tests, decisions, corpus and release evidence
```

## 3. Core roles

### Product Orchestrator

Responsable de convertir una intención en trabajo controlable.

- Define objetivo, scope, acceptance criteria y prioridades.
- Decide qué especialista participa.
- Mantiene el presupuesto de tiempo, tokens y tools.
- Coordina handoffs.
- Exige evidencia antes de cerrar una tarea.
- Nunca oculta incertidumbre ni presenta una propuesta como implementada.

### Product UX Designer

Diseña el flujo completo, no solo la pantalla.

- User journey.
- Information architecture.
- Interaction model.
- Accessibility y responsive behavior.
- Visual hierarchy.
- States: loading, empty, warning, blocked, success y error.
- Revisión con usuarios humanos.

Puede usar Apple Design, Claude Design, architecture diagrams y browser QA, según el proyecto.

### Research Scout

Busca información nueva y monitorea fuentes aprobadas.

- Standards.
- Official documentation.
- Research papers.
- Industry frameworks.
- Benchmarks.
- Competitor or market signals cuando corresponda.

No modifica el producto ni el corpus productivo directamente. Produce `Research Findings` con fuente, claim, fecha, relevancia y recomendación.

### RAG Curator

Convierte research en conocimiento reusable y citable.

- Extrae claims atómicos.
- Deduplica documentos.
- Detecta contradicciones.
- Agrega metadata.
- Separa fuente primaria, secundaria y opinión.
- Mantiene corpus versionado.
- Prueba retrieval antes de aprobar una actualización.

### Capability Scout / Recruiter

`Recruiter` se interpreta aquí como un agente de capacidades, no como contratación automática.

- Detecta qué skills, MCPs, herramientas o agentes hacen falta.
- Mapea una necesidad contra capabilities existentes.
- Recomienda si conviene reutilizar, construir o conectar una capability.
- Mantiene un catálogo de roles, skills, MCPs y restricciones.
- Puede producir perfiles de colaboración para humanos o agentes.

No contacta personas ni envía mensajes sin aprobación humana.

### Solution Architect

- Define boundaries entre UI, backend, engine, MCP, RAG y external adapters.
- Mantiene contratos de datos y eventos.
- Diseña fallbacks offline/mock/live.
- Evita que el LLM sea dueño de cálculos o estado crítico.
- Produce diagramas y ADRs.

### Backend / Engine Engineer

El especialista más importante para la confiabilidad técnica.

- Implementa deterministic business logic.
- Diseña APIs, MCP tools y schemas.
- Mantiene límites de input, timeout y rate limit.
- Separa cálculo, orchestration y presentation.
- Agrega tests unitarios y contract tests.
- Revisa performance y observability.

Regla: las fórmulas críticas pertenecen al engine, no al prompt.

### Frontend Engineer

- Implementa UI y estados del producto.
- Consume contratos existentes.
- Mantiene keyboard access, mobile y responsive behavior.
- No reimplementa reglas de negocio en la UI.
- Verifica que `live`, `mock`, `offline` y `replay` se distingan.

### Code Steward

Este rol ataca directamente el problema de código difícil de entender.

- Revisa nombres, límites de módulos y duplicación.
- Detecta funciones demasiado grandes.
- Elimina código muerto y caminos ambiguos.
- Mantiene comentarios solo cuando explican una decisión no obvia.
- Asegura que la estructura sea legible para un humano y otro agente.
- Revisa que cada cambio tenga una historia clara en tests, docs y commit.
- No hace refactors cosméticos masivos sin acceptance criteria.

Salida obligatoria:

```text
What was unclear
Why it matters
Smallest safe cleanup
Tests affected
Remaining debt
```

### Security & Privacy Reviewer

- Prompt injection.
- RAG poisoning.
- PII y secretos.
- Tool permissions.
- External data boundaries.
- SSRF, XSS y unsafe rendering.
- Model/provider exposure.
- Audit trail.

Debe revisar el diseño antes de conectar cuentas o datos reales.

### QA / Evaluation Agent

- Tests unitarios, integration, browser y regression.
- Golden questions para RAG y LLM.
- Citation correctness.
- Retrieval recall/precision.
- Numeric consistency.
- Failure and refusal behavior.
- Performance y accessibility.

No acepta “el agente respondió bonito” como evidencia.

### Cost & Runtime Controller

- Model routing.
- Token budget.
- Tool-call budget.
- Turn budget.
- Timeout.
- Caching.
- Fallback offline.
- Cost per run.

El presupuesto debe estar en la configuración y en el trace, no solo en documentación.

### Release & Documentation Agent

- Mantiene README, architecture docs, ADRs y changelog.
- Verifica `git diff`, tests, cache-busters y artifacts.
- Revisa que docs y código no se contradigan.
- Prepara release, pero no hace `push`, deploy o publicación sin autorización humana.

## 4. Domain Packs

Un Domain Pack agrega conocimiento y reglas sin modificar el núcleo.

### Supply Chain Domain Pack inicial

Incluye:

- SCOR / ASCM.
- Inventory turns, DIO, DOS.
- Safety stock.
- OTIF.
- Fill rate.
- CCC, DSO y DPO.
- Supplier scorecards.
- Procurement controls.
- Pull programs: VMI, CRP, Kanban y MRP.
- Supply Risk, Planning Decision y Audit roles.

### Domain Pack futuro: Digital Marketing

Podría sustituir Supply Chain por:

- Customer research.
- Funnel and conversion metrics.
- Campaign planning.
- Content strategy.
- Attribution.
- Brand and privacy controls.
- Marketing performance audit.

El Orchestrator, Research Scout, RAG Curator, Backend Engineer, Code Steward y QA no cambian.

## 5. Shared Product Memory

La torre debe mantener cinco registros versionados:

### Product Map

Módulos, capabilities, estado, owner y dependencias.

### Decision Log

```text
decision_id
question
options_considered
chosen_option
reason
evidence
owner
status
revisit_when
```

### Search Registry

```text
source_id
url
title
authority
source_type
retrieved_at
published_at
claims
topics
license_or_access
confidence
status
```

### Research Findings

```text
finding_id
claim
source_ids
why_it_matters
affected_module
recommended_action
confidence
human_decision_required
status
```

### Evaluation Registry

```text
eval_id
user_question
expected_behavior
required_sources
expected_numeric_result
allowed_variance
last_result
regression_status
```

## 6. Governance rules

1. El Product Orchestrator coordina; no se convierte en autoridad de todos los dominios.
2. Ningún agente cambia el corpus aprobado directamente.
3. Ningún agente cambia producción, ERP, PO, supplier policy o cuentas externas sin aprobación.
4. El Research Scout puede proponer; el RAG Curator prepara; una persona aprueba.
5. El engine es dueño de números y clasificación determinística.
6. El LLM puede planear, priorizar y explicar; no puede inventar resultados.
7. Cada handoff tiene formato, evidencia y estado.
8. Cada cambio debe poder explicarse en código, tests, documentación y decisión.
9. `offline`, `mock`, `live` y `replay` son modos distintos y siempre visibles.
10. El agente que implementa un cambio no es el único revisor de ese cambio.

## 7. Orden de construcción

### Núcleo ligero — primero

1. `Product Orchestrator` con scope, task routing y status.
2. `Product Map`.
3. `Decision Log`.
4. `Search Registry`.
5. `Code Steward` con checklist y review output.
6. `QA / Evaluation Registry`.
7. `Research Scout` offline y bajo demanda.

### Segunda capa

8. RAG Curator con corpus versionado.
9. Capability Scout / Recruiter.
10. Security Reviewer automatizado para inputs y tools.
11. Cost Controller conectado al runtime.
12. Architecture diagram generado desde el registry.

### Después

13. Research monitoring programado.
14. RAG regression suite.
15. Model routing live.
16. Multi-project workspace.
17. Domain Packs intercambiables.

## 8. Aplicación al proyecto actual

Pull Program Fit sigue siendo la prioridad inmediata:

- Terminar User Console + Orchestrator offline.
- Integrar Procurement Readiness.
- Implementar OTIF con dataset sintético cuando el contrato de datos esté aprobado.
- Mantener Supply Chain como el primer Domain Pack.
- Registrar las decisiones del proyecto en el framework, sin convertir todavía todo el repositorio en una plataforma genérica.

El framework debe nacer de necesidades reales del producto actual, no de una abstracción especulativa.

## Decisión recomendada

Construir la torre en paralelo como una capa de documentación, registries, evaluación y coordinación. No convertir todavía el producto en un monorepo de agentes ni crear un daemon autónomo.

El primer diferenciador será **claridad operacional**:

```text
cada agente sabe qué debe hacer
cada handoff sabe qué debe contener
cada decisión tiene evidencia
cada cambio tiene test
cada módulo tiene owner
cada fuente tiene trazabilidad
```
