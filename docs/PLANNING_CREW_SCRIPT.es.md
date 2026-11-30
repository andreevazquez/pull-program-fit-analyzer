# Guion de presentación · Planning Crew

## Mensaje central

**No usamos un chatbot para adivinar una decisión de Supply Chain.** Usamos un engine determinístico, evidence local y tres roles especializados que pasan handoffs auditables.

## Secuencia sugerida · 7 minutos

### 1. El problema · 45 s

“Una recomendación de pull program no es solo una clasificación. Tiene que conectar demanda, inventory, lead time, supplier agreement, riesgo y cash.”

### 2. La arquitectura · 60 s

“Los números viven en el engine local. El RAG aporta policy y playbooks sintéticos. Los roles no sustituyen al engine: organizan la investigación y la decisión.”

Mostrar: `Engine MCP → Local RAG → Crew → Audit`.

### 3. Supply Risk · 60 s

“Valeria empieza buscando dónde puede romperse el plan: exceptions Critical/High, shortage inside lead time y supplier exposure.”

Mostrar el primer bloque de la oficina y los eventos `#02–#06`.

### 4. Planning Decision · 75 s

“Mateo convierte la señal en una decisión accionable: qué parts cambian de program, por qué y qué supplier agreement hace falta.”

Mostrar `find_parts`, `explain_recommendation` y el handoff `#17`.

### 5. RAG con conflicto · 60 s

“El sistema no trata todos los documentos como verdad. Encontró un conflicto en `vmi_min_lead_time_weeks_AY` y lo dejó visible para Audit.”

Mostrar el warning. Este es un punto de diferenciación frente a una respuesta generativa sin trazabilidad.

### 6. Audit · 75 s

“Lucía no acepta el texto de los otros roles. Relee los números desde el engine y verifica parts, exceptions y recommendations.”

Mostrar eventos `#18–#28`: `23/23`, `0 fail`, `1 warning`.

### 7. Cierre · 45 s

“El resultado no es solo una respuesta. Es una decisión con evidencia, límites y un audit trail. Hoy corre offline; el mismo Control Room puede reproducir mock o live cuando conectemos el modelo.”

## Frases que sí usar

- “Engine determinístico como fuente de verdad.”
- “Evidence local y synthetic data.”
- “Los warnings se muestran, no se esconden.”
- “Offline, mock y live son modos distintos.”
- “El Audit puede rechazar una conclusión aunque el texto suene convincente.”

## Frases que evitar

- “Tres IAs autónomas trabajando como empleados.”
- “El modelo calculó el ahorro.”
- “La corrida es live.”
- “El sistema garantiza que nunca habrá shortage.”
- “Los documentos RAG son verdad oficial.”
