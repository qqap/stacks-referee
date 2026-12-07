import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { DEPTH_COLORS, STANCE_COLORS, UniverseNode } from '../types';

interface Props {
  thinkerName: string;
  textsInScope: number;
  totalPersons: number;
  yearMin: number;
  yearMax: number;
  nodes: UniverseNode[];
  onSelectNode: (node: UniverseNode) => void;
  selectedKey?: string | null;
}

export const PolarUniverseChart: React.FC<Props> = ({
  thinkerName,
  textsInScope,
  totalPersons,
  yearMin,
  yearMax,
  nodes,
  onSelectNode,
  selectedKey,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [colorMode, setColorMode] = useState<'depth' | 'stance'>('depth');
  const [namesCap, setNamesCap] = useState<number>(40);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ x: number; y: number; px: number; py: number }>({ x: 0, y: 0, px: 0, py: 0 });
  const [hovered, setHovered] = useState<UniverseNode | null>(null);
  const [figureOnly, setFigureOnly] = useState(false);

  const W = 1080;
  const H = 720;
  const CX = W / 2 + 10;
  const CY = H / 2 + 6;
  const INNER_R = 64;
  const OUTER_R = 232;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'f' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        setFigureOnly((v) => !v);
      } else if (e.key === 'Escape') {
        setFigureOnly(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const layout = useMemo(() => {
    if (!nodes.length) return { placed: [], rings: [], yearTicks: [] };
    const maxTexts = Math.max(2, ...nodes.map((n) => n.texts_count));
    const maxEvents = Math.max(2, ...nodes.map((n) => n.events));

    const rRadius = (events: number) => 6.5 + Math.sqrt(events / maxEvents) * 20;
    // Nearer center = cited in MORE of the texts (exact Morozov radial grammar)
    const distForTexts = (t: number) => {
      const ratio = Math.log(t + 0.5) / Math.log(maxTexts + 0.5);
      return OUTER_R - ratio * (OUTER_R - (INNER_R + 28));
    };

    // Group nodes by first_year and allocate angular wedges proportional to density
    // so dense years (e.g. 2024) fan out gracefully clockwise with zero clumping!
    const sortedByYear = [...nodes].sort((a, b) => a.first_year - b.first_year || b.events - a.events);
    const totalCount = sortedByYear.length;
    const angleMap = new Map<string, number>();
    const yearFirstAngle = new Map<number, number>();
    const yearLastAngle = new Map<number, number>();

    sortedByYear.forEach((n, idx) => {
      const ang = -Math.PI / 2 + 0.14 + (idx / Math.max(1, totalCount)) * (Math.PI * 1.92);
      angleMap.set(n.key, ang);
      if (!yearFirstAngle.has(n.first_year)) yearFirstAngle.set(n.first_year, ang);
      yearLastAngle.set(n.first_year, ang);
    });

    const simNodes = nodes.map((n) => {
      const dist = distForTexts(n.texts_count);
      const ang = angleMap.get(n.key) ?? -Math.PI / 2;
      return {
        ...n,
        r: rRadius(n.events),
        ang,
        targetX: CX + Math.cos(ang) * dist,
        targetY: CY + Math.sin(ang) * dist,
        x: CX + Math.cos(ang) * dist,
        y: CY + Math.sin(ang) * dist,
      };
    });

    const sim = d3
      .forceSimulation(simNodes as any)
      .force('x', d3.forceX((d: any) => d.targetX).strength(0.5))
      .force('y', d3.forceY((d: any) => d.targetY).strength(0.5))
      .force('collide', d3.forceCollide((d: any) => d.r + 16).iterations(8))
      .stop();

    for (let i = 0; i < 200; i++) {
      sim.tick();
      for (const d of simNodes as any[]) {
        const dx = d.x - CX;
        const dy = d.y - CY;
        const dist = Math.hypot(dx, dy) || 1;
        const minDist = INNER_R + d.r + 12;
        const maxDist = OUTER_R - 4;
        if (dist < minDist) {
          d.x = CX + (dx / dist) * minDist;
          d.y = CY + (dy / dist) * minDist;
        } else if (dist > maxDist) {
          d.x = CX + (dx / dist) * maxDist;
          d.y = CY + (dy / dist) * maxDist;
        }
      }
    }

    const distinctYears = Array.from(yearFirstAngle.keys()).sort((a, b) => a - b);
    const yearTicks = distinctYears.map((yr) => {
      const ang = ((yearFirstAngle.get(yr) || 0) + (yearLastAngle.get(yr) || 0)) / 2;
      return {
        year: yr,
        x1: CX + Math.cos(ang) * (OUTER_R + 10),
        y1: CY + Math.sin(ang) * (OUTER_R + 10),
        x2: CX + Math.cos(ang) * (OUTER_R + 18),
        y2: CY + Math.sin(ang) * (OUTER_R + 18),
        lx: CX + Math.cos(ang) * (OUTER_R + 34),
        ly: CY + Math.sin(ang) * (OUTER_R + 34),
      };
    });

    // True 2D bounding-box label solver: avoids ALL circles, ALL year ticks,
    // the title block, the legend block, and ALL previously placed labels!
    type Box = { x1: number; y1: number; x2: number; y2: number };
    const occupied: Box[] = [
      // Top-left title block
      { x1: 12, y1: 10, x2: 330, y2: 88 },
      // Bottom-left legend block
      { x1: 12, y1: H - 96, x2: 380, y2: H - 4 },
      // Center anchor circle
      { x1: CX - INNER_R - 6, y1: CY - INNER_R - 6, x2: CX + INNER_R + 6, y2: CY + INNER_R + 6 },
      // Year tick labels
      ...yearTicks.map((t) => ({ x1: t.lx - 22, y1: t.ly - 10, x2: t.lx + 22, y2: t.ly + 10 })),
    ];

    const boxesOverlap = (a: Box, b: Box) =>
      !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);

    const hitsAnyCircle = (b: Box, ignoreKey: string) => {
      for (const c of simNodes as any[]) {
        if (c.key === ignoreKey) continue;
        const pad = c.r + 5;
        const cx1 = c.x - pad;
        const cy1 = c.y - pad;
        const cx2 = c.x + pad;
        const cy2 = c.y + pad;
        if (!(b.x2 < cx1 || b.x1 > cx2 || b.y2 < cy1 || b.y1 > cy2)) return true;
      }
      return false;
    };

    const sortedForLabels = simNodes.map((n: any, idx: number) => ({ ...n, origIdx: idx }));
    const withLabels = sortedForLabels.map((n: any) => {
      const showSub = n.events >= 14 || n.origIdx < 5;
      const charW = n.origIdx < 6 ? 6.8 : 6.2;
      const subText = `${n.events}× in ${n.texts_count} ${n.texts_count === 1 ? 'text' : 'texts'} · since ${n.first_year}`;
      const labelW = Math.max(n.name.length * charW, showSub ? subText.length * 5.0 : 0) + 10;
      const labelH = showSub ? 28 : 16;

      const radAng = Math.atan2(n.y - CY, n.x - CX);
      const defaultRight = Math.cos(radAng) >= 0;

      // Candidate offsets: try close radial first, then fan out tangentially & outward
      const candidates: { lx: number; ly: number; isRight: boolean }[] = [];
      for (const extraR of [n.r + 12, n.r + 28, n.r + 48, n.r + 74, n.r + 104, n.r + 136]) {
        for (const dAng of [0, 0.18, -0.18, 0.36, -0.36, 0.58, -0.58]) {
          const a = radAng + dAng;
          const cx = n.x + Math.cos(a) * extraR;
          const cy = n.y + Math.sin(a) * extraR;
          candidates.push({ lx: cx, ly: cy, isRight: Math.cos(a) >= 0 });
        }
      }

      let chosen = { lx: n.x + (defaultRight ? n.r + 12 : -(n.r + 12)), ly: n.y, isRight: defaultRight };
      let chosenBox: Box | null = null;

      for (const cand of candidates) {
        const x1 = cand.isRight ? cand.lx - 2 : cand.lx - labelW;
        const x2 = cand.isRight ? cand.lx + labelW : cand.lx + 2;
        const y1 = cand.ly - (showSub ? 12 : 8);
        const y2 = y1 + labelH;
        if (x1 < 14 || x2 > W - 14 || y1 < 16 || y2 > H - 16) continue;
        const box: Box = { x1, y1, x2, y2 };
        if (hitsAnyCircle(box, n.key)) continue;
        if (occupied.some((ob) => boxesOverlap(box, ob))) continue;
        chosen = cand;
        chosenBox = box;
        break;
      }

      if (chosenBox) {
        occupied.push(chosenBox);
      } else {
        occupied.push({
          x1: chosen.isRight ? chosen.lx : chosen.lx - labelW,
          y1: chosen.ly - 10,
          x2: chosen.isRight ? chosen.lx + labelW : chosen.lx,
          y2: chosen.ly + labelH - 10,
        });
      }

      // Compute clean leader line edge anchor on bubble perimeter
      const lAng = Math.atan2(chosen.ly - n.y, chosen.lx - n.x);
      return {
        ...n,
        showSub,
        lx: chosen.lx,
        ly: chosen.ly,
        isRight: chosen.isRight,
        edgeX: n.x + Math.cos(lAng) * (n.r + 1.5),
        edgeY: n.y + Math.sin(lAng) * (n.r + 1.5),
        leaderDist: Math.hypot(chosen.lx - n.x, chosen.ly - n.y) - n.r,
      };
    });

    const ringLevels = Array.from(new Set([1, 2, Math.min(5, maxTexts), maxTexts]))
      .filter((v) => v <= maxTexts)
      .sort((a, b) => a - b);
    const rings = ringLevels.map((lvl) => ({
      label: lvl === 1 ? '1 text' : `${lvl} texts`,
      r: distForTexts(lvl),
    }));

    return { placed: withLabels, rings, yearTicks };
  }, [nodes, yearMin, yearMax]);

  const fillForNode = (n: UniverseNode) => {
    if (colorMode === 'stance') {
      return STANCE_COLORS[n.dominant_stance] || '#64748b';
    }
    return DEPTH_COLORS[n.deepest_engagement] || '#385587';
  };

  const exportSVG = () => {
    if (!svgRef.current) return;
    const xml = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stacks-universe-${thinkerName.toLowerCase().replace(/\s+/g, '-')}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPNG = () => {
    if (!svgRef.current) return;
    const xml = new XMLSerializer().serializeToString(svgRef.current);
    const img = new Image();
    const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = W * 2;
      canvas.height = H * 2;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0e1014';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(2, 2);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `stacks-universe-${thinkerName.toLowerCase().replace(/\s+/g, '-')}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const content = (
    <div className={`relative bg-[#11141a] border border-[#232834] rounded-lg overflow-hidden ${figureOnly ? 'fixed inset-4 z-50 flex flex-col' : ''}`}>
      {/* Control strip matching media_0.jpg */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#1f2430] text-[11px] text-[#8b94a6] bg-[#13161d]">
        <span>Hover a circle for its card · click it for every citation · scroll or +/− to zoom, drag to move</span>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5">
            <span>Colour</span>
            <select
              value={colorMode}
              onChange={(e) => setColorMode(e.target.value as 'depth' | 'stance')}
              className="bg-[#1b202b] border border-[#2d3444] text-[#e4e7ec] rounded px-2 py-0.5 text-[11px]"
            >
              <option value="depth">depth of engagement</option>
              <option value="stance">citation stance</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span>Names</span>
            <select
              value={namesCap}
              onChange={(e) => setNamesCap(Number(e.target.value))}
              className="bg-[#1b202b] border border-[#2d3444] text-[#e4e7ec] rounded px-1.5 py-0.5 text-[11px]"
            >
              <option value={15}>15</option>
              <option value={40}>40</option>
              <option value={80}>All</option>
            </select>
          </label>
          <div className="flex items-center border border-[#2d3444] rounded overflow-hidden">
            <button onClick={() => setZoomLevel((z) => Math.max(0.65, +(z - 0.15).toFixed(2)))} className="px-2 py-0.5 bg-[#1b202b] hover:bg-[#252c3b] text-[#d0d6e2]">−</button>
            <button onClick={() => setZoomLevel((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))} className="px-2 py-0.5 bg-[#1b202b] hover:bg-[#252c3b] text-[#d0d6e2] border-l border-[#2d3444]">+</button>
            <button onClick={() => { setZoomLevel(1); setPan({ x: 0, y: 0 }); }} className="px-2 py-0.5 bg-[#1b202b] hover:bg-[#252c3b] text-[#d0d6e2] border-l border-[#2d3444]">Fit</button>
          </div>
          <button
            onClick={() => setFigureOnly((v) => !v)}
            className={`px-2 py-0.5 rounded border ${figureOnly ? 'bg-[#4f95ff]/20 border-[#4f95ff] text-[#7ab3ff]' : 'bg-[#1b202b] border-[#2d3444] text-[#d0d6e2] hover:bg-[#252c3b]'}`}
          >
            {figureOnly ? 'Exit Figure' : 'Figure'}
          </button>
          <button onClick={exportPNG} className="px-2 py-0.5 rounded bg-[#1b202b] border border-[#2d3444] text-[#d0d6e2] hover:bg-[#252c3b]">
            Save PNG
          </button>
          <button onClick={exportSVG} className="px-2 py-0.5 rounded bg-[#1b202b] border border-[#2d3444] text-[#d0d6e2] hover:bg-[#252c3b]">
            SVG
          </button>
        </div>
      </div>

      {/* Main SVG Polar Canvas */}
      <div
        className={`relative select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'} ${figureOnly ? 'flex-1' : ''}`}
        onWheel={(e) => {
          e.preventDefault();
          const delta = e.deltaY < 0 ? 0.1 : -0.1;
          setZoomLevel((z) => Math.max(0.65, Math.min(2.2, +(z + delta).toFixed(2))));
        }}
        onMouseDown={(e) => {
          setDragging(true);
          dragStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          setPan({
            x: dragStart.current.px + (e.clientX - dragStart.current.x),
            y: dragStart.current.py + (e.clientY - dragStart.current.y),
          });
        }}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => setDragging(false)}
      >
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto max-h-[590px] block bg-[#11141a]">
          {/* Title overlay inside SVG so exported PNG/SVG looks publication-ready */}
          <text x={24} y={34} fill="#eef1f7" fontSize="19" fontWeight="600" fontFamily="Newsreader, Georgia, serif">
            Whom {thinkerName} cites
          </text>
          <text x={24} y={53} fill="#8b94a6" fontSize="11.5">
            {textsInScope} texts, {yearMin}–{yearMax} · {totalPersons} researchers cited
          </text>
          <text x={24} y={69} fill="#6b7487" fontSize="11">
            shown: the {nodes.length} leading by {colorMode === 'depth' ? 'depth of engagement' : 'citation stance'}
          </text>

          <g transform={`translate(${pan.x}, ${pan.y}) translate(${CX}, ${CY}) scale(${zoomLevel}) translate(${-CX}, ${-CY})`}>
            {/* Concentric breadth rings */}
            {layout.rings.map((ring, idx) => (
              <g key={idx}>
                <circle
                  cx={CX}
                  cy={CY}
                  r={ring.r}
                  fill="none"
                  stroke="#242b38"
                  strokeWidth={idx === layout.rings.length - 1 ? 1.1 : 0.85}
                  strokeDasharray={idx === layout.rings.length - 1 ? undefined : '3 4'}
                />
                <text x={CX} y={CY - ring.r + 12} textAnchor="middle" fill="#636c7e" fontSize="9.5">
                  {ring.label}
                </text>
              </g>
            ))}

            {/* Perimeter chronological year ticks */}
            {layout.yearTicks.map((t) => (
              <g key={t.year}>
                <line x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="#363f52" strokeWidth={1} />
                <text x={t.lx} y={t.ly + 3} textAnchor="middle" fill="#7c8599" fontSize="10" className="tabular-nums">
                  {t.year}
                </text>
              </g>
            ))}

            {/* Center thinker anchor circle */}
            <circle cx={CX} cy={CY} r={INNER_R} fill="#161b24" stroke="#2d3546" strokeWidth={1.2} />
            <circle cx={CX} cy={CY} r={INNER_R - 7} fill="#1a202c" stroke="#272f40" strokeWidth={1} />
            <text x={CX} y={CY - 4} textAnchor="middle" fill="#f1f4f9" fontSize="14.5" fontWeight="600">
              {thinkerName.split(' ').slice(-1)[0]}
            </text>
            <text x={CX} y={CY + 14} textAnchor="middle" fill="#8b94a6" fontSize="10.5">
              {textsInScope} texts
            </text>

            {/* Bubble nodes */}
            {layout.placed.map((n: any) => {
              const isSelected = selectedKey === n.key;
              const isHover = hovered?.key === n.key;
              const fill = fillForNode(n);
              const showLabel = n.origIdx < namesCap || isHover || isSelected;
              const anchor = n.isRight ? 'start' : 'end';
              const showLeader = n.leaderDist > 14;

              return (
                <g
                  key={n.key}
                  className="cursor-pointer transition-opacity"
                  onMouseEnter={() => setHovered(n)}
                  onMouseLeave={() => setHovered((cur) => (cur?.key === n.key ? null : cur))}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectNode(n);
                  }}
                >
                  {showLabel && showLeader && (
                    <line
                      x1={n.edgeX}
                      y1={n.edgeY}
                      x2={n.lx + (n.isRight ? -3 : 3)}
                      y2={n.ly}
                      stroke={isHover || isSelected ? '#7ab3ff' : '#434f68'}
                      strokeWidth={isHover || isSelected ? 1.2 : 0.85}
                      pointerEvents="none"
                    />
                  )}
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={n.r}
                    fill={fill}
                    fillOpacity={isHover || isSelected ? 0.98 : 0.88}
                    stroke={isSelected ? '#ffffff' : isHover ? '#93c5fd' : '#0e1014'}
                    strokeWidth={isSelected ? 2.2 : isHover ? 1.8 : 1.1}
                  />
                  {showLabel && (
                    <g pointerEvents="none">
                      <text
                        x={n.lx}
                        y={n.ly + (n.showSub ? -1 : 3.5)}
                        textAnchor={anchor}
                        fill={isHover || isSelected ? '#ffffff' : '#e2e7f0'}
                        fontSize={n.origIdx < 6 ? '11.5' : '10.2'}
                        fontWeight={n.origIdx < 6 ? '600' : '500'}
                        paintOrder="stroke"
                        stroke="#11141a"
                        strokeWidth={3}
                        strokeLinejoin="round"
                      >
                        {n.name}
                      </text>
                      {n.showSub && (
                        <text
                          x={n.lx}
                          y={n.ly + 11}
                          textAnchor={anchor}
                          fill="#8a95ab"
                          fontSize="9"
                          className="tabular-nums"
                          paintOrder="stroke"
                          stroke="#11141a"
                          strokeWidth={2.5}
                        >
                          {n.events}× in {n.texts_count} {n.texts_count === 1 ? 'text' : 'texts'} · since {n.first_year}
                        </text>
                      )}
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* Legend bottom-left matching media_0.jpg */}
          <g transform={`translate(24, ${H - 82})`}>
            <circle cx={8} cy={12} r={6} fill="none" stroke="#647084" strokeWidth={1} />
            <text x={18} y={16} fill="#8b94a6" fontSize="9.5">5</text>
            <circle cx={40} cy={12} r={10} fill="none" stroke="#647084" strokeWidth={1} />
            <text x={55} y={16} fill="#8b94a6" fontSize="9.5">15</text>
            <circle cx={82} cy={12} r={14} fill="none" stroke="#647084" strokeWidth={1} />
            <text x={101} y={16} fill="#8b94a6" fontSize="9.5">30+ citations (area of circle)</text>

            <text x={0} y={38} fill="#7e889b" fontSize="9.5">
              {colorMode === 'depth'
                ? 'colour = deepest engagement with any one work of the researcher'
                : 'colour = dominant citation stance across held texts'}
            </text>

            {colorMode === 'depth' ? (
              <g transform="translate(0, 52)">
                {[
                  ['Central', DEPTH_COLORS.central],
                  ['Substantive', DEPTH_COLORS.substantive],
                  ['Supporting', DEPTH_COLORS.supporting],
                  ['Passing', DEPTH_COLORS.passing],
                ].map(([label, col], i) => (
                  <g key={label} transform={`translate(${i * 84}, 0)`}>
                    <circle cx={5} cy={-3} r={4.5} fill={col} />
                    <text x={14} y={0} fill="#9aa3b5" fontSize="9.5">{label}</text>
                  </g>
                ))}
              </g>
            ) : (
              <g transform="translate(0, 52)">
                {[
                  ['builds-on', STANCE_COLORS.builds_on],
                  ['criticizes', STANCE_COLORS.criticizes],
                  ['baseline', STANCE_COLORS.baseline],
                  ['theorem', STANCE_COLORS.theorem],
                  ['answers', STANCE_COLORS.answers],
                ].map(([label, col], i) => (
                  <g key={label} transform={`translate(${i * 76}, 0)`}>
                    <circle cx={5} cy={-3} r={4.5} fill={col} />
                    <text x={14} y={0} fill="#9aa3b5" fontSize="9.5">{label}</text>
                  </g>
                ))}
              </g>
            )}

            <text x={0} y={70} fill="#677084" fontSize="9.2">
              nearer {thinkerName.split(' ').slice(-1)[0]} = cited in more texts · clockwise from top = year first cited
            </text>
          </g>
        </svg>

        {/* Rich floating hover card */}
        {hovered && (
          <div className="pointer-events-none absolute top-4 right-4 w-72 bg-[#161a23]/95 backdrop-blur border border-[#2f384b] rounded-lg p-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-[#f1f4f9] text-[13px]">{hovered.name}</div>
              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium depth-${hovered.deepest_engagement}`}>
                {hovered.deepest_engagement}
              </span>
            </div>
            <div className="text-[11px] text-[#8b94a6] mt-0.5 tabular-nums">
              {hovered.events} events · {hovered.texts_count} texts · {hovered.works_cited} works · {hovered.first_year}–{hovered.last_year}
            </div>
            <p className="text-[11px] text-[#c2c8d6] mt-2 line-clamp-3 leading-relaxed">{hovered.blurb}</p>
            <div className="flex flex-wrap gap-1 mt-2">
              {Object.entries(hovered.stances).map(([st, cnt]) => (
                <span key={st} className="px-1.5 py-0.5 rounded bg-[#1f2533] text-[#9aa4b8] text-[10px]">
                  {st.replace('_', '-')} {cnt}
                </span>
              ))}
            </div>
            <div className="text-[10px] text-[#5aa0ff] mt-2">Click circle to open full Citation Ledger →</div>
          </div>
        )}
      </div>

      {/* Bottom caption matching media_0.jpg */}
      <div className="px-4 py-1.5 border-t border-[#1f2430] text-[10.5px] text-[#6d7688] bg-[#13161d]">
        {nodes.length} of {totalPersons} researchers under these settings · area = citation events · nearer center = cited in more texts · clockwise from top = year first cited · press F for figure-only mode
      </div>
    </div>
  );

  return content;
};
