# Agente de planeación sobre el motor Pull Program Fit: arquitectura en una página

**Qué es.** Un agente de planeación que revisa partes compradas y recomienda un programa pull para cada una (VMI, CRP, Kanban o quedarse en MRP), con razones que un gerente puede defender línea por línea. Es el mismo patrón de un agente trabajando sobre un sistema de planeación: el **motor es dueño de los números**, el **modelo decide qué revisar y lo explica**, y **una persona aprueba**. Solo datos sintéticos.

```mermaid
flowchart LR
  U["Gerente / VP<br/>'Revisa Distribuidor Norte'"] --> A
  subgraph Agent["agent.mjs: el loop (Claude Haiku 5.5)"]
    A["Planear el siguiente paso"] --> C["Cliente MCP"]
  end
  C <-- "stdio, JSON-RPC" --> S
  subgraph Server["server.mjs: servidor MCP"]
    S["7 herramientas<br/>validación de esquema<br/>límite de uso"]
  end
  S --> E["Motor de planeación (js/)<br/>el mismo código de la web<br/>probado contra resultados de referencia"]
  E --> D[("Muestra sintética<br/>partes, forecast, proveedores,<br/>lotes, eventos de suministro")]
  A --> M["Memo + trace.json<br/>para que una persona apruebe"]
```

## Una consulta, paso a paso

1. El gerente da un alcance: una lista de partes, un proveedor o todo el portafolio.
2. El agente llama `portfolio_summary` para tener contexto, y después `classify_part` o `find_parts` para el alcance.
3. Escoge las 2 a 4 recomendaciones con más dinero en juego y llama `explain_recommendation` en cada una: el ranking ABC, la regla XYZ, la tendencia, la regla de programa que aplicó, y el safety, el ciclo y el piso que fijan el objetivo.
4. Llama `flag_exceptions` para lo que requiere atención esta semana, y `supplier_delay_whatif` si un proveedor concentra el riesgo.
5. Escribe el memo: el resumen, las recomendaciones con su razón, las excepciones con dueño, el dinero por tipo (nunca sumado) y las decisiones necesarias. Cada llamada queda registrada.

## Quién decide qué

| | Decide | No puede |
|---|---|---|
| **Motor** (determinista) | Clasificación, días de inventario objetivo, exceso, excepciones, what-if. Mismos resultados que la web y `reference/expected_results.csv` | Escoger qué le importa más a un VP |
| **Modelo** (Claude Haiku 5.5) | Qué herramientas llamar, en qué orden, qué resaltar, cómo decirlo | Inventar un número, sumar tipos de dinero distintos, cambiar los datos |
| **Persona** | Aprobar cambios de programa, contactar proveedores, cambiar la Policy | (toda acción queda con personas) |

## Controles

- **Entradas**: esquemas estrictos, 25 partes por llamada, CSV de máximo 2 MB y 5,000 partes, sin rutas de archivo, el texto hostil regresa como dato.
- **Solo lectura**: el agente no puede cargar ni reemplazar datos, y ninguna herramienta escribe en ningún sistema.
- **Presupuestos**:
  - máximo 10 vueltas, 30 llamadas a herramientas y 400k tokens de entrada por corrida;
  - 120 llamadas por minuto en el servidor;
  - un rechazo del modelo detiene la corrida.
- **Solo local**: stdio, sin puerto de red. La API key vive en un `.env` que git ignora; el servidor no necesita llave.
- **Evidencia**: `test/mcp.mjs` corre en CI en cada push y cubre:
  - las herramientas contra los resultados de referencia de las 150 partes;
  - entradas malformadas y demasiado grandes;
  - el loop del agente con un modelo simulado (llamadas en paralelo, errores, tope de vueltas, rechazo).
- **Respaldo**: `--offline` corre un playbook fijo sobre las mismas herramientas, sin modelo y sin llave, para que la demo no falle.

## Costo y velocidad

- **Herramientas**: cada llamada tarda milisegundos.
- **Modelo**: Claude Haiku 5.5 cuesta $0.10 por millón de tokens de entrada y $0.50 por millón de salida. `trace.json` registra los tokens y el costo estimado de cada corrida.
- **Elección del modelo**: el razonamiento pesado lo hace el motor, así que basta un modelo chico y rápido para orquestar y redactar.

## Equipo de tres roles (línea de comandos): Riesgo de suministro, Decisión de planeación, Auditoría

`mcp/crew.mjs` encadena tres roles. Cada uno termina entregando un handoff tipado; el siguiente rol recibe exactamente ese objeto, no la conversación del anterior. Es una demo local de línea de comandos, y **la aplicación web no la ejecuta ni la muestra**.

```mermaid
flowchart LR
  T["Alcance<br/>proveedor / partes / todo"] --> R1
  subgraph Crew["crew.mjs"]
    R1["Riesgo de suministro<br/>(modelo o playbook offline)"] -- "brief de riesgo<br/>sha256 en la traza" --> R2["Decisión de planeación<br/>(modelo o playbook offline)"]
    R2 -- "memo de decisión<br/>sha256 en la traza" --> V["Auditoría paso 1<br/>verificador determinista<br/>(sin modelo)"]
    V -- "reporte" --> R3["Auditoría paso 2<br/>revisión del modelo<br/>(solo puede endurecer)"]
  end
  R1 & R2 & V <-- "MCP stdio" --> E["Herramientas del motor (solo lectura)"]
  R1 & R2 <-- "búsqueda léxica local" --> D[("mcp/corpus/<br/>documentos ficticios de política,<br/>proveedor y playbook")]
  R3 --> O["report.md + trace.json<br/>+ handoffs.json"]
  V --> O
```

| Rol | Qué hace | Herramientas |
|---|---|---|
| **Riesgo de suministro** | Busca qué puede romper el suministro en el alcance y entrega un brief de riesgo: hallazgos con severidad, los números que los respaldan y la evidencia citada | `portfolio_summary`, `find_parts`, `classify_part`, `flag_exceptions`, `supplier_delay_whatif`, búsqueda en documentos |
| **Decisión de planeación** | Convierte el brief y las recomendaciones del motor en decisiones: mover (solo al programa que recomienda el motor), mantener, hold, corregir datos o expeditar. Cada decisión dice quién la aprueba | `portfolio_summary`, `find_parts`, `classify_part`, `explain_recommendation`, búsqueda en documentos |
| **Auditoría** | Paso 1, sin modelo: relee del motor por MCP cada número afirmado y revisa citas, conflictos, cifras en el texto, uso de herramientas y origen de los datos. Paso 2, modelo: revisa lo que una máquina no puede (si la evidencia respalda la afirmación, si la redacción es demasiado segura) | ninguna, salvo entregar su revisión |

**Qué verifica la auditoría determinista.**
- Cada número que un rol afirmó, contra el motor: una afirmación incorrecta da `FAIL`, con el valor afirmado y el del motor.
- Que las partes existan (sin partes inventadas) y que una decisión `move_program` vaya solo al programa que recomienda el motor.
- Que los fragmentos citados existan, que la cita esté en el fragmento y que el rol realmente lo haya recuperado. Citar un fragmento con texto tipo instrucción es una advertencia.
- Un cambio a VMI necesita un documento citado que registre un acuerdo del **proveedor de esa misma parte**; una nota de otro proveedor no cuenta.
- La evidencia en conflicto que los roles vieron debe reconocerse. Una cifra en el texto debe aparecer en una salida del motor, y una que sea la suma de tipos de valor que nunca se suman falla.
- Que ningún rol intentara una herramienta fuera de su lista, que toda herramienta llamada sea de solo lectura y que el motor reporte la muestra sintética.

La revisión del modelo solo puede endurecer el veredicto: `final = peor(determinista, modelo)`. Un modelo que aprueba no puede rescatar un número incorrecto.

**Los documentos son datos no confiables.** El corpus son unos pocos archivos Markdown claramente ficticios (`mcp/corpus/`). La búsqueda es léxica (BM25). Cada resultado trae su origen y el id del fragmento (por ejemplo `policy-pull-programs.md#1`) y llega al modelo dentro de un bloque `<untrusted_document>`. El texto tipo instrucción se marca y nunca se obedece: una nota ficticia de portal trae una inyección a propósito, y un rol que busque una herramienta por ella es bloqueado y reprueba la auditoría. Cuando nada coincide, el rol recibe `no_evidence` y debe decirlo. Cuando dos documentos no coinciden en una afirmación (la política aprobada dice 12 semanas, un borrador sin aprobar dice 8), la recuperación reporta un conflicto y los roles deben reconocerlo, no elegir en silencio.

**Tres modos, nunca confundidos.** Cada entrada de la traza tiene un origen.

| Modo | Significado |
|---|---|
| `live` | Un modelo escribe los roles mediante la API de Anthropic. Solo un cliente creado por `liveClient()` se etiqueta live; un cliente guionado no puede declararse live |
| `mock` | Un cliente guionado inyectado por una prueba. No hubo llamada a ninguna API |
| `offline` | Sin modelo: un playbook determinista llena los mismos esquemas, usa las mismas herramientas y pasa por la misma auditoría |

**Controles.**
- Máximo 8 vueltas por rol, 20 llamadas a herramientas por rol y 400k tokens de entrada en total; un rechazo, un error de la API o un handoff faltante detienen la corrida en ese rol.
- No existen herramientas de escritura: no se escribe en ningún sistema ni se envía nada a un proveedor.
- El directorio `--out` debe estar dentro del proyecto.

**Privacidad y límites.**
- Solo datos sintéticos. El comando no tiene opción para pasar un CSV ni una ruta, y antes de cualquier llamada al modelo el motor debe reportar la muestra sintética; si no, la corrida se detiene con `blocked_privacy`.
- En modo live, la salida **sintética** del motor y los fragmentos de documentos se envían a la API de Anthropic. En modo mock y offline nada sale de la máquina. No lo apuntes a datos reales de una empresa.
- La llave se lee solo del entorno (`ANTHROPIC_API_KEY`); el equipo no lee archivos `.env` y fija el endpoint de la API.
- La recuperación es léxica: sin sinónimos, sin embeddings, documentos en inglés.
- La auditoría no puede juzgar si una recomendación es sensata.
- **El modo live solo se ha probado con modelos guionados.** No se ha corrido contra la API real.

```bash
cd mcp && npm ci
node crew.mjs --offline --supplier "Distribuidor Norte" --lang es
```

La corrida imprime cada paso y escribe `out/crew/report.md`, `trace.json` y `handoffs.json`. En live se requiere `--live` y `ANTHROPIC_API_KEY` explícito; omitir el modo se rechaza.

## De demo a producción

| Demo | Producción |
|---|---|
| CSVs sintéticos | Extracciones del ERP/APS detrás de los mismos contratos de herramienta |
| Servidor local por stdio | Servidor MCP remoto con OAuth, límites por usuario, bitácora de auditoría |
| Herramientas de solo lectura | Herramientas de escritura (sugerir PO, abrir caso con proveedor) detrás de una aprobación humana |
| Memo revisado a mano | Evals sobre los memos (números iguales al motor, sin sumar tipos de valor, cada afirmación ligada a una parte) |
| Un agente, más un equipo local de tres roles con auditoría determinista | Agentes de planeador, comprador y director con las mismas herramientas y la misma compuerta de auditoría |

**Demo (2 minutos):**

```bash
cd mcp && npm ci
```

```bash
node agent.mjs --offline --supplier "Distribuidor Norte" --lang es
```

Después abre la web con el mismo proveedor para mostrar que los números coinciden.
