import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useLocale } from '../../i18n/useLocale.js';
import { formatCompactCurrency, formatCurrency, formatNumber } from '../../utils/formatters.js';
import './Charts.css';

function CustomTooltip({ active, payload, locale, t }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{row.fullName || row.name}</div>
      <div className="chart-tooltip-row">
        <span>{t('chart.revenue')}</span>
        <span className="chart-tooltip-val">{formatCurrency(row.revenue)}</span>
      </div>
      <div className="chart-tooltip-row">
        <span>{t('chart.bookings')}</span>
        <span className="chart-tooltip-val">{formatNumber(row.bookings, locale)}</span>
      </div>
    </div>
  );
}

export function CinemaRevenueChart({ data, height = 270 }) {
  const { locale, t } = useLocale();
  return (
    <div className="chart-body" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 4, right: 18, left: 10, bottom: 4 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" horizontal={false} />
          <XAxis
            type="number"
            tickFormatter={(v) => formatCompactCurrency(v, locale)}
            tick={{ fill: '#6B7280', fontSize: 12 }}
            axisLine={{ stroke: '#E5E7EB' }}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={130}
            tick={{ fill: '#171717', fontSize: 12, fontWeight: 500 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip content={<CustomTooltip locale={locale} t={t} />} />
          <Bar dataKey="revenue" radius={[0, 4, 4, 0]} maxBarSize={22}>
            {data.map((entry, idx) => (
              <Cell key={entry.id || entry.name} fill={idx === 0 ? '#E51B35' : '#60A5FA'} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
