# Procurement & Service KPIs — contrato de integración

**Estado:** diseño listo; UI pendiente de implementación controlada.

**Regla:** ningún KPI se presenta como real si el dataset no contiene sus campos base. `proxy`, `synthetic` y `unavailable` deben verse en la UI.

## 1. Estado actual de Pull Program Fit

| KPI | Estado | Evidencia actual | Qué falta |
|---|---|---|---|
| Inventory turns | Implementado | `js/v2.js` / Executive roll-up | Nada para el demo sintético |
| DIO / DOS | Implementado | DIO ejecutivo y DOS por part | Nada para el demo sintético |
| Safety stock | Implementado | Segmentación y pipeline | Nada para el demo sintético |
| Carrying cost | Implementado | `js/insights.js` | Nada para el demo sintético |
| Fill rate | Proxy | Parts bajo safety stock / shortage inside lead time | Order lines, ordered qty y delivered/received qty |
| OTIF | No disponible | No existe delivery event model | Promise date, actual delivery date y delivered qty |
| Takt time | No disponible | No hay routing/capacity/time available | Production routing, available time y demand rate |
| Cash Conversion Cycle | Parcial | Solo DIO | DSO y DPO; además COGS/revenue o equivalentes |
| Cost per unit shipped | No disponible | No hay shipment cost/volume | Shipment volume y production/logistics cost |

## 2. Fórmulas aprobadas

### Inventory turns

```text
Inventory turns = annualized COGS or annual spend / average inventory value
```

El producto actual usa el valor disponible del dataset y lo etiqueta conforme a la fuente. No debe llamarse COGS si el archivo solo contiene spend.

### DIO

```text
DIO = average inventory value / annualized COGS × 365
```

Para el modelo actual, el equivalente visible es el DIO basado en el annual spend disponible.

### Cash Conversion Cycle

```text
CCC = DIO + DSO − DPO
```

Donde:

```text
DSO = average accounts receivable / revenue × 365
DPO = average accounts payable / COGS × 365
```

**Regla actual:** mostrar `CCC unavailable` si falta DSO o DPO. No usar `CCC = DIO` sin una etiqueta explícita de `partial proxy`.

### Unit fill rate

```text
Unit fill rate = sum(received_qty) / sum(ordered_qty) × 100
```

Debe existir una variante separada para line fill rate:

```text
Line fill rate = order lines with received_qty >= ordered_qty / due order lines × 100
```

### OTIF

Una order line cuenta como OTIF solo si se cumplen ambas condiciones:

```text
on_time = actual_delivery_date <= promise_date
in_full = delivered_qty >= promised_qty
OTIF = lines(on_time AND in_full) / due order lines × 100
```

Las líneas sin promise date o actual delivery date se excluyen del denominador y se cuentan como `data_missing`; nunca se convierten automáticamente en un fail operativo.

## 3. Data contract propuesto

Archivo sintético inicial: `data/procurement_order_lines.csv`.

Campos mínimos:

```text
order_line_id
po_number
part_number
supplier
order_date
promise_date
actual_delivery_date
ordered_qty
promised_qty
delivered_qty
unit_cost_usd
currency
status
```

Para CCC, archivo separado para evitar mezclar granularidades:

```text
period
inventory_value_usd
cogs_usd
revenue_usd
accounts_receivable_usd
accounts_payable_usd
```

### Reglas de calidad

- `order_line_id` único.
- `part_number` debe existir en `sample_parts.csv` o aparecer como `unknown_part` en readiness.
- Fechas ISO `YYYY-MM-DD`.
- Cantidades no negativas.
- `delivered_qty` puede ser parcial, pero nunca negativa.
- `actual_delivery_date` no puede ser anterior a `order_date`.
- Moneda explícita; no sumar monedas sin FX definido.
- El dataset de demo debe declarar `synthetic: true`.

## 4. Primera integración recomendada

### Fase A — segura y sin romper el Analyzer

Agregar un bloque `Procurement & Service` que muestre:

- OTIF: `Unavailable — missing order promises and actual deliveries`.
- Fill rate: proxy actual + explicación de que no es fill rate real.
- CCC: DIO available; DSO/DPO missing; CCC `Unavailable`.
- Data readiness: qué archivo habilita cada KPI.

Esto entrega valor sin inventar resultados.

### Fase B — demo sintético aprobado

Agregar `data/procurement_order_lines.csv` y `data/working_capital.csv` con datos sintéticos revisados. Calcular:

- OTIF por supplier y periodo.
- Unit fill rate y line fill rate.
- Late delivery rate.
- Promise coverage.
- CCC, DIO, DSO y DPO.
- Exceptions de compras: late, partial, price variance, missing promise y unknown supplier.

### Fase C — interactive Crew

Preguntas soportadas:

```text
¿Cuáles suppliers están debajo de 95% OTIF y qué parts explican el problema?
```

```text
¿El problema es puntualidad, cantidad recibida o ambas?
```

```text
¿Qué cambia en el CCC si reducimos inventory target en 10% sin aumentar shortage risk?
```

```text
¿Qué purchase orders requieren seguimiento esta semana?
```

El Crew solo puede responder con `PASS`, `PASS with warnings` o `BLOCKED`, citando el dataset y el periodo.

## 5. Procurement security / control de compras

La primera versión no debe enviar POs ni contactar suppliers. Puede detectar:

- PO sin promise date.
- Delivery parcial.
- Late delivery.
- Supplier o part desconocido.
- Unit price fuera de un baseline sintético.
- Duplicate PO line.
- VMI recomendado sin supplier agreement.
- MOQ desproporcionado respecto a la demanda.

Cada hallazgo debe tener:

```text
finding_id · supplier · part_number · severity · impact_usd · evidence · owner · status
```

`impact_usd` y `working_capital_usd` permanecen separados; no se suman en un headline único.

## 6. Orden de trabajo

1. Cerrar `User Console + Orchestrator` en `OFFLINE`.
2. Agregar readiness de Procurement KPIs sin inventar datos.
3. Crear y revisar datasets sintéticos de order lines y working capital.
4. Implementar OTIF y fill rate con tests unitarios.
5. Implementar CCC solo cuando DSO y DPO existan.
6. Conectar esos resultados al Event Inspector y al Crew.
7. Solo después probar `LIVE` con Haiku y presupuesto limitado.

## Decisión

**No integrar todavía OTIF ni CCC en los KPIs ejecutivos con números inventados.** La integración inmediata segura es el bloque de readiness y el contrato de datos. La primera métrica nueva con valor real para compras será **OTIF**, porque tiene una definición clara y una fuente de datos concreta.
