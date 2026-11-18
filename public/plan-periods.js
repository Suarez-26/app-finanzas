export const PLAN_PERIODS = {
  week: 'Semana', fortnight: 'Quincena', month: 'Mes', quarter: 'Trimestre',
  semester: 'Semestre', year: 'Año', custom: 'Personalizado',
};

const dayMs = 86400000;
const parseDay = (date) => new Date(date + 'T00:00:00Z');
const asDay = (date) => date.toISOString().slice(0, 10);
const shift = (date, days) => asDay(new Date(parseDay(date).getTime() + days * dayMs));
const daysBetween = (start, end) => (parseDay(end) - parseDay(start)) / dayMs;

export function periodBounds(period, date) {
  const ref = parseDay(date);
  const year = ref.getUTCFullYear();
  const month = ref.getUTCMonth();
  const day = ref.getUTCDate();
  if (period === 'week') {
    const start = shift(date, -((ref.getUTCDay() + 6) % 7));
    return { start, end: shift(start, 6) };
  }
  const at = (m, d) => {
    const target = new Date(0);
    target.setUTCFullYear(year, m, d);
    return asDay(target);
  };
  if (period === 'fortnight') {
    return day <= 15 ? { start: at(month, 1), end: at(month, 15) }
      : { start: at(month, 16), end: at(month + 1, 0) };
  }
  const months = { month: 1, quarter: 3, semester: 6, year: 12 }[period];
  const start = month - month % months;
  return { start: at(start, 1), end: at(start + months, 0) };
}

export function limitOccurrence(plan, date) {
  const { period, start, end, repeat } = plan;
  if (!repeat || date <= end) return { start, end };
  if (period !== 'custom') return periodBounds(period, date);
  const duration = daysBetween(start, end) + 1;
  const offset = Math.floor(daysBetween(start, date) / duration) * duration;
  return { start: shift(start, offset), end: shift(end, offset) };
}
