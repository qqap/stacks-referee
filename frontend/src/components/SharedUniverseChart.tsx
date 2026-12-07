import React, { useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { DEPTH_COLORS, SharedPerson, UniverseNode } from '../types';

interface Props {
  thinkerA: { id: number; name: string };
  thinkerB: { id: number; name: string };
  textsA: number;
  textsB: number;
  crossCitations: {
    a_cites_b_events: number;
    a_cites_b_texts: number;
    b_cites_a_events: number;
    b_cites_a_texts: number;
    a_self_excluded: number;
    b_self_excluded: number;
  };
  onlyA: UniverseNode[];
  onlyB: UniverseNode[];
  sharedPersons: SharedPerson[];
  onSelectShared: (person: SharedPerson) => void;
  onSelectOnly: (side: 'a' | 'b', node: UniverseNode) => void;
}

export const SharedUniverseChart: React.FC<Props> = ({
  thinkerA,
  thinkerB,
  textsA,
  textsB,
  crossCitations,
  onlyA,
  onlyB,
  sharedPersons,
  onSelectShared,
  onSelectOnly,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hovered, setHovered] = useState<SharedPerson | null>(null);

  const W = 820;
  const H = 580;
  const PAD_X = 122;
  const CY = H / 2 - 14;

  const placed = useMemo(() => {
    if (!sharedPersons.length) return [];
    const maxMin = Math.max(2, ...sharedPersons.map((p) => p.min_events));
    const xScale = d3.scaleLinear().domain([-2.1, 2.1]).range([PAD_X + 36, W - PAD_X - 36]).clamp(true);
    const rScale = (m: number) => 9 + Math.sqrt(m / maxMin) * 25;

    const simNodes = sharedPersons.map((p, idx) => ({
      ...p,
      r: rScale(p.min_events),
      targetX: xScale(p.log_ratio),
      targetY: CY + ((idx % 5) - 2) * 38,
      x: xScale(p.log_ratio),
      y: CY + ((idx % 5) - 2) * 38,
    }));

    const sim = d3
      .forceSimulation(simNodes as any)
      .force('x', d3.forceX((d: any) => d.targetX).strength(0.68))
      .force('y', d3.forceY(CY).strength(0.1))
      .force('collide', d3.forceCollide((d: any) => d.r + 18).iterations(8))
      .stop();

    for (let i = 0; i < 180; i++) {
      sim.tick();
      for (const d of simNodes as any[]) {
        d.y = Math.max(54 + d.r, Math.min(H - 86 - d.r, d.y));
        d.x = Math.max(PAD_X + 24 + d.r, Math.min(W - PAD_X - 24 - d.r, d.x));
      }
    }

    // 2D collision-free label placement for shared bubbles (zero text-on-text collisions!)
    type Box = { x1: number; y1: number; x2: number; y2: number };
    const occupied: Box[] = [
      // Top midline label
      { x1: W / 2 - 75, y1: 4, x2: W / 2 + 75, y2: 28 },
      // Left & right thinker anchor circles + captions
      { x1: 4, y1: CY - 55, x2: 112, y2: CY + 92 },
      { x1: W - 112, y1: CY - 55, x2: W - 4, y2: CY + 92 },
      // Bottom axis
      { x1: 80, y1: H - 56, x2: W - 80, y2: H },
    ];

    const boxesOverlap = (a: Box, b: Box) =>
      !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);

    const hitsOtherCircle = (b: Box, ignoreKey: string) => {
      for (const c of simNodes as any[]) {
        if (c.key === ignoreKey) continue;
        const pad = c.r + 4;
        if (!(b.x2 < c.x - pad || b.x1 > c.x + pad || b.y2 < c.y - pad || b.y1 > c.y + pad)) return true;
      }
      return false;
    };

    return (simNodes as any[]).map((p) => {
      const surname = p.name.split(' ').slice(-1)[0];
      const textW = Math.max(surname.length * 6.5, `${p.a_events} | ${p.b_events}`.length * 5.2) + 8;
      // Only put text inside circle if bubble is large enough AND text strictly fits!
      const fitsInside = p.r >= 26 && textW <= p.r * 1.85;
      if (fitsInside) {
        return { ...p, surname, fitsInside: true, lx: p.x, ly: p.y, anchor: 'middle' as const, showLeader: false };
      }

      const labelH = 24;
      const sideRight = p.x >= W / 2;
      const candidates: { lx: number; ly: number; anchor: 'start' | 'end' | 'middle' }[] = [
        { lx: p.x, ly: p.y - p.r - 14, anchor: 'middle' },
        { lx: p.x, ly: p.y + p.r + 16, anchor: 'middle' },
        { lx: p.x + (sideRight ? p.r + 12 : -(p.r + 12)), ly: p.y, anchor: sideRight ? 'start' : 'end' },
        { lx: p.x + (!sideRight ? p.r + 12 : -(p.r + 12)), ly: p.y, anchor: !sideRight ? 'start' : 'end' },
      ];
      for (const dist of [p.r + 30, p.r + 52, p.r + 78, p.r + 106]) {
        for (const deg of [-70, -45, -20, 20, 45, 70, 110, 145, -145, -110]) {
          const rad = (deg * Math.PI) / 180;
          const cx = p.x + Math.cos(rad) * dist;
          const cy = p.y + Math.sin(rad) * dist;
          candidates.push({ lx: cx, ly: cy, anchor: Math.cos(rad) >= 0 ? 'start' : 'end' });
        }
      }

      let chosen = candidates[0];
      let chosenBox: Box | null = null;
      for (const cand of candidates) {
        const x1 = cand.anchor === 'middle' ? cand.lx - textW / 2 : cand.anchor === 'start' ? cand.lx - 2 : cand.lx - textW;
        const x2 = cand.anchor === 'middle' ? cand.lx + textW / 2 : cand.anchor === 'start' ? cand.lx + textW : cand.lx + 2;
        const y1 = cand.ly - 11;
        const y2 = y1 + labelH;
        if (x1 < 114 || x2 > W - 114 || y1 < 24 || y2 > H - 56) continue;
        const box: Box = { x1, y1, x2, y2 };
        if (hitsOtherCircle(box, p.key)) continue;
        if (occupied.some((ob) => boxesOverlap(box, ob))) continue;
        chosen = cand;
        chosenBox = box;
        break;
      }

      if (chosenBox) {
        occupied.push(chosenBox);
      }
      const lAng = Math.atan2(chosen.ly - p.y, chosen.lx - p.x);
      const edgeX = p.x + Math.cos(lAng) * (p.r + 1.5);
      const edgeY = p.y + Math.sin(lAng) * (p.r + 1.5);
      const showLeader = Math.hypot(chosen.lx - p.x, chosen.ly - p.y) - p.r > 18;
      return { ...p, surname, fitsInside: false, lx: chosen.lx, ly: chosen.ly, anchor: chosen.anchor, edgeX, edgeY, showLeader };
    });
  }, [sharedPersons]);

  const shortA = thinkerA.name.split(' ').slice(-1)[0];
  const shortB = thinkerB.name.split(' ').slice(-1)[0];

  const exportSVG = () => {
    if (!svgRef.current) return;
    const xml = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stacks-shared-${shortA.toLowerCase()}-${shortB.toLowerCase()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-hidden">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1f2430] bg-[#13161d]">
        <div>
          <h3 className="text-[16px] font-semibold text-[#eef1f7] font-serif-title">
            Whom {shortA} and {shortB} both cite
          </h3>
          <p className="text-[11px] text-[#8b94a6] mt-0.5">
            {sharedPersons.length} researchers in common · {shortA} cites {shortB} {crossCitations.a_cites_b_events}× in {crossCitations.a_cites_b_texts} texts · {shortB} cites {shortA} {crossCitations.b_cites_a_events}× in {crossCitations.b_cites_a_texts} texts
          </p>
        </div>
        <div className="flex items-center gap-3 text-[10.5px] text-[#8b94a6]">
          <span>left half = {shortA}'s engagement · right half = {shortB}'s</span>
          <button onClick={exportSVG} className="px-2 py-0.5 rounded bg-[#1b202b] border border-[#2d3444] text-[#d0d6e2] hover:bg-[#252c3b]">
            Save SVG
          </button>
        </div>
      </div>

      {/* 3-Zone Morozov Asymmetric Layout: Only A | Split-Circle Scatter | Only B */}
      <div className="grid grid-cols-1 lg:grid-cols-[200px_1fr_200px] divide-y lg:divide-y-0 lg:divide-x divide-[#1f2430]">
        {/* Left: Only A cites */}
        <div className="p-3 bg-[#101319] max-h-[500px] overflow-y-auto">
          <div className="text-[11.5px] font-semibold text-[#dce2ed]">Only {shortA} cites</div>
          <div className="text-[10px] text-[#6d7688] mb-2">deepest engagements, most cited first</div>
          <div className="space-y-1">
            {onlyA.length === 0 && <div className="text-[11px] text-[#5c6577] italic">No exclusive citations</div>}
            {onlyA.map((n) => (
              <button
                key={n.key}
                onClick={() => onSelectOnly('a', n)}
                className="w-full flex items-center justify-between gap-1.5 px-1.5 py-1 rounded hover:bg-[#1a1f2b] text-left group"
              >
                <span className="flex items-center gap-1.5 truncate">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: DEPTH_COLORS[n.deepest_engagement] }} />
                  <span className="text-[11.5px] text-[#c7cedc] group-hover:text-white truncate">{n.name}</span>
                </span>
                <span className="text-[11px] text-[#7c8599] tabular-nums">{n.events}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Center: Split-Circle Log-Ratio Diagram */}
        <div className="relative bg-[#11141a] p-2">
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto max-h-[490px] block">
            {/* Equal midline */}
            <line x1={W / 2} y1={28} x2={W / 2} y2={H - 52} stroke="#2a3242" strokeDasharray="3 4" />
            <text x={W / 2} y={18} textAnchor="middle" fill="#778196" fontSize="10">
              cited equally by both
            </text>

            {/* Anchor circles A (left) and B (right) */}
            <g>
              <circle cx={56} cy={CY} r={44} fill="#161b24" stroke="#2c3547" strokeWidth={1.2} />
              <text x={56} y={CY - 4} textAnchor="middle" fill="#eef1f7" fontSize="13" fontWeight="600">{shortA}</text>
              <text x={56} y={CY + 12} textAnchor="middle" fill="#8b94a6" fontSize="10">{textsA} texts</text>
              <text x={56} y={CY + 62} textAnchor="middle" fill="#768096" fontSize="9.5">cites {shortB}</text>
              <text x={56} y={CY + 74} textAnchor="middle" fill="#768096" fontSize="9.5">
                {crossCitations.a_cites_b_events}× in {crossCitations.a_cites_b_texts}t
              </text>
            </g>

            <g>
              <circle cx={W - 56} cy={CY} r={44} fill="#161b24" stroke="#2c3547" strokeWidth={1.2} />
              <text x={W - 56} y={CY - 4} textAnchor="middle" fill="#eef1f7" fontSize="13" fontWeight="600">{shortB}</text>
              <text x={W - 56} y={CY + 12} textAnchor="middle" fill="#8b94a6" fontSize="10">{textsB} texts</text>
              <text x={W - 56} y={CY + 62} textAnchor="middle" fill="#768096" fontSize="9.5">cites {shortA}</text>
              <text x={W - 56} y={CY + 74} textAnchor="middle" fill="#768096" fontSize="9.5">
                {crossCitations.b_cites_a_events}× in {crossCitations.b_cites_a_texts}t
              </text>
            </g>

            {/* Split-half shared circles */}
            {placed.map((p: any) => {
              const colL = DEPTH_COLORS[p.a_depth] || '#385587';
              const colR = DEPTH_COLORS[p.b_depth] || '#385587';
              const isHover = hovered?.key === p.key;
              const r = p.r;
              const leftArc = `M 0 ${-r} A ${r} ${r} 0 0 0 0 ${r} Z`;
              const rightArc = `M 0 ${-r} A ${r} ${r} 0 0 1 0 ${r} Z`;

              return (
                <g
                  key={p.key}
                  className="cursor-pointer"
                  onMouseEnter={() => setHovered(p)}
                  onMouseLeave={() => setHovered((cur) => (cur?.key === p.key ? null : cur))}
                  onClick={() => onSelectShared(p)}
                >
                  {p.showLeader && (
                    <line
                      x1={p.edgeX}
                      y1={p.edgeY}
                      x2={p.lx + (p.anchor === 'start' ? -3 : p.anchor === 'end' ? 3 : 0)}
                      y2={p.ly}
                      stroke={isHover ? '#7ab3ff' : '#434f68'}
                      strokeWidth={isHover ? 1.2 : 0.85}
                      pointerEvents="none"
                    />
                  )}
                  <g transform={`translate(${p.x}, ${p.y})`}>
                    <path d={leftArc} fill={colL} fillOpacity={isHover ? 1 : 0.92} />
                    <path d={rightArc} fill={colR} fillOpacity={isHover ? 1 : 0.92} />
                    <line x1={0} y1={-r} x2={0} y2={r} stroke="#0f1116" strokeWidth={1.2} />
                    <circle
                      cx={0}
                      cy={0}
                      r={r}
                      fill="none"
                      stroke={isHover ? '#ffffff' : '#0f1116'}
                      strokeWidth={isHover ? 1.8 : 1.1}
                    />
                  </g>
                  {p.fitsInside ? (
                    <g pointerEvents="none" transform={`translate(${p.x}, ${p.y})`}>
                      <text x={0} y={-2} textAnchor="middle" fill="#ffffff" fontSize="10.5" fontWeight="600">
                        {p.surname}
                      </text>
                      <text x={0} y={11} textAnchor="middle" fill="#dce8ff" fontSize="9" className="tabular-nums">
                        {p.a_events} | {p.b_events}
                      </text>
                    </g>
                  ) : (
                    <g pointerEvents="none">
                      <text
                        x={p.lx}
                        y={p.ly - 1}
                        textAnchor={p.anchor}
                        fill={isHover ? '#ffffff' : '#e6ebf4'}
                        fontSize="10.2"
                        fontWeight="500"
                        paintOrder="stroke"
                        stroke="#11141a"
                        strokeWidth={3}
                      >
                        {p.surname}
                      </text>
                      <text
                        x={p.lx}
                        y={p.ly + 10}
                        textAnchor={p.anchor}
                        fill="#9aa6be"
                        fontSize="8.8"
                        className="tabular-nums"
                        paintOrder="stroke"
                        stroke="#11141a"
                        strokeWidth={2.5}
                      >
                        {p.a_events} | {p.b_events}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Bottom log-ratio axis matching media_4.jpg & media_5.jpg */}
            <g transform={`translate(0, ${H - 42})`}>
              <line x1={120} y1={0} x2={W - 120} y2={0} stroke="#363f52" />
              {[
                { label: '10×', x: 160 },
                { label: '3×', x: 265 },
                { label: 'equal', x: W / 2 },
                { label: '3×', x: W - 265 },
                { label: '10×', x: W - 160 },
              ].map((tick, i) => (
                <g key={i}>
                  <line x1={tick.x} y1={-4} x2={tick.x} y2={4} stroke="#4a556c" />
                  <text x={tick.x} y={16} textAnchor="middle" fill="#8b94a6" fontSize="9.5">{tick.label}</text>
                </g>
              ))}
              <text x={140} y={32} textAnchor="start" fill="#7c8599" fontSize="10">
                ◀ {shortA} cites them more
              </text>
              <text x={W - 140} y={32} textAnchor="end" fill="#7c8599" fontSize="10">
                {shortB} cites them more ▶
              </text>
            </g>
          </svg>

          {hovered && (
            <div className="pointer-events-none absolute top-3 right-3 w-64 bg-[#161a23]/95 border border-[#2f384b] rounded-lg p-2.5 shadow-xl">
              <div className="font-semibold text-[#f1f4f9] text-[12.5px]">{hovered.name}</div>
              <div className="grid grid-cols-2 gap-2 mt-2 text-[11px]">
                <div className="bg-[#11141a] rounded p-1.5 border border-[#222836]">
                  <div className="text-[#8b94a6] text-[10px]">{shortA}</div>
                  <div className="text-[#eef1f7] font-semibold tabular-nums">{hovered.a_events}× in {hovered.a_texts}t</div>
                  <div className="text-[10px] text-[#7ab3ff]">{hovered.a_depth}</div>
                </div>
                <div className="bg-[#11141a] rounded p-1.5 border border-[#222836]">
                  <div className="text-[#8b94a6] text-[10px]">{shortB}</div>
                  <div className="text-[#eef1f7] font-semibold tabular-nums">{hovered.b_events}× in {hovered.b_texts}t</div>
                  <div className="text-[10px] text-[#7ab3ff]">{hovered.b_depth}</div>
                </div>
              </div>
              <div className="text-[10px] text-[#5aa0ff] mt-2">Click for side-by-side Citation Ledgers →</div>
            </div>
          )}
        </div>

        {/* Right: Only B cites */}
        <div className="p-3 bg-[#101319] max-h-[500px] overflow-y-auto">
          <div className="text-[11.5px] font-semibold text-[#dce2ed]">Only {shortB} cites</div>
          <div className="text-[10px] text-[#6d7688] mb-2">deepest engagements, most cited first</div>
          <div className="space-y-1">
            {onlyB.length === 0 && <div className="text-[11px] text-[#5c6577] italic">No exclusive citations</div>}
            {onlyB.map((n) => (
              <button
                key={n.key}
                onClick={() => onSelectOnly('b', n)}
                className="w-full flex items-center justify-between gap-1.5 px-1.5 py-1 rounded hover:bg-[#1a1f2b] text-left group"
              >
                <span className="flex items-center gap-1.5 truncate">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: DEPTH_COLORS[n.deepest_engagement] }} />
                  <span className="text-[11.5px] text-[#c7cedc] group-hover:text-white truncate">{n.name}</span>
                </span>
                <span className="text-[11px] text-[#7c8599] tabular-nums">{n.events}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="px-4 py-1.5 border-t border-[#1f2430] text-[10.5px] text-[#6d7688] bg-[#13161d]">
        {sharedPersons.length} shared researchers · left to right = who cites them more · area = smaller of the two counts · split colors compare engagement depth · click any circle for both ledgers
      </div>
    </div>
  );
};
