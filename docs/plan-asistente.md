# Plan de mejora del Asistente de Bolsillo

El objetivo es que la persona pueda conversar sobre sus finanzas, retomar una referencia de un turno anterior y preparar cambios usando sus propias palabras. Una buena respuesta identifica la cuenta, el movimiento y el período correctos, obtiene las cifras del registro y permite corregir una interpretación antes de guardar.

La app ya tiene un resumen financiero, herramientas de consulta y propuestas que requieren confirmación. Conserva mensajes recientes, resume conversaciones largas y permite consultar y borrar recuerdos explícitos. El selector de tarjeta de este cambio resuelve un primer caso de información faltante. Propongo las siguientes entregas sobre esa base.

| Orden | Entrega | Prueba de aceptación |
| --- | --- | --- |
| 1 | **Conservar el objeto de la conversación.** Asociar al turno los identificadores de la tarjeta, el movimiento, el plan o la lista elegidos, el período y el estado de la propuesta. Actualizar esa referencia al elegir, corregir o descartar. | Después de elegir una tarjeta y confirmar, «¿cuánto cupo me queda en esa?» consulta esa tarjeta. «¿Y el mes pasado?» cambia el período y conserva la tarjeta. Iniciar una conversación nueva elimina las referencias del hilo. |
| 2 | **Resolver ambigüedades en pantalla.** Extender el selector a cuentas de origen, movimientos con descripciones parecidas y metas con nombres similares. Conservar los campos que ya se conocen. | Ante dos gastos llamados «Mercado», «corrige el de ayer» ofrece candidatos con fecha, cuenta y monto si todavía hay duda. Tocar uno y cambiar el valor actualiza un único borrador. |
| 3 | **Consultar el detalle que requiere cada pregunta.** Ampliar las herramientas para buscar un extracto por tarjeta y fecha, paginar resultados históricos y desglosar compras, cuotas, abonos y devoluciones. Incluir moneda, período y alcance en cada resultado. | «¿Por qué debo más de lo que vence este mes?» presenta la deuda, el valor del corte y las cuotas futuras de esa tarjeta. Una consulta sobre un corte antiguo recupera ese corte o indica que falta el extracto. |
| 4 | **Mantener vigentes las respuestas y las acciones.** Consultar de nuevo los saldos que hayan podido cambiar. Conservar las preferencias estables en la memoria que la persona puede editar. Mostrar el estado real del borrador después de un fallo, descarte o vencimiento. | Un abono registrado desde otra pantalla aparece en la siguiente consulta. Si falta el mínimo informado por el banco, el Asistente identifica el dato faltante. Si falla el proveedor, la interfaz explica qué pudo resolver en modo local. |
| 5 | **Evaluar conversaciones completas.** Ampliar el evaluador existente con diálogos de varios turnos, fechas de Bogotá, expresiones colombianas, datos ausentes y cambios de tema. Ejecutar los casos contables contra una base reproducible y comparar el modo local y los proveedores configurados. | Cada caso verifica entidad, período, moneda, cifra y efecto final en la base. Medir además las veces que pide repetir datos, las afirmaciones sin respaldo y el tiempo de respuesta. |

**Primer escenario de referencia.** «Ayer compré zapatos por 90 mil con tarjeta a tres cuotas» → elegir la tarjeta → confirmar → «¿cuánto vence en el próximo pago?» → «¿y en la otra tarjeta?». Para aprobar, debe existir una sola compra, la fecha debe corresponder a ayer y ambas respuestas deben coincidir con los cortes calculados por Bolsillo.

**Criterio de entrega.** Exigir coincidencia exacta en los casos contables y cero escrituras sin confirmación. Revisar por separado las respuestas conversacionales con datos insuficientes. La respuesta esperada puede ser una pregunta breve, una explicación del dato que falta o una indicación de qué operación admite la app.

### Evaluación reproducible

- `npm run eval:asistente -- --modo local --dialogos` ejecuta los diálogos con datos ficticios y la hora de Bogotá.
- `npm run eval:asistente -- --modo ambos --dialogos` compara el modo local con el proveedor configurado. `--salida resultados.json` guarda el detalle por turno y el efecto contable.
