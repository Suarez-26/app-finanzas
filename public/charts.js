// Carga diferida y renderizado de gráficos Chart.js (sin depender de app.js).

let chartLoader;
function loadChart() {
  if (window.Chart) return Promise.resolve(window.Chart);
  chartLoader ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/chart.js';
    script.onload = () => resolve(window.Chart);
    script.onerror = () => { chartLoader = null; reject(new Error('No pudimos cargar el gráfico.')); };
    document.head.append(script);
  });
  return chartLoader;
}

export function releaseCharts(root = document) {
  for (const canvas of root.querySelectorAll('#trend-chart, #category-donut')) {
    window.Chart?.getChart(canvas)?.destroy();
  }
}

export async function renderTrendChart({ canvas, data, monthLabel, money, compact, reducedMotion, emptyHtml }) {
  if (!canvas) return;
  let Chart;
  try {
    Chart = await loadChart();
  } catch {
    canvas.closest('.chart').innerHTML = emptyHtml;
    return;
  }
  if (!canvas.isConnected) return;
  Chart.getChart(canvas)?.destroy();
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(name).trim();
  new Chart(canvas, {
    type: 'bar',
    data: {
      labels: data.map((d) => monthLabel(d.ym).slice(0, 3)),
      datasets: [
        { label: 'Ingresos', data: data.map((d) => d.inc), backgroundColor: color('--in'), borderRadius: 6, maxBarThickness: 22 },
        { label: 'Gastos', data: data.map((d) => d.exp), backgroundColor: color('--out'), borderRadius: 6, maxBarThickness: 22 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: 600, easing: 'easeOutQuart' },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: color('--ink-surface'),
          titleColor: color('--on-ink'),
          bodyColor: color('--on-ink'),
          padding: 12,
          cornerRadius: 12,
          boxPadding: 4,
          usePointStyle: true,
          callbacks: {
            title: (items) => monthLabel(data[items[0].dataIndex].ym),
            label: (item) => ` ${item.dataset.label}: ${money(item.raw)}`,
            footer: (items) => `Balance: ${money(data[items[0].dataIndex].inc - data[items[0].dataIndex].exp)}`,
          },
        },
      },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { color: color('--muted'), font: { family: 'Inter', size: 12 } } },
        y: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: color('--line') },
          ticks: { color: color('--muted'), font: { family: 'Inter', size: 11 }, maxTicksLimit: 5, callback: (v) => compact(v) },
        },
      },
    },
  });
}

export async function renderCategoryDonut({ canvas, categoryLook, donutAmount, reducedMotion }) {
  if (!canvas) return;
  let Chart;
  try {
    Chart = await loadChart();
  } catch {
    if (canvas.isConnected) canvas.parentElement.hidden = true;
    return;
  }
  if (!canvas.isConnected) return;
  const rows = JSON.parse(canvas.dataset.rows);
  const total = rows.reduce((s, [, value]) => s + value, 0);
  const colors = rows.map(([name]) => categoryLook(name)[0]);
  const label = canvas.parentElement.querySelector('.donut-center small');
  const amount = canvas.parentElement.querySelector('.donut-center strong');
  let activeIndex;
  function showCategory(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    const [name, value] = rows[index] ?? ['Total', total];
    label.textContent = name;
    amount.textContent = donutAmount(value);
  }
  canvas.addEventListener('mouseleave', () => showCategory());
  canvas.addEventListener('touchend', () => showCategory());
  canvas.addEventListener('touchcancel', () => showCategory());
  const surface = getComputedStyle(canvas).getPropertyValue('--surface').trim();
  new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: rows.map(([name]) => name),
      datasets: [{
        data: rows.map(([, value]) => value),
        backgroundColor: colors,
        hoverBackgroundColor: colors,
        borderColor: surface,
        borderWidth: 2,
        hoverOffset: 3,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '72%',
      animation: reducedMotion ? false : { duration: 500 },
      onHover: (_, elements) => showCategory(elements[0]?.index),
      onClick: (_, elements) => {
        if (elements.length) canvas.closest('.donut-layout').querySelectorAll('.hbar')[elements[0].index].click();
      },
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
    },
  });
}
