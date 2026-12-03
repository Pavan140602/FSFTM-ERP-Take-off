/**
 * Markups drawn over a page thumbnail, so the sheets that carry takeoff are
 * easy to tell apart at a glance. A light SVG laid over the picture (the
 * cached bitmap is never touched): every markup in its own colour, thin
 * lines at any thumbnail size.
 */
import { memo } from 'react';
import type { Measurement } from '../../../features/takeoff/lib/takeoff-types';
import { countRadius } from '../data/count-shapes';

export interface ThumbItem {
  m: Measurement;
  color: string;
}

/** Shapes drawn as a closed outline. */
const CLOSED = new Set(['area', 'volume', 'polygon', 'cloud', 'dynamicFill', 'polygonCutout', 'perimeter']);
/** Shapes that get a light fill. */
const FILLED = new Set(['area', 'volume', 'polygon', 'cloud', 'dynamicFill', 'polygonCutout', 'ellipse', 'rectangle', 'rectarea', 'ellipseCutout']);
const SW = 1.5; // px, whatever the page size

const pointsAttr = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x},${p.y}`).join(' ');

function Shape({ m, color, w }: { m: Measurement; color: string; w: number }) {
  const pts = m.points;
  if (!pts || pts.length === 0) return null;
  const common = { stroke: color, strokeWidth: SW, vectorEffect: 'non-scaling-stroke' as const, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  const fill = FILLED.has(m.type) ? { fill: m.fillColor ?? color, fillOpacity: Math.min(0.35, m.fillAlpha ?? 0.2) } : { fill: 'none' };
  switch (m.type) {
    case 'count': {
      // At least a visible dot, never bigger than the marker itself.
      const r = Math.max(Math.min(countRadius(m), w * 0.03), w * 0.008);
      return <>{pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={r} {...common} fill="none" />)}</>;
    }
    case 'highlight': {
      const a = pts[0]!;
      const b = pts[1];
      if (!b) return null;
      return <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} fill="#facc15" fillOpacity={0.5} />;
    }
    case 'rectangle':
    case 'rectarea': {
      if (pts.length === 2) {
        const a = pts[0]!;
        const b = pts[1]!;
        return <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} {...common} {...fill} />;
      }
      return <polygon points={pointsAttr(pts)} {...common} {...fill} />;
    }
    case 'ellipse': {
      const a = pts[0]!;
      const b = pts[1];
      if (!b) return null;
      return <ellipse cx={(a.x + b.x) / 2} cy={(a.y + b.y) / 2} rx={Math.abs(b.x - a.x) / 2} ry={Math.abs(b.y - a.y) / 2} {...common} {...fill} />;
    }
    case 'ellipseCutout': {
      const a = pts[0]!;
      const b = pts[1];
      if (!b) return null;
      return <circle cx={a.x} cy={a.y} r={Math.hypot(b.x - a.x, b.y - a.y)} {...common} {...fill} />;
    }
    case 'text':
    case 'stamp': {
      const a = pts[0]!;
      const bw = m.width && m.width > 0 ? m.width : 0;
      const bh = m.height && m.height > 0 ? m.height : 0;
      return bw > 0 ? <rect x={a.x} y={a.y} width={bw} height={bh || bw * 0.2} {...common} fill="none" /> : <circle cx={a.x} cy={a.y} r={w * 0.006} {...common} fill={color} />;
    }
    case 'callout': {
      const b = pts[1];
      const bw = m.width ?? 0;
      const bh = m.height ?? 0;
      if (!b) return null;
      const tips = [pts[0]!, ...pts.slice(2)];
      return (
        <>
          {tips.map((t, i) => <line key={i} x1={b.x + bw / 2} y1={b.y + bh / 2} x2={t.x} y2={t.y} {...common} />)}
          <rect x={b.x} y={b.y} width={bw} height={bh} {...common} fill="#ffffff" fillOpacity={0.8} />
        </>
      );
    }
    case 'legend':
      return null;
    default:
      break;
  }
  if (pts.length === 1) return <circle cx={pts[0]!.x} cy={pts[0]!.y} r={w * 0.006} {...common} fill={color} />;
  return CLOSED.has(m.type) && pts.length >= 3
    ? <polygon points={pointsAttr(pts)} {...common} {...fill} />
    : <polyline points={pointsAttr(pts)} {...common} fill="none" />;
}

function ThumbMarkupsImpl({ items, w, h }: { items: ThumbItem[]; w: number; h: number }) {
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden
      data-testid="thumb-markups"
    >
      {items.map((it) => <Shape key={it.m.id} m={it.m} color={it.color} w={w} />)}
    </svg>
  );
}

export const ThumbMarkups = memo(ThumbMarkupsImpl);
export default ThumbMarkups;
