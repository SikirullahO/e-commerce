import React from "react";

export interface RevenuePoint {
  /** "YYYY-MM" */
  month: string;
  sales: number;
  earnings: number;
}

const WIDTH = 640;
const HEIGHT = 240;
const PAD = { top: 16, right: 16, bottom: 28, left: 56 };

const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-NG", { month: "short", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

const compactMoney = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(amount);

/** A rounded upper bound for the axis, so grid lines land on tidy values. */
const niceMax = (value: number) => {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * magnitude >= value) ?? 10;
  return step * magnitude;
};

/**
 * Monthly sales (area) and earnings (line). Drawn as plain SVG; the same
 * figures are given to screen readers as a table.
 */
const RevenueChart = ({ points, currency }: { points: RevenuePoint[]; currency: string }) => {
  const max = niceMax(Math.max(...points.map((p) => p.sales), 0));
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (index: number) =>
    PAD.left + (points.length === 1 ? innerW / 2 : (index / (points.length - 1)) * innerW);
  const y = (value: number) => PAD.top + innerH - (value / max) * innerH;
  const line = (key: "sales" | "earnings") =>
    points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p[key])}`).join(" ");
  const area = `${line("sales")} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const money = (amount: number) =>
    new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);

  return (
    <figure>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full h-auto"
        role="img"
        aria-labelledby="revenue-chart-title"
      >
        <title id="revenue-chart-title">Sales and earnings for the last {points.length} months</title>
        <defs>
          <linearGradient id="revenue-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="#1e293b"
              strokeDasharray={tick === 0 ? undefined : "4 4"}
            />
            <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end" fontSize="11" fill="#64748b">
              {compactMoney(tick, currency)}
            </text>
          </g>
        ))}
        <path d={area} fill="url(#revenue-fill)" />
        <path d={line("sales")} fill="none" stroke="#3b82f6" strokeWidth="2.5" />
        <path d={line("earnings")} fill="none" stroke="#22c55e" strokeWidth="2" strokeDasharray="6 4" />
        {points.map((p, i) => (
          <g key={p.month}>
            <circle cx={x(i)} cy={y(p.sales)} r="3.5" fill="#3b82f6" />
            <text x={x(i)} y={HEIGHT - 8} textAnchor="middle" fontSize="11" fill="#94a3b8">
              {monthLabel(p.month)}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="mt-2 flex gap-5 text-xs text-slate-400">
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="h-0.5 w-5 bg-blue-500" /> Sales
        </span>
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="h-0.5 w-5 border-t-2 border-dashed border-green-500" />
          Your earnings
        </span>
      </figcaption>
      <table className="sr-only">
        <caption>Monthly sales and earnings</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Sales</th>
            <th scope="col">Your earnings</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.month}>
              <th scope="row">{monthLabel(p.month)}</th>
              <td>{money(p.sales)}</td>
              <td>{money(p.earnings)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
};

export default RevenueChart;
