"use client";

export interface Point {
  label: string;
  value: number;
}

/** Dependency-free SVG bar chart. */
export function BarChart({ data, color = "#8b5cf6", height = 140 }: { data: Point[]; color?: string; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / Math.max(1, data.length);
  return (
    <svg viewBox={`0 0 100 ${height / 2}`} preserveAspectRatio="none" className="w-full" style={{ height }} role="img" aria-label={`Bar chart, ${data.length} points, max ${max}`}>
      {data.map((d, i) => {
        const h = (d.value / max) * (height / 2 - 6);
        return (
          <g key={i}>
            <title>{`${d.label}: ${d.value}`}</title>
            <rect x={i * w + w * 0.15} y={height / 2 - h} width={w * 0.7} height={Math.max(h, 0.6)} rx={0.8} fill={color} opacity={d.value ? 1 : 0.25} />
          </g>
        );
      })}
    </svg>
  );
}

export function LineChart({ data, color = "#22d3ee", height = 140 }: { data: Point[]; color?: string; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const H = height / 2;
  const step = 100 / Math.max(1, data.length - 1);
  const pts = data.map((d, i) => [i * step, H - 4 - (d.value / max) * (H - 10)]);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");
  return (
    <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="w-full" style={{ height }} role="img" aria-label={`Line chart, ${data.length} points, max ${max}`}>
      <path d={`${path} L100,${H} L0,${H} Z`} fill={color} opacity={0.12} />
      <path d={path} fill="none" stroke={color} strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
      {pts.map((p, i) => (
        <circle key={i} cx={p[0]} cy={p[1]} r={0.9} fill={color}>
          <title>{`${data[i].label}: ${data[i].value}`}</title>
        </circle>
      ))}
    </svg>
  );
}

export function ChartLabels({ data }: { data: Point[] }) {
  return (
    <div className="mt-1 flex justify-between text-[10px] text-slate-500">
      <span>{data[0]?.label}</span>
      <span>{data[data.length - 1]?.label}</span>
    </div>
  );
}
