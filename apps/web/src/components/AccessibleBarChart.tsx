import React from 'react';

export interface BarChartDatum {
  label: string;
  value: number;
  hint?: string;
}

export interface AccessibleBarChartProps {
  title: string;
  data: BarChartDatum[];
  maxValue?: number;
  unit?: string;
  accentClassName?: string;
}

export function AccessibleBarChart({
  title,
  data,
  maxValue,
  unit = '',
  accentClassName = 'bg-sky-500',
}: AccessibleBarChartProps) {
  const computedMax =
    maxValue ?? Math.max(1, ...data.map((d) => (Number.isFinite(d.value) ? d.value : 0)));

  const summaryText = data
    .map((item) => `${item.label}: ${item.value}${unit}`)
    .join(', ');

  return (
    <div
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-5"
      role="region"
      aria-label={title}
    >
      <h3 className="text-sm font-semibold text-white">{title}</h3>
      <div className="mt-4 space-y-3" role="img" aria-label={`${title} — ${summaryText}`}>
        {data.map((item) => {
          const safeVal = Math.max(0, Number.isFinite(item.value) ? item.value : 0);
          const pct = Math.min(100, Math.round((safeVal / computedMax) * 100));
          return (
            <div key={item.label} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-slate-200">{item.label}</span>
                <span className="tabular-nums text-slate-300">
                  {safeVal}
                  {unit}
                  {item.hint ? <span className="ml-1.5 text-slate-400">({item.hint})</span> : null}
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full rounded-full transition-all ${accentClassName}`}
                  style={{ width: `${safeVal > 0 ? Math.max(3, pct) : 0}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
