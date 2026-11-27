// Reloj simulado para pruebas que dependen del día: se carga con NODE_OPTIONS="--import <este archivo>".
// FINANZAS_FAKE_NOW fija el instante inicial (ISO 8601); el tiempo sigue avanzando desde ahí.
const target = Date.parse(process.env.FINANZAS_FAKE_NOW || '');
if (Number.isFinite(target)) {
  const RealDate = Date;
  const offset = target - RealDate.now();
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length) super(...args);
      else super(RealDate.now() + offset);
    }
    static now() { return RealDate.now() + offset; }
  }
  globalThis.Date = FakeDate;
}
