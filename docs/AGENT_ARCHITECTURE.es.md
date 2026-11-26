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

## De demo a producción

| Demo | Producción |
|---|---|
| CSVs sintéticos | Extracciones del ERP/APS detrás de los mismos contratos de herramienta |
| Servidor local por stdio | Servidor MCP remoto con OAuth, límites por usuario, bitácora de auditoría |
| Herramientas de solo lectura | Herramientas de escritura (sugerir PO, abrir caso con proveedor) detrás de una aprobación humana |
| Memo revisado a mano | Evals sobre los memos (números iguales al motor, sin sumar tipos de valor, cada afirmación ligada a una parte) |
| Un agente | Agentes de planeador, comprador y director con las mismas herramientas |

**Demo (2 minutos):**

```bash
cd mcp && npm ci
```

```bash
node agent.mjs --offline --supplier "Distribuidor Norte" --lang es
```

Después abre la web con el mismo proveedor para mostrar que los números coinciden.
