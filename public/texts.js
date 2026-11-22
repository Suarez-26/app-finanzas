// Textos de la interfaz en un solo lugar, para mantener el mismo tono en toda la app.
// Regla: decir qué pasó, por qué si ayuda, y qué hacer. Sin culpas, sin códigos y sin jerga técnica.

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export const T = {
  plural,

  // Errores generales
  generic: 'No pudimos completar la acción. Inténtalo de nuevo; si sigue, recarga la app.',
  offline: 'Sin conexión. Revisa tu internet e inténtalo de nuevo.',
  offlineBanner: 'Sin conexión. Necesitas internet para cargar o guardar tus datos; reintentaremos al reconectar.',
  online: 'Conexión recuperada. Tus datos están al día.',
  serverStarting: 'Bolsillo se está iniciando. Inténtalo de nuevo en unos segundos.',
  startFailed: 'No pudimos abrir Bolsillo',
  startOffline: 'Conéctate a internet para cargar tus datos. Solo se conserva el borrador de registro en este dispositivo.',
  retry: 'Reintentar',
  retryNow: 'Reintentar ahora',
  undo: 'Deshacer',
  undone: 'Listo, lo deshicimos.',
  undoFailed: 'No pudimos deshacerlo. Revisa el movimiento en la lista.',
  reloadCard: 'No pudimos mostrar la tarjeta. Recarga Bolsillo para verla.',

  // Registrar
  captureEmpty: 'Escribe o dicta un movimiento. Por ejemplo: «almuerzo 20 mil».',
  captureNothing: 'No encontré un monto. Prueba con «almuerzo 20 mil».',
  analyzing: 'Analizando…',
  analyze: 'Analizar',
  micUnsupported: 'Este navegador no permite dictar. Prueba con Chrome, Edge o Safari.',
  micDenied: 'Para dictar, permite el acceso al micrófono en el navegador.',
  micFailed: 'No te escuchamos bien. Inténtalo otra vez, cerca del micrófono.',
  pickCard: 'Elige la tarjeta y, si es un abono, la cuenta desde la que pagaste.',
  noCards: 'Primero agrega una tarjeta de crédito en Más → Ajustes → Cuentas y tarjetas.',
  saved: (n) => `${plural(n, 'movimiento guardado', 'movimientos guardados')}`,
  savedOne: 'Movimiento guardado',
  transferSaved: 'Transferencia guardada',
  amountMissing: 'Escribe un monto mayor que 0',
  amountDecimals: 'Usa hasta dos decimales',
  saveNeedsAmount: 'Escribe el monto para guardar',

  // Eliminar y deshacer
  txDeleted: 'Movimiento eliminado',
  transferDeleted: 'Transferencia eliminada',
  restored: 'Movimiento restaurado',
  transferRestored: 'Transferencia restaurada',

  // Tarjetas
  overLimit: (name, amount) => `${name} supera el cupo por ${amount}`,
  seeCard: 'Ver tarjeta',
  cardSaved: 'Tarjeta guardada',
  cardDeleted: 'Tarjeta eliminada',
  paymentSaved: 'Abono guardado',
  statementSaved: 'Extracto guardado',
  pickDays: 'Elige el día de corte y el día límite de pago.',

  // Planes, cuentas y demás
  planSaved: 'Plan guardado',
  planDeleted: 'Plan eliminado',
  contributionSaved: 'Aporte guardado',
  accountSaved: 'Cuenta guardada',
  accountDeleted: 'Cuenta eliminada',
  recurringSaved: 'Recurrente agregado',
  recurringDeleted: 'Recurrente eliminado',
  categorySaved: 'Categoría agregada',
  categoryDeleted: 'Categoría eliminada',
  listDeleted: 'Lista eliminada',
  demoLoaded: 'Cargamos datos de ejemplo para que explores',
  resetDone: 'Borramos todos tus datos',
  tokenCopied: 'Token copiado',
  tokenNew: 'Token nuevo generado. Actualiza tus automatizaciones.',
  linkCopied: 'Enlace copiado',
  currencyChanged: 'Moneda actualizada. Recalculamos tus movimientos.',
  defaultAccountChanged: 'Cuenta predeterminada actualizada',
  nameSaved: 'Nombre guardado',
  importNothing: (details) => `No hay movimientos nuevos para importar. ${details}`,
  imported: (n, dup, skipped) => `Importamos ${plural(n, 'movimiento', 'movimientos')}.${dup || skipped ? ` Omitimos ${plural(dup, 'duplicado', 'duplicados')} y ${plural(skipped, 'fila incompleta', 'filas incompletas')}.` : ''}`,
  rangeOrder: 'La fecha de inicio debe ser igual o anterior a la final.',
  amountOrder: 'El monto mínimo no puede ser mayor que el máximo.',

  // Confirmaciones (hoja con nombre y consecuencia; nunca se cierran solas)
  confirm: {
    plan: (name) => ({ title: `¿Eliminar el plan «${name}»?`, body: 'Tus movimientos no cambian; solo dejas de ver el avance de este plan.', confirm: 'Eliminar plan' }),
    goal: (name, n) => ({ title: `¿Eliminar la meta «${name}»?`, body: n === 1 ? 'Se borra su aporte. Tus saldos no cambian.' : n ? `Se borran sus ${n} aportes. Tus saldos no cambian.` : 'Tus saldos no cambian.', confirm: 'Eliminar meta' }),
    recurring: (name) => ({ title: `¿Eliminar «${name}» de tus recurrentes?`, body: 'Los movimientos que ya se registraron se conservan; solo dejan de crearse nuevos.', confirm: 'Eliminar recurrente' }),
    account: (name, n) => ({ title: `¿Eliminar ${name}?`, body: n === 1 ? 'Su único movimiento queda sin cuenta. Tus otras cuentas no cambian.' : n ? `Sus ${n} movimientos quedan sin cuenta. Tus otras cuentas no cambian.` : 'No tiene movimientos registrados.', confirm: 'Eliminar cuenta' }),
    card: (name, n) => ({ title: `¿Eliminar la tarjeta ${name}?`, body: n === 1 ? 'Su única compra queda sin cuenta y sus abonos mostrarán «Cuenta eliminada».' : n ? `Sus ${n} compras quedan sin cuenta y sus abonos mostrarán «Cuenta eliminada».` : 'No tiene compras registradas.', confirm: 'Eliminar tarjeta' }),
    category: (name, type) => ({ title: `¿Eliminar la categoría «${name}»?`, body: `Sus movimientos pasan a «${type === 'income' ? 'Otros ingresos' : 'Otros'}» y se quita su límite de gasto.`, confirm: 'Eliminar categoría' }),
    list: (name) => ({ title: `¿Eliminar la lista «${name}»?`, body: 'Se borran todos sus gastos y saldos. Quienes tengan el enlace dejarán de verla.', confirm: 'Eliminar lista' }),
    reset: () => ({ title: '¿Borrar todos tus datos?', body: 'Se eliminan movimientos, cuentas, planes, recurrentes y listas. No se puede deshacer; si quieres, descarga antes un respaldo.', confirm: 'Borrar todo' }),
    token: () => ({ title: '¿Generar un token nuevo?', body: 'El token actual dejará de funcionar en WhatsApp, Atajos y notificaciones hasta que lo actualices.', confirm: 'Generar token', tone: 'primary' }),
    import: (n, details) => ({ title: `¿Importar ${plural(n, 'movimiento', 'movimientos')}?`, body: details, confirm: 'Importar', tone: 'primary' }),
  },

  // Estados vacíos
  empty: {
    tx: { title: 'Aún no hay movimientos', body: 'Registra el primero con el botón + o escribe «almuerzo 20 mil».', action: 'Registrar movimiento' },
    filtered: { title: 'Nada coincide con esos filtros', body: 'Prueba con otro período o quita algún filtro.', action: 'Quitar filtros' },
    plans: { title: 'Aún no tienes planes', body: 'Pon un límite a una categoría o ahorra para una meta. Bolsillo te muestra el avance.', action: 'Crear mi primer plan' },
    plansActive: 'No tienes planes activos en este momento.',
    plansDone: 'Aquí verás los planes que termines.',
    recurring: { title: 'Sin recurrentes', body: 'Agrega el arriendo, tus suscripciones o tu salario para que se registren solos.', action: 'Agregar recurrente' },
    lists: { title: 'Sin listas compartidas', body: 'Crea una lista para dividir gastos de un viaje o del apartamento.', action: 'Nueva lista' },
    listExpenses: 'Aún no hay gastos en esta lista.',
    categories: 'Sin gastos este mes.',
    budgets: 'Crea un límite de gasto para ver aquí tu avance.',
    chart: 'Cuando registres movimientos verás aquí tus últimos seis meses.',
    options: 'No hay opciones que coincidan.',
    icons: 'No hay íconos que coincidan.',
    more: 'No encontramos esa opción. Prueba con otra palabra.',
  },
};
