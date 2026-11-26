# Pull Program Fit Analyzer: documento de revisión y auditoría

[English](PROJECT_REVIEW.md)

**Fecha:** 2026-11-26 · **Versión:** v26 (commit `7332728`) · **Autor:** Ricardo Vázquez ([LinkedIn](https://www.linkedin.com/in/ricardovazquez88)) · **Licencia:** MIT

| | |
|---|---|
| Sitio | https://andreevazquez.github.io/pull-program-fit-analyzer/ (espejo en Cloudflare: https://pull-program-fit-analyzer.ricardovazqueztovar.workers.dev/) |
| Repositorio | https://github.com/andreevazquez/pull-program-fit-analyzer |
| Datos | **Solo sintéticos.** Números de parte, fabricantes y proveedores son ficticios. |

---

## 1. Qué es

Es una herramienta de decisión para el dueño de la política de compras en una planta EMS de manufactura electrónica. Recibe una lista de componentes comprados con 26 semanas de demanda y recomienda en qué programa pull va cada parte: **VMI/SMI, CRP, Kanban o quedarse en MRP**.

Para cada parte da:
- los días de inventario (DOS) objetivo;
- cuánto inventario libera el cambio;
- la razón de la recomendación, defendible línea por línea.

El mensaje central: **los programas pull son una decisión de portafolio, y la política es explícita y ajustable.**

Sobre ese motor hay tres formas de usarlo:
- **Aplicación web** estática con vistas por rol (Ejecutivo, Gerente, Planeador).
- **Skill de Claude** que corre el mismo motor sobre una exportación del ERP.
- **Agente de planeación sobre MCP**, que usa el motor como herramientas y escribe un memo de recomendaciones.

## 2. Objetivos y audiencia

| Objetivo | Cómo se cumple |
|---|---|
| Mostrar conocimiento del negocio de supply chain en EMS | Reglas ABC×XYZ, tendencia, lead time, MOQ, safety stock y DOS. Excepciones, frescura de lotes, cobertura de pipeline y propuestas VMI/CRP. |
| Decisión defendible | Cada recomendación trae su razón y el cálculo paso a paso con números reales. |
| Política explícita | Cada parámetro es editable en el panel Policy, y todo se recalcula al instante. |
| Demo para conversaciones profesionales | La revisan VPs que conocen el negocio y no son técnicos, y arquitectos certificados en Claude Code. |
| Profesional y seguro para compartir | Sin backend; datos sintéticos; CSP, SRI, validación de entradas, pruebas en CI y sin secretos en el repo. |

## 3. Alcance construido

| Versión | Fecha | Qué agrega |
|---|---|---|
| v1 | 2026-11-04 | Motor de segmentación y sizing, resumen con KPIs, matriz ABC×XYZ, migración de programas, tabla de partes, detalle por parte, integridad de datos, vista de proveedores, exportar CSV. |
| v1.1 | 2026-11-04 a 11-09 | Story view y deck PowerPoint. Carrying cost, riesgo de faltante, E&O, olas de implementación, escenarios. Vista de impacto en proveedor (sell-in contra sell-through). Capas por rol. Cobertura de pipeline a 13 semanas, scorecard de proveedores, MOQ y LT, roll-up ejecutivo y puente de efectivo. Reclamos de frescura. Bandeja de excepciones con eventos de suministro. Idiomas EN/ES. Endurecimiento de seguridad y rendimiento. |
| v1.2 | 2026-11-14 | Inspirado en Claude for Manufacturing (no es integración oficial): simulación de retraso de proveedor, borrador de propuesta VMI/CRP con revisión antes de enviar, revisión de datos (qué análisis habilitan tus archivos), alias de encabezados de ERP y el motor empaquetado como skill de Claude. |
| v1.3 | 2026-11-26 | Servidor MCP con 7 herramientas y agente de planeación mínimo con Claude Haiku 5.5, más modo offline. Arquitectura en una página (EN/ES). |

Fuera de alcance (decisión explícita): capacidad del proveedor, multi-planta, forecast contra real, login y persistencia más allá de la sesión.

## 4. Arquitectura

```mermaid
flowchart TB
  subgraph Engine["Motor de planeación (js/, módulos ES puros, sin DOM)"]
    SEG["segment.js<br/>ABC/XYZ, tendencia, regla de programa, sizing"]
    EXT["insights · v2 · exceptions · freshness<br/>whatif · proposal · readiness · headers"]
  end
  REF["reference/segment.py<br/>+ expected_results.csv<br/>(fuente de verdad)"] -. "test/check.mjs" .-> SEG
  WEB["Web estática<br/>index.html + js/app.js, layers.js<br/>GitHub Pages / Cloudflare"] --> Engine
  SK["Skill de Claude<br/>claude-skill/ (copia generada del motor)"] --> Engine
  MCP["Servidor MCP<br/>mcp/server.mjs (stdio)"] --> Engine
  AG["Agente de planeación<br/>mcp/agent.mjs (Claude Haiku 5.5)"] <--> MCP
  DATA[("data/<br/>CSVs sintéticos")] --> WEB & SK & MCP
```

- **Un solo motor.** La web, la skill y el servidor MCP usan el mismo código. La skill lleva una copia generada (`scripts/build-skill.mjs`), y una prueba falla si esa copia se desactualiza.
- **Fuente de verdad.** `reference/segment.py` y `reference/expected_results.csv`. El JS debe reproducir esos resultados exactamente, al redondeo.
- **Sin backend.** Todo se calcula en el navegador, y ningún dato subido sale de la página. La única llamada externa además de los CDN es Cloudflare Web Analytics: vistas anónimas, sin cookies, sin acceso a los datos.
- **Sin build.** Son módulos ES planos. El cache se invalida con `?v=N`, que `scripts/release.mjs` sube en cada release después de correr todas las pruebas.

## 5. Agentes y componentes de IA

### 5.1 Agente de planeación sobre MCP (`mcp/`)

| Pieza | Qué hace |
|---|---|
| `planning-tools.mjs` | Funciones puras sobre el motor, con límites de entrada. |
| `server.mjs` | Servidor MCP por stdio, sin puerto de red. Esquemas zod, anotaciones de solo lectura y 120 llamadas por minuto como máximo. |
| `agent.mjs` | Loop manual sobre la Messages API, visible a propósito. Modelo por defecto `claude-haiku-5-5`. Escribe `out/memo.md` y `out/trace.json`. |

**Herramientas:**

| Herramienta | Regresa | Acceso |
|---|---|---|
| `portfolio_summary` | KPIs, mezcla de programas, valor por tipo (separado), excepciones abiertas | lectura |
| `find_parts` | Partes filtradas y ordenadas por gasto o exceso | lectura |
| `classify_part` | Hasta 25 partes: clase, tendencia, programa actual y recomendado, razón, DOS, exceso | lectura |
| `explain_recommendation` | Una parte paso a paso con números reales | lectura |
| `flag_exceptions` | Excepciones con severidad, dueño, tipo de valor, SLA y siguiente acción | lectura |
| `supplier_delay_whatif` | POs de un proveedor N semanas tarde: expeditados nuevos, valor en riesgo | lectura |
| `load_dataset` | Cambia entre la muestra y texto CSV. **El agente no la recibe.** | sesión |

**Reparto de decisiones:**
- **Motor (determinista):** clasificación, objetivo, exceso, excepciones y what-if.
- **Modelo:** qué herramientas llamar, en qué orden, qué resaltar y cómo redactarlo.
- **Persona:** aprueba los cambios y habla con los proveedores.

Ninguna herramienta escribe en un sistema ni contacta a nadie.

**Controles del agente:**
- **Límites por corrida:** máximo 10 vueltas, 30 llamadas a herramientas y 400k tokens de entrada. En la penúltima vuelta se le pide al modelo que escriba el memo.
- **Rechazo:** un `refusal` del modelo detiene la corrida.
- **Prompt de sistema:** prohíbe estimar o inventar números y sumar tipos de valor distintos.
- **Modo `--offline`:** un playbook fijo sobre las mismas herramientas, sin modelo ni llave. Sirve para que la demo no falle, y redacta con los diccionarios EN/ES del sitio.
- **Uso desde Claude:** el mismo servidor se conecta desde Claude Desktop o Claude Code (instrucciones en `mcp/README.md`).

**Encuadre:** "inspirado en el patrón de agentes de planeación que llaman al motor por MCP". El repo no usa nombres ni marcas de otras empresas.

### 5.2 Skill de Claude (`claude-skill/pull-program-fit/`)

- Es un CLI (`scripts/analyze.mjs`) con el mismo motor. Escribe `results.csv`, la lista de expeditados, el what-if, la propuesta y `summary.md`/`.json`.
- Se distribuye como zip determinista en `downloads/pull-program-fit-skill.zip`.
- No se ha subido a ninguna cuenta de Claude; eso lo hace el usuario desde Settings → Capabilities → Skills.

### 5.3 Cómo se construyó (desarrollo asistido por IA)

El proyecto se desarrolló con **Claude Code** (modelo Opus) bajo dirección del autor:
- **Contrato del proyecto:** `CLAUDE.md` fija reglas de negocio, pruebas de aceptación, convenciones y restricciones. Se actualiza en cada versión.
- **Compuerta de calidad:** ningún deploy sin que pasen todas las pruebas (`scripts/release.mjs`); CI las corre en cada push.
- **Decisiones del autor:** las de diseño (alcance, audiencia, modelo, formato) las confirmó el autor antes de implementar.

## 6. Reglas de negocio que un auditor debe revisar

1. **Estadísticas:** desviación estándar poblacional (ddof=0), CV = sd/promedio y proporción de semanas en cero.
2. **Bloqueo por datos:** sin lead time, costo ≤ 0 o sin demanda en 26 semanas. Un MOQ mayor a 8 semanas de demanda es solo advertencia.
3. **ABC** por gasto anual, usando la participación acumulada *antes* de la parte: A < 80%, B < 95%. Super A < 50%.
4. **XYZ:** Z si la proporción en cero es mayor a 30% o el CV ≥ 1.0; Y si el CV ≥ 0.5.
5. **Tendencia:** últimas 8 semanas contra las primeras 8. Más de 1.5× es Ramp y menos de 0.5× es Declining, y en ambos casos la parte va a MRP.
6. **Matriz de programa:**
   - AX → VMI si el LT es de 8 semanas o más; si no, CRP.
   - AY → VMI si el LT es de 12 semanas o más; si no, CRP.
   - BX → Kanban si el costo es menor a $1; si no, CRP.
   - BY → CRP.
   - CX y CY → Kanban.
   - Cualquier clase Z → MRP.
7. **Objetivo:**
   - safety = z × sd × √(R+L), con z = 1.65 para A y B y 2.05 para C;
   - ciclo = max(promedio × R, MOQ) / 2;
   - objetivo = max(safety + ciclo, piso).
   - Pisos: 14 días para VMI y CRP, 21 para Kanban y MRP.
8. **Tipos de valor que nunca se suman:**
   - exceso (efectivo, una vez);
   - capital de trabajo neto (efectivo, una vez);
   - costo de mantener (P&L, por año);
   - consignación (transferencia de propiedad, no es ahorro);
   - build-up (efectivo a comprometer);
   - abasto en riesgo (riesgo).

Cada regla está documentada con su ubicación en el código en `docs/METHODOLOGY.md` (en español: `docs/METHODOLOGY.es.md`).

## 7. Cifras de referencia (muestra, política por defecto)

Sirven para que el revisor compruebe resultados en la web, la skill o el agente.

| Métrica | Valor |
|---|---|
| Partes / analizables / bloqueadas / con alguna incidencia | 150 / 143 / 7 / 9 |
| ABC×XYZ (X/Y/Z) | A 18/7/3 · B 28/4/11 · C 51/9/12 |
| Super A · tendencia | 8 · Flat 126, Declining 9, Ramp 8 |
| Programa recomendado | Kanban 70, MRP 43, VMI 19, CRP 11 · 106 cambios de programa |
| Gasto anual | $34,652,985 |
| Inventario actual → objetivo | $4,737,299 → $2,466,113 (rotación 7.3 → 14.1, DIO 50 → 26 días) |
| Exceso (bruto) · consignación | $2,664,467 · $838,601 |
| Excepciones abiertas | 157 (11 críticas) |
| What-if: Distribuidor Norte 4 semanas tarde | +$317,452 de abasto en riesgo |

## 8. Seguridad y privacidad

| Área | Control |
|---|---|
| Datos | Solo sintéticos. Las filas malas de la muestra son deliberadas: demuestran la integridad de datos. |
| Entradas en la web | Todo valor de un CSV se trata como no confiable: se escapa con `esc()` o se pinta con `textContent`. Solo `.csv`, de 10 MB como máximo; archivos vacíos, binarios o con columnas faltantes dan aviso. |
| Encabezados HTTP | CSP, `nosniff`, Referrer-Policy, Permissions-Policy, X-Frame-Options y COOP en `_headers` (Cloudflare), y la misma CSP como `<meta>` en `index.html` (GitHub Pages). |
| Dependencias de la web | Papa Parse y Chart.js desde CDN, con versión fija y SRI. PptxGenJS solo se carga al descargar el deck. |
| Entradas en MCP | Esquemas estrictos, 25 partes por llamada, listas de 50 como máximo, CSV de 2 MB y 5,000 partes como máximo, sin rutas de archivo. Los errores internos no exponen detalles. |
| Secretos | La API key solo vive en `mcp/.env`, que git ignora (`.env.example` está en el repo). El servidor no requiere llave. El escaneo de secretos del repo salió limpio. |
| Dependencias de MCP | 3 paquetes con versión exacta y lockfile; `npm audit` en CI (0 vulnerabilidades al 2026-11-26). |
| Superficie de red | El servidor MCP solo habla por stdio y no abre puertos. La web no tiene backend. |

## 9. Calidad y pruebas

15 suites; GitHub Actions las corre en cada push (`.github/workflows/test.yml`):

| Prueba | Cubre |
|---|---|
| `check.mjs` | El JS reproduce `expected_results.csv` del Python de referencia |
| `policy.mjs` | Cada regla de clasificación y sizing en sus fronteras |
| `insights.mjs`, `v2.mjs`, `sales.mjs`, `freshness.mjs`, `exceptions.mjs` | Vistas de director, pipeline, scorecard, puente de efectivo, sell-in, frescura y excepciones |
| `robustness.mjs` | Números formateados, programas mal escritos, duplicados |
| `whatif.mjs`, `proposal.mjs`, `readiness.mjs` | Simulación de retraso, min/max de la propuesta, revisión de datos |
| `skill.mjs` | La copia del motor está al día y el CLI iguala la referencia |
| `i18n.mjs` | Paridad EN/ES de claves, plurales y marcadores |
| `browser.mjs` | Chrome headless con la CSP del sitio: CSV con XSS, archivos malformados, 5,000 partes, español a 390 px, deck |
| `mcp.mjs` | 51 verificaciones: herramientas contra la referencia en las 150 partes, entradas hostiles y demasiado grandes, esquema MCP, memos EN/ES, loop del agente con modelo simulado |

**Rendimiento:**
- Lighthouse móvil en vivo (2026-11-09, EN y ES): performance 99–100, accesibilidad 100, best practices 100, SEO 100.
- 5,000 partes: menos de 100 ms localmente y unos 270 ms en el runner de CI.

## 10. Cómo verificar

Para correr las pruebas, instala primero las dependencias del agente:

```bash
npm ci --prefix mcp
```

Luego corre todas las suites:

```bash
for t in test/*.mjs; do [ "$t" = test/csv.mjs ] || node "$t" || break; done
```

Para la demo del agente sin API key:

```bash
cd mcp && node agent.mjs --offline --supplier "Distribuidor Norte" --lang es
```

La skill sobre la muestra:

```bash
node claude-skill/pull-program-fit/scripts/analyze.mjs --sample
```

## 11. Limitaciones conocidas y pendientes

- **Agente en vivo:** el loop se probó con un modelo simulado. La corrida con la API real requiere una llave y está pendiente de hacer antes de la demo.
- **Fecha de análisis fija** (2026-11-04) para que los resultados de frescura y excepciones no cambien con el reloj.
- **Estado de sesión:** estatus de excepciones, reclamos, propuestas y escenarios viven solo en la sesión; no hay persistencia.
- **What-if:** solo existe en la pestaña Pipeline del Gerente, no en las vistas de Ejecutivo y Planeador.
- **Calibración de la muestra:** las POs abiertas de la muestra llegan justas, así que un retraso de 2 semanas ya deja muchas partes cortas. Es un efecto de la calibración, no un error.
- **Despliegue local:** el servidor MCP es local. Para producción haría falta un MCP remoto con OAuth, límites por usuario, bitácora de auditoría y herramientas de escritura detrás de aprobación humana (ver `docs/AGENT_ARCHITECTURE.md`).
- **Skill:** no está subida a ninguna cuenta de Claude.

## 12. Lista de revisión sugerida

- [ ] Las cifras de la sección 7 coinciden en la web, en `--sample` de la skill y en el memo del agente.
- [ ] `test/check.mjs` pasa: el JS iguala la referencia de Python.
- [ ] El repo no tiene secretos: `.env` está ignorado y no hay llaves en el historial.
- [ ] Ningún memo ni vista suma tipos de valor distintos.
- [ ] Todos los datos son sintéticos y el pie de página lo dice.
- [ ] Las herramientas MCP rechazan entradas fuera de límite con un mensaje claro.
- [ ] El agente no puede cambiar datos ni actuar fuera de leer y redactar.
- [ ] El encuadre es honesto: "inspirado en", no "integrado con".

## 13. Mapa del repositorio

```
index.html, css/, js/     aplicación web y motor (módulos ES)
js/i18n/                  diccionarios EN/ES
data/                     CSVs sintéticos (partes, forecast, proveedores, lotes, eventos)
reference/                implementación de referencia en Python y resultados esperados
mcp/                      servidor MCP, agente de planeación, dependencias fijadas
claude-skill/             skill de Claude (scripts/engine/ es generado)
downloads/                skill empaquetada en zip
docs/                     metodología, arquitectura del agente, specs V2/V3, glosario
test/                     15 suites de pruebas
scripts/                  release (pruebas + versión) y build de la skill
.github/workflows/        CI
CLAUDE.md                 contrato del proyecto para desarrollo asistido
```
