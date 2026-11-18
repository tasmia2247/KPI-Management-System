"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/**
 * Chart conventions used across the app:
 *  - one axis per chart; score charts always run 0–100 so bars are comparable;
 *  - categorical series colours in a fixed order (validated for colour-vision
 *    deficiency); a legend appears only when there is more than one series;
 *  - every chart sits above the table holding the same numbers.
 */
const SERIES = ["#2a78d6", "#1baf7a", "#eda100"];
const INK = "#334155";
const MUTED = "#64748b";
const GRID = "#e2e8f0";

type Row = Record<string, string | number | null>;
interface Series {
  key: string;
  label: string;
}

const tooltipStyle = {
  contentStyle: { borderRadius: 6, border: `1px solid ${GRID}`, fontSize: 12, color: INK },
  cursor: { fill: "#f1f5f9" },
};

function number(value: unknown, isScore: boolean) {
  if (typeof value !== "number") return "—";
  return isScore ? value.toFixed(1) : String(value);
}

/** Horizontal bars: category labels read left-to-right without rotation. */
export function HorizontalBars({
  rows,
  labelKey,
  series,
  scoreScale = false,
  stacked = false,
}: {
  rows: Row[];
  labelKey: string;
  series: Series[];
  /** Fix the value axis to 0–100 (KPI scores). */
  scoreScale?: boolean;
  stacked?: boolean;
}) {
  if (!rows.length) return null;
  const perRow = stacked || series.length === 1 ? 30 : 16 * series.length + 14;
  return (
    <div style={{ height: Math.max(120, rows.length * perRow + 60) }} role="img" aria-label="Bar chart; the same figures are in the table below">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 28, bottom: 4, left: 8 }} barCategoryGap={8} barGap={2}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis
            type="number"
            domain={scoreScale ? [0, 100] : [0, "auto"]}
            allowDecimals={scoreScale}
            tick={{ fontSize: 11, fill: MUTED }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey={labelKey}
            width={190}
            tick={{ fontSize: 12, fill: INK }}
            axisLine={{ stroke: GRID }}
            tickLine={false}
          />
          <Tooltip {...tooltipStyle} formatter={(v) => number(v, scoreScale)} />
          {series.length > 1 && <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: INK }} />}
          {series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={SERIES[i % SERIES.length]}
              stackId={stacked ? "stack" : undefined}
              // 2px surface gap between stacked segments; rounded data-end.
              stroke={stacked ? "#ffffff" : undefined}
              strokeWidth={stacked ? 2 : 0}
              radius={stacked ? 0 : [0, 4, 4, 0]}
              maxBarSize={18}
              isAnimationActive={false}
              label={
                series.length === 1
                  ? { position: "right", fontSize: 11, fill: INK, formatter: (v: unknown) => number(v, scoreScale) }
                  : undefined
              }
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Change over time across cycles. Missing scores leave a gap, never a zero. */
export function TrendLine({
  rows,
  labelKey,
  series,
}: {
  rows: Row[];
  labelKey: string;
  series: Series[];
}) {
  if (!rows.length) return null;
  return (
    <div className="h-64" role="img" aria-label="Line chart; the same figures are in the table below">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 16, right: 28, bottom: 4, left: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey={labelKey} tick={{ fontSize: 11, fill: MUTED }} axisLine={{ stroke: GRID }} tickLine={false} />
          <YAxis domain={[0, 100]} width={34} tick={{ fontSize: 11, fill: MUTED }} axisLine={false} tickLine={false} />
          <Tooltip {...tooltipStyle} cursor={{ stroke: MUTED, strokeDasharray: "3 3" }} formatter={(v) => number(v, true)} />
          {series.length > 1 && <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: INK }} />}
          {series.map((s, i) => (
            <Line
              key={s.key}
              type="linear"
              dataKey={s.key}
              name={s.label}
              stroke={SERIES[i % SERIES.length]}
              strokeWidth={2}
              dot={{ r: 4, strokeWidth: 2, stroke: "#ffffff", fill: SERIES[i % SERIES.length] }}
              activeDot={{ r: 6 }}
              connectNulls={false}
              isAnimationActive={false}
              label={
                series.length === 1
                  ? { position: "top", fontSize: 11, fill: INK, formatter: (v: unknown) => number(v, true) }
                  : undefined
              }
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
