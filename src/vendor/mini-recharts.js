window.Recharts = (function() {
  const h = React.createElement;
  const { useState, useRef, useEffect, useLayoutEffect, useMemo, Children } = React;

  // ── Descriptor components ─────────────────────────────────────────────────
  function Bar(p)          { return null; }
  function Line(p)         { return null; }
  function Area(p)         { return null; }
  function Pie(p)          { return null; }
  function Cell(p)         { return null; }
  function XAxis(p)        { return null; }
  function YAxis(p)        { return null; }
  function CartesianGrid(p){ return null; }
  function Tooltip(p)      { return null; }
  function Legend(p)       { return null; }
  function ReferenceLine(p){ return null; }
  // A shaded band between two x positions (data indices or x values), with an
  // optional caption — the curve's drag-to-compare selection.
  function ReferenceArea(p){ return null; }

  // ── Helpers ───────────────────────────────────────────────────────────────
  // A chart is a picture, and assistive technology needs to be told which one.
  // Given a summary it becomes a labelled image; without one it is decoration
  // hiding a tree of <path>/<text> nodes that a screen reader would otherwise
  // read out one meaningless number at a time.
  function a11y(ariaLabel) {
    return ariaLabel
      ? { role: 'img', 'aria-label': ariaLabel }
      : { role: 'presentation', 'aria-hidden': 'true', focusable: 'false' };
  }

  function ys(val, yLo, yHi, innerH) {
    if (yHi === yLo) return innerH / 2;
    return innerH - ((val - yLo) / (yHi - yLo)) * innerH;
  }
  let chartSeq = 0;
  // "Nice" axis scale: pick a 1/2/2.5/5×10^n step, snap the domain outward to
  // step multiples, so gridlines land on round values ($5k, $10k) instead of
  // arbitrary equal divisions of the padded extent.
  // `fit` (YAxis fit): scale to the data's own range instead of always
  // reaching zero. A balance moving between $40k and $56k drawn from $0 is a
  // flat line in the top quarter of the chart; fitted, its shape is the
  // story. Bars never fit — a bar's length is its value, so it must start at
  // zero.
  function niceScale(dataMin, dataMax, maxTicks = 6, fit = false) {
    let lo = fit ? dataMin : Math.min(dataMin, 0);
    let hi = fit ? dataMax : Math.max(dataMax, 0);
    if (lo === hi) { hi = lo + 1; }
    const rawStep = (hi - lo) / Math.max(maxTicks - 1, 1);
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    // steps limited to 1/2/5×10^n — the $k axis formatter rounds to whole
    // thousands, so a 2.5k step would label as misleading "$3k, $5k, $8k"
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    const niceLo = Math.floor(lo / step) * step;
    const niceHi = Math.ceil(hi / step) * step;
    const ticks = [];
    // epsilon guards float drift so the last tick is included
    for (let t = niceLo; t <= niceHi + step * 1e-6; t += step) ticks.push(Math.abs(t) < step * 1e-9 ? 0 : t);
    return { lo: niceLo, hi: niceHi, ticks };
  }
  function getExtent(data, keys) {
    let lo = Infinity, hi = -Infinity;
    data.forEach(d => keys.forEach(k => {
      const v = Number(d[k]);
      if (!isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }));
    return [lo === Infinity ? 0 : lo, hi === -Infinity ? 0 : hi];
  }
  function mkTicks(lo, hi, n) {
    const step = (hi - lo) / n;
    return Array.from({length: n + 1}, (_, i) => lo + i * step);
  }
  function defaultFmt(v) {
    if (typeof v !== 'number') return String(v);
    const a = Math.abs(v);
    if (a >= 1e6)  return '$' + (v/1e6).toFixed(1) + 'M';
    if (a >= 1000) return '$' + (v/1000).toFixed(0) + 'k';
    return v.toFixed(0);
  }
  // ── TipBox ────────────────────────────────────────────────────────────────
  // Positions a tooltip beside the pointer, measuring its real rendered width
  // so it never clips at the chart edge (the old fixed-width clamp cut off
  // wide tooltips near the right side, especially on phones). Prefers the
  // right of the pointer; flips to the left when that would overflow, then
  // clamps inside [2, chartW-2] as a last resort. useLayoutEffect runs before
  // paint, so the correction is never visible.
  function TipBox({ x, y, chartW, style, children }) {
    const ref = useRef(null);
    useLayoutEffect(() => {
      const el = ref.current;
      if (!el) return;
      const w = el.offsetWidth;
      let left = x + 8;
      if (left + w > chartW - 2) left = x - 8 - w;
      left = Math.max(2, Math.min(left, chartW - w - 2));
      el.style.left = left + 'px';
      el.style.visibility = 'visible';
    });
    return h('div', {
      ref,
      style: Object.assign({
        position:'absolute', pointerEvents:'none', zIndex:20,
        left: x + 8, top: Math.max(2, y - 40), visibility:'hidden'
      }, style)
    }, children);
  }

  // ── ResponsiveContainer ───────────────────────────────────────────────────
  // Measures actual container width synchronously (useLayoutEffect) so the
  // first paint is already at the correct size — no overflow flash.
  function ResponsiveContainer({ height, children, style }) {
    const ref  = useRef(null);
    const [w, setW] = useState(300);
    // useLayoutEffect fires synchronously after DOM mutation, before paint
    useLayoutEffect(() => {
      if (!ref.current) return;
      const measure = () => {
        const rect = ref.current.getBoundingClientRect();
        if (rect.width > 0) setW(Math.floor(rect.width));
      };
      measure();
      const ro = window.ResizeObserver
        ? new ResizeObserver(measure)
        : null;
      if (ro) ro.observe(ref.current);
      return () => ro && ro.disconnect();
    }, []);
    const ch = typeof height === 'number' ? height : 200;
    return h('div', { ref, style: Object.assign({ width:'100%', height: ch, overflow:'visible', position:'relative' }, style) },
      React.cloneElement(Children.only(children), { width: w, height: ch })
    );
  }

  // ── CartesianChart core ───────────────────────────────────────────────────
  // Uses viewBox so the SVG is always 100% wide regardless of pixel size.
  function CartesianChart({ data=[], children, width=300, height=250,
                            margin: mg={}, barCategoryGap='20%', ariaLabel, onRange }) {
    const arr = Children.toArray(children);
    const xDesc     = arr.find(c=>c.type===XAxis);
    const yDesc     = arr.find(c=>c.type===YAxis);
    // Axis title labels — reserve extra margin space when present
    const xAxisLabel = xDesc?.props?.label;
    const yAxisLabel = yDesc?.props?.label;
    const xLabelText = xAxisLabel ? (typeof xAxisLabel==='string'?xAxisLabel:xAxisLabel.value) : null;
    const yLabelText = yAxisLabel ? (typeof yAxisLabel==='string'?yAxisLabel:yAxisLabel.value) : null;
    // Y-axis labels get a real left gutter (YAxis `width` prop, default 40) so
    // they never collide with the first data column.
    const yGutter = yDesc ? (yDesc.props?.width || 40) : 0;
    const M  = { top:14, right:16,
                 bottom: xLabelText ? 54 : 34,
                 left:   16, ...mg };
    M.left += yGutter;
    // Read CSS variables for dark mode support
    const root=typeof document!=='undefined'?document.documentElement:null;
    const cs=root?getComputedStyle(root):null;
    const cssGrid  = cs?.getPropertyValue('--border')?.trim() || '#e5e7eb';
    const cssTick  = cs?.getPropertyValue('--textMid')?.trim() || '#888';
    const cssSurface = cs?.getPropertyValue('--bgCard')?.trim() || '#fff';
    const iW = Math.max(width  - M.left - M.right, 10);
    const iH = Math.max(height - M.top  - M.bottom, 10);
    const [tip, setTip] = useState(null);
    // A per-instance id for SVG defs (gradients). Taken once from a counter
    // and kept in a ref, so it is stable across renders.
    const uidRef = useRef(null);
    if (uidRef.current === null) uidRef.current = ++chartSeq;
    const chartUid = uidRef.current;

    const barDescs  = arr.filter(c=>c.type===Bar);
    const lineDescs = arr.filter(c=>c.type===Line);
    const areaDescs = arr.filter(c=>c.type===Area);
    const gridDesc  = arr.find(c=>c.type===CartesianGrid);
    const tipDesc   = arr.find(c=>c.type===Tooltip);
    const legDesc   = arr.find(c=>c.type===Legend);
    const refLines  = arr.filter(c=>c.type===ReferenceLine);
    const refAreas  = arr.filter(c=>c.type===ReferenceArea);
    // Drag across the plot to pick a range (`onRange(lo, hi)`, data indices).
    // Pointer events, so a mouse drag and a horizontal finger drag both work;
    // touch-action keeps vertical page scrolling with the finger.
    const [drag, setDrag] = useState(null);

    const xKey = xDesc?.props?.dataKey || 'month';
    const allKeys = [
      ...barDescs.map(b=>b.props.dataKey),
      ...lineDescs.map(l=>l.props.dataKey),
      ...areaDescs.map(a=>a.props.dataKey),
    ].filter(Boolean);

    const [rawLo, rawHi] = getExtent(data, allKeys);
    const fitY           = !!yDesc?.props?.fit && barDescs.length === 0;
    const scale          = niceScale(rawLo, rawHi, 6, fitY);
    const yLo = scale.lo, yHi = scale.hi;
    const ytValues       = scale.ticks;
    const yFmt           = yDesc?.props?.tickFormatter || defaultFmt;

    const bw   = data.length > 0 ? iW / data.length : iW;
    // The data index under a pointer, through the viewBox's scaling.
    const idxAt = e => {
      const r = e.currentTarget.ownerSVGElement.getBoundingClientRect();
      const sx = (e.clientX - r.left) * (width / (r.width || width)) - M.left;
      return Math.max(0, Math.min(data.length - 1, Math.floor(sx / bw)));
    };
    const xMid = i => i * bw + bw / 2;
    const yv   = v => ys(v, yLo, yHi, iH);
    const y0   = yv(0);
    // Where an area's fill stops: the zero line when it is on the chart, else
    // the edge of the plot nearest to it (a fitted axis can leave zero off).
    const yBase = yLo > 0 ? yv(yLo) : yHi < 0 ? yv(yHi) : y0;

    // X label density. `interval={0}` hands the choice back to the caller:
    // every row is offered, and the ones it doesn't want labelled carry an
    // empty x value. A 90-day series wants its month boundaries named, not
    // every third day, and every-Nth can't express that.
    const maxXL  = Math.max(1, Math.floor(iW / 32));
    const xStep  = xDesc?.props?.interval === 0 ? 1 : Math.ceil(data.length / maxXL);

    // ── Bars ────────────────────────────────────────────────────────────────
    const ungrouped = barDescs.filter(b=>!b.props.stackId);
    const stacked   = barDescs.filter(b=> b.props.stackId);
    const uCount    = Math.max(ungrouped.length, 1);
    const gapPct    = parseFloat(barCategoryGap) / 100 || 0.2;
    const totalBW   = bw * (1 - gapPct);

    function renderBar(desc, gi, groupSize) {
      const { dataKey, fill, radius, label } = desc.props;
      const cells = Children.toArray(desc.props.children).filter(c=>c.type===Cell);
      const bwi   = totalBW / groupSize;
      const r     = Array.isArray(radius) ? radius[0] : (radius || 0);
      const lblFmt = label ? (typeof label==='function' ? label : (label.formatter || (v=>v))) : null;
      return data.map((d, i) => {
        const v     = Number(d[dataKey]) || 0;
        const x     = xMid(i) - totalBW / 2 + gi * bwi;
        const barH  = Math.abs(yv(v) - y0);
        const barY  = v >= 0 ? y0 - barH : y0;
        const cf    = cells[i]?.props?.fill || fill || '#8884d8';
        return h(React.Fragment, { key: i },
          h('rect', { x, y: barY, width: bwi, height: Math.max(barH, 1),
            fill: cf, rx: r, ry: r,
            onMouseMove: e => {
              const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
              setTip({ x: e.clientX-svg.left, y: e.clientY-svg.top, idx: i, d });
            },
            onTouchStart: e => {
              const t=e.touches&&e.touches[0]; if(!t) return;
              const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
              setTip({ x: t.clientX-svg.left, y: t.clientY-svg.top, idx: i, d });
            },
            onTouchMove: e => {
              const t=e.touches&&e.touches[0]; if(!t) return;
              const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
              setTip({ x: t.clientX-svg.left, y: t.clientY-svg.top, idx: i, d });
            },
            onMouseLeave: () => setTip(null)
          }),
          lblFmt && v !== 0 && h('text', {
            x: x + bwi/2,
            y: v >= 0 ? barY - 4 : barY + barH + 11,
            textAnchor:'middle', fontSize:9, fontFamily:'var(--font-ui)',
            fill:cssTick, pointerEvents:'none'
          }, lblFmt(v))
        );
      });
    }

    // ── Lines / Areas ────────────────────────────────────────────────────────
    function renderLine(desc, filled) {
      const { dataKey, stroke='#8884d8', fill='rgba(136,132,216,0.15)', fillOpacity=1,
              strokeWidth=2, dot, label, strokeDasharray, endLabel, name, gradient } = desc.props;
      const pts = data.map((d, i) => [xMid(i), yv(Number(d[dataKey]) || 0)]);
      if (pts.length < 1) return null;
      const lblFmt = label ? (typeof label==='function' ? label : (label.formatter || (v=>v))) : null;
      if (pts.length === 1) {
        // single point: render dot only
        return h('circle', { key:dataKey, cx:pts[0][0], cy:pts[0][1], r:4, fill:stroke, stroke:'none' });
      }
      const linePath  = pts.map((p,i) => (i?'L':'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
      const areaPath  = linePath
        + ' L' + pts[pts.length-1][0].toFixed(1) + ',' + yBase.toFixed(1)
        + ' L' + pts[0][0].toFixed(1) + ',' + yBase.toFixed(1) + ' Z';
      // A dense series (a daily forecast is ~90 points) reads better as a bare
      // curve; `dot={false}` turns the per-point circles off. The hover columns
      // below still cover the tooltip, so nothing is lost with them.
      const showDots = dot !== false;
      // Unique per chart instance and series, so two charts on one page never
      // share (and recolour) each other's gradient.
      const gradId = 'mrg-' + chartUid + '-' + String(dataKey).replace(/[^a-z0-9_-]/gi, '');
      const dr = (typeof dot === 'object' && dot?.r) ? dot.r : 3;
      const last = pts[pts.length - 1];
      return h(React.Fragment, { key: dataKey },
        // `gradient`: the fill fades from the line down to the baseline, so
        // the area reads as weight under the curve rather than a flat slab.
        filled && gradient && h('defs', null, h('linearGradient', { id: gradId, x1: 0, y1: 0, x2: 0, y2: 1 },
          h('stop', { offset: '0%', stopColor: fill, stopOpacity: 0.34 }),
          h('stop', { offset: '100%', stopColor: fill, stopOpacity: 0.02 }))),
        filled && h('path', { d: areaPath, fill: gradient ? `url(#${gradId})` : fill, fillOpacity: gradient ? 1 : fillOpacity, stroke:'none' }),
        h('path', { d: linePath, fill:'none', stroke, strokeWidth, strokeDasharray }),
        // Direct series label at the line's end — identity survives without the
        // legend (colorblind/print case). Halo keeps it readable over the grid.
        endLabel && h('text', {
          x: last[0], y: last[1] - 9, textAnchor: 'end',
          fontSize: 11, fontWeight: 600, fontFamily: 'var(--font-ui)',
          fill: stroke, stroke: cssSurface, strokeWidth: 3,
          style: { paintOrder: 'stroke', pointerEvents: 'none' }
        }, name || dataKey),
        showDots && pts.map(([cx,cy], i) => h('circle', {
          key: i, cx, cy, r: dr, fill: stroke, stroke:'none',
          onMouseMove: e => {
            const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
            setTip({ x: e.clientX-svg.left, y: e.clientY-svg.top, idx: i, d: data[i] });
          },
          onTouchStart: e => {
            const t=e.touches&&e.touches[0]; if(!t) return;
            const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
            setTip({ x: t.clientX-svg.left, y: t.clientY-svg.top, idx: i, d: data[i] });
          },
          onTouchMove: e => {
            const t=e.touches&&e.touches[0]; if(!t) return;
            const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
            setTip({ x: t.clientX-svg.left, y: t.clientY-svg.top, idx: i, d: data[i] });
          },
          onMouseLeave: () => setTip(null)
        })),
        lblFmt && pts.map(([cx,cy], i) => h('text', {
          key: 'lbl'+i, x:cx, y:cy-8, textAnchor:'middle', fontSize:9,
          fontFamily:'var(--font-ui)', fill:cssTick, pointerEvents:'none'
        }, lblFmt(Number(data[i][dataKey]) || 0)))
      );
    }

    // ── Legend items ─────────────────────────────────────────────────────────
    const legItems = [
      ...barDescs.map(d=>({ name:d.props.name||d.props.dataKey, color:d.props.fill||'#8884d8' })),
      ...lineDescs.map(d=>({ name:d.props.name||d.props.dataKey, color:d.props.stroke||'#8884d8' })),
      ...areaDescs.map(d=>({ name:d.props.name||d.props.dataKey, color:d.props.stroke||'#8884d8' })),
    ];

    // ── Tooltip ──────────────────────────────────────────────────────────────
    // Combined series list used by renderTip to look up display names
    const seriesDescs = [...barDescs, ...lineDescs, ...areaDescs];
    function renderTip() {
      if (!tip || !tipDesc) return null;
      const custom = tipDesc.props.content;
      const fmt2   = tipDesc.props.formatter;
      const cStyle = tipDesc.props.contentStyle || {};
      const base   = {
        background:'var(--bgCard, #fff)', border:'1px solid var(--border, #ddd)', color:'var(--text, #222)', borderRadius:6,
        padding:'8px 12px', fontSize:12, fontFamily:'var(--font-ui)',
        boxShadow:'0 2px 8px rgba(0,0,0,0.12)'
      };
      if (custom) {
        const payload = allKeys.map(k => {
          // Find the matching series descriptor to get its display name
          const desc = seriesDescs.find(d => d.props.dataKey === k);
          const displayName = desc?.props?.name || k;
          return { name: displayName, dataKey: k, value: tip.d[k] };
        });
        const el = typeof custom === 'function'
          ? h(custom, { active:true, payload, label:tip.d[xKey] })
          : React.cloneElement(custom, { active:true, payload, label:tip.d[xKey] });
        return h(TipBox, { x: tip.x, y: tip.y, chartW: width }, el);
      }
      return h(TipBox, { x: tip.x, y: tip.y, chartW: width, style: Object.assign(base, cStyle) },
        h('div', { style:{ fontWeight:600, marginBottom:4 } }, tip.d[xKey]),
        allKeys.map(k => {
          const v = tip.d[k];
          if (v === undefined) return null;
          const fv = fmt2 ? fmt2(v) : (typeof v==='number' ? v.toFixed(2) : v);
          return h('div', { key:k, style:{ color:'var(--textMid)' } }, k + ': ' + fv);
        })
      );
    }

    return h('div', { style:{ position:'relative', width:'100%', height } },
      h('svg', {
        // Use viewBox so the SVG scales with CSS — eliminates overflow
        viewBox: `0 0 ${width} ${height}`,
        width: '100%', height,
        // touch-action has to be on the <svg>: Chrome ignores it on shapes
        // inside one, so on a phone the browser claimed a sideways finger
        // drag for itself and cancelled the range pick before it began.
        style: typeof onRange === 'function' && data.length > 1
          ? { display:'block', overflow:'visible', touchAction:'pan-y', userSelect:'none', WebkitUserSelect:'none', WebkitTouchCallout:'none' }
          : { display:'block', overflow:'visible' },
        ...a11y(ariaLabel)
      },
        ariaLabel && h('title', null, ariaLabel),
        h('g', { transform: `translate(${M.left},${M.top})` },
          // Grid
          gridDesc && ytValues.map((t, i) =>
            h('line', { key:i, x1:0, y1:yv(t), x2:iW, y2:yv(t),
              stroke:cssGrid, strokeDasharray:gridDesc.props.strokeDasharray||'3 3', strokeWidth:1 })
          ),
          // Reference lines. `y` draws a horizontal rule at a value; `x` draws
          // a vertical one at a data index or at the row whose x value matches
          // — that is how the forecast marks its low point. `label` writes a
          // caption at the line, haloed in the surface colour so it stays
          // readable where it crosses the grid or the series itself.
          refLines.map((rl, i) => {
            const { y, x, stroke='#999', strokeDasharray='none', label } = rl.props;
            const vertical = x !== undefined && x !== null;
            const xi = vertical
              ? (typeof x === 'number' ? x : data.findIndex(d => d[xKey] === x))
              : -1;
            if (vertical && xi < 0) return null;
            if (!vertical && ((y||0) < yLo || (y||0) > yHi)) return null;
            const lx = vertical ? xMid(xi) : 0;
            const ly = vertical ? 0 : yv(y||0);
            const cap = label && (typeof label === 'object' ? label.value : label);
            return h(React.Fragment, { key:i },
              h('line', vertical
                ? { x1:lx, y1:0, x2:lx, y2:iH, stroke, strokeDasharray, strokeWidth:1 }
                : { x1:0, y1:ly, x2:iW, y2:ly, stroke, strokeDasharray, strokeWidth:1 }),
              cap && h('text', {
                x: vertical ? lx : iW,
                y: vertical ? -3 : ly - 4,
                // A caption on a line near the right edge would run off the
                // plot, so it flips to the inside once it gets close.
                textAnchor: vertical ? (lx > iW - 60 ? 'end' : lx < 60 ? 'start' : 'middle') : 'end',
                fontSize: 10, fontWeight: 600, fontFamily: 'var(--font-ui)',
                fill: stroke, stroke: cssSurface, strokeWidth: 3,
                style: { paintOrder: 'stroke', pointerEvents: 'none' }
              }, cap)
            );
          }),
          // Shaded ranges, then the live drag selection, behind the series.
          [...refAreas.map(ra => ra.props), ...(drag && drag.b !== drag.a ? [{ x1: drag.a, x2: drag.b, live: true }] : [])].map((ra, i) => {
            const at = v => typeof v === 'number' ? v : data.findIndex(d => d[xKey] === v);
            const a = at(ra.x1), b = at(ra.x2);
            if (a < 0 || b < 0) return null;
            const lo = Math.min(a, b), hi = Math.max(a, b);
            const x = xMid(lo), w = Math.max(xMid(hi) - x, 1);
            const fill = ra.fill || 'var(--primary)';
            return h(React.Fragment, { key: 'ra' + i },
              h('rect', { x, y: 0, width: w, height: iH, fill, fillOpacity: ra.live ? 0.10 : (ra.fillOpacity ?? 0.12), pointerEvents: 'none' }),
              h('line', { x1: x, y1: 0, x2: x, y2: iH, stroke: fill, strokeWidth: 1, pointerEvents: 'none' }),
              h('line', { x1: x + w, y1: 0, x2: x + w, y2: iH, stroke: fill, strokeWidth: 1, pointerEvents: 'none' }),
              ra.label && h('text', { x: x + w / 2, y: iH - 6, textAnchor: 'middle', fontSize: 10, fontWeight: 600,
                fontFamily: 'var(--font-ui)', fill, stroke: cssSurface, strokeWidth: 3, style: { paintOrder: 'stroke', pointerEvents: 'none' } }, ra.label)
            );
          }),
          // Areas (behind bars/lines)
          areaDescs.map(d => renderLine(d, true)),
          // Bars
          ungrouped.map((d, gi) => renderBar(d, gi, uCount)),
          stacked.map((d, gi)   => renderBar(d, 0,  1)),
          // Lines
          lineDescs.map(d => renderLine(d, false)),
          // Full-height invisible hover columns: line/area dots are tiny targets,
          // so each x-index gets a plot-height hit area instead (bars keep their own).
          barDescs.length === 0 && (lineDescs.length > 0 || areaDescs.length > 0) && tipDesc &&
            data.map((d, i) => h('rect', {
              key: 'hz' + i, x: i * bw, y: 0, width: bw, height: iH,
              fill: 'transparent',
              onMouseMove: e => {
                const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
                setTip({ x: e.clientX-svg.left, y: e.clientY-svg.top, idx: i, d });
              },
              onTouchStart: e => {
                const t=e.touches&&e.touches[0]; if(!t) return;
                const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
                setTip({ x: t.clientX-svg.left, y: t.clientY-svg.top, idx: i, d });
              },
              onTouchMove: e => {
                const t=e.touches&&e.touches[0]; if(!t) return;
                const svg = e.currentTarget.ownerSVGElement.getBoundingClientRect();
                setTip({ x: t.clientX-svg.left, y: t.clientY-svg.top, idx: i, d });
              },
              onMouseLeave: () => setTip(null)
            })),
          // The drag surface for onRange: one rect over the plot that also
          // keeps the tooltip, since it sits above the hover columns.
          typeof onRange === 'function' && data.length > 1 && h('rect', {
            key: 'range', x: 0, y: 0, width: iW, height: iH, fill: 'transparent',
            style: { cursor: 'col-resize', touchAction: 'pan-y' },
            'data-range-surface': 'true',
            onPointerDown: e => {
              if (e.button !== undefined && e.button !== 0) return;
              try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* older engines */ }
              const i = idxAt(e);
              setDrag({ a: i, b: i });
            },
            onPointerMove: e => {
              const i = idxAt(e);
              const r = e.currentTarget.ownerSVGElement.getBoundingClientRect();
              setTip({ x: e.clientX - r.left, y: e.clientY - r.top, idx: i, d: data[i] });
              if (drag) setDrag(dd => dd && dd.b !== i ? { a: dd.a, b: i } : dd);
            },
            onPointerUp: () => {
              if (!drag) return;
              const lo = Math.min(drag.a, drag.b), hi = Math.max(drag.a, drag.b);
              setDrag(null);
              if (hi > lo) onRange(lo, hi);
            },
            onPointerCancel: () => setDrag(null),
            onPointerLeave: () => { if (!drag) setTip(null); }
          }),
          // X axis line + labels
          h('line', { x1:0, y1:iH, x2:iW, y2:iH, stroke:cssGrid, strokeWidth:1 }),
          data.map((d, i) => {
            if (i % xStep !== 0) return null;
            const t = xDesc?.props?.tick || {};
            // tickFormatter separates what the axis prints from what the row is
            // called: the tooltip still says "Sep 3, 2026" while the axis prints
            // a label only where one earns the space.
            const xFmt = xDesc?.props?.tickFormatter;
            const text = xFmt ? xFmt(d[xKey], i) : d[xKey];
            if (text === '' || text == null) return null;
            return h('text', { key:i, x:xMid(i), y:iH+18, textAnchor:'middle',
              fontSize: t.fontSize || 11,
              fontFamily: t.fontFamily || 'var(--font-ui)',
              fill: t.fill || cssTick
            }, text);
          }),
          // Y axis labels — right-aligned in the reserved left gutter
          ytValues.map((t, i) =>
            h('text', { key:i, x:-8, y:yv(t)+3, textAnchor:'end',
              fontSize: yDesc?.props?.tick?.fontSize || 10,
              fontFamily: yDesc?.props?.tick?.fontFamily || 'var(--font-mono)',
              fill: yDesc?.props?.tick?.fill || cssTick,
              style:{ pointerEvents:'none' }
            }, yFmt(t))
          ),
          // X axis title
          xLabelText && h('text', {
            key:'xlabel', x:iW/2, y:iH+40, textAnchor:'middle',
            fontSize:11, fontWeight:600, fontFamily:'var(--font-ui)', fill:cssTick
          }, xLabelText)
        )
      ),
      // Tooltip overlay
      tip && tipDesc && renderTip(),
      // Legend
      legDesc && legItems.length > 0 && h('div', {
        style: Object.assign({
          display:'flex', gap:14, justifyContent:'center',
          padding:'4px 0', flexWrap:'wrap'
        }, legDesc.props.wrapperStyle)
      }, legItems.map((item, i) =>
        h('div', { key:i, style:{ display:'flex', alignItems:'center', gap:4, fontSize:12, fontFamily:'var(--font-ui)' } },
          h('div', { style:{ width:12, height:12, borderRadius:2, background:item.color, flexShrink:0 } }),
          h('span', null, item.name)
        )
      ))
    );
  }

  function BarChart(p)  { return h(CartesianChart, p); }
  function LineChart(p) { return h(CartesianChart, p); }
  function AreaChart(p) { return h(CartesianChart, p); }

  // ── PieChart ──────────────────────────────────────────────────────────────
  function PieChart({ width=300, height=250, children, ariaLabel }) {
    const [tip, setTip] = useState(null);
    // SVG presentation attributes can't resolve var(); read computed theme colors
    const pcs = typeof document!=='undefined' ? getComputedStyle(document.documentElement) : null;
    const pieSurface = pcs?.getPropertyValue('--bgCard')?.trim() || '#fff';
    const pieText    = pcs?.getPropertyValue('--textMid')?.trim() || '#555';
    const arr      = Children.toArray(children);
    const pieDescs = arr.filter(c=>c.type===Pie);
    const tipDesc  = arr.find(c=>c.type===Tooltip);

    const slices = pieDescs.flatMap(desc => {
      const { data=[], dataKey, nameKey='name',
              cx='50%', cy='50%', outerRadius=80, label: lbl,
              // A slice can be a control. Recharts' own Pie takes these; this
              // shim ignored them silently, which is a worse failure than not
              // supporting them — the handler was passed, nothing was wired
              // up, and the only symptom was a chart that did not respond.
              onClick: onSlice, className: sliceClass, sliceLabel } = desc.props;
      const cells = Children.toArray(desc.props.children).filter(c=>c.type===Cell);
      const total = data.reduce((s,d) => s + Math.max(Number(d[dataKey])||0, 0), 0);
      if (total === 0) return [];
      const cxPx = typeof cx==='string' ? width  * parseFloat(cx)/100 : cx;
      const cyPx = typeof cy==='string' ? height * parseFloat(cy)/100 : cy;
      let angle = -Math.PI / 2;
      return data.map((d, i) => {
        const v     = Math.max(Number(d[dataKey])||0, 0);
        const sweep = (v / total) * 2 * Math.PI;
        const mid   = angle + sweep / 2;
        const x1 = cxPx + outerRadius * Math.cos(angle);
        const y1 = cyPx + outerRadius * Math.sin(angle);
        angle += sweep;
        const x2 = cxPx + outerRadius * Math.cos(angle);
        const y2 = cyPx + outerRadius * Math.sin(angle);
        const large = sweep > Math.PI ? 1 : 0;
        const path = `M${cxPx},${cyPx} L${x1.toFixed(2)},${y1.toFixed(2)} A${outerRadius},${outerRadius} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`;
        const fill = cells[i]?.props?.fill || '#8884d8';
        const lx = cxPx + (outerRadius + 20) * Math.cos(mid);
        const ly = cyPx + (outerRadius + 20) * Math.sin(mid);
        const pct = ((v / total) * 100).toFixed(0);
        const labelText = typeof lbl === 'function'
          ? lbl({ name:d[nameKey], percent:v/total, value:v })
          : (lbl !== false && sweep > 0.25 ? d[nameKey] + ' ' + pct + '%' : '');
        return { path, fill, name:d[nameKey], value:v, lx, ly, labelText, onSlice, sliceClass, sliceLabel };
      });
    });

    function renderTip() {
      if (!tip || !tipDesc) return null;
      const fmt2   = tipDesc.props.formatter;
      const cStyle = tipDesc.props.contentStyle || {};
      const fv = fmt2 ? fmt2(tip.value) : (typeof tip.value==='number' ? tip.value.toFixed(2) : tip.value);
      return h(TipBox, { x: tip.x, y: tip.y, chartW: width, style: Object.assign({
        background:'var(--bgCard, #fff)', border:'1px solid var(--border, #ddd)', color:'var(--text, #222)', borderRadius:6,
        padding:'8px 12px', fontSize:12, fontFamily:'var(--font-ui)',
        boxShadow:'0 2px 8px rgba(0,0,0,0.12)'
      }, cStyle) },
        h('div', { style:{ fontWeight:600, marginBottom:2 } }, tip.name),
        h('div', { style:{ color:'var(--textMid)' } }, fv)
      );
    }

    return h('div', { style:{ position:'relative', width:'100%', height } },
      h('svg', {
        viewBox: `0 0 ${width} ${height}`,
        width:'100%', height,
        style:{ display:'block' },
        ...a11y(ariaLabel)
      },
        ariaLabel && h('title', null, ariaLabel),
        slices.map((s, i) => h(React.Fragment, { key:i },
          h('path', { d:s.path, fill:s.fill, stroke:pieSurface, strokeWidth:1.5,
            className: s.sliceClass,
            // Operable by keyboard as well as by pointer, or the chart is a
            // control only some people have. A path is not focusable and has
            // no accessible name of its own, so both are supplied here; none
            // of it appears on a pie that was given no handler.
            ...(s.onSlice ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': typeof s.sliceLabel === 'function' ? s.sliceLabel(s) : s.name,
              style: { cursor: 'pointer' },
              onClick: e => s.onSlice({ name:s.name, value:s.value }, e),
              onKeyDown: e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  s.onSlice({ name:s.name, value:s.value }, e);
                }
              }
            } : {}),
            onMouseMove: e => {
              const r = e.currentTarget.ownerSVGElement.getBoundingClientRect();
              setTip({ x:e.clientX-r.left, y:e.clientY-r.top, name:s.name, value:s.value });
            },
            onTouchStart: e => {
              const t=e.touches&&e.touches[0]; if(!t) return;
              const r = e.currentTarget.ownerSVGElement.getBoundingClientRect();
              setTip({ x:t.clientX-r.left, y:t.clientY-r.top, name:s.name, value:s.value });
            },
            onTouchMove: e => {
              const t=e.touches&&e.touches[0]; if(!t) return;
              const r = e.currentTarget.ownerSVGElement.getBoundingClientRect();
              setTip({ x:t.clientX-r.left, y:t.clientY-r.top, name:s.name, value:s.value });
            },
            onMouseLeave: () => setTip(null)
          }),
          s.labelText && h('text', {
            x:s.lx, y:s.ly,
            textAnchor: s.lx > width/2 ? 'start' : 'end',
            fontSize:11, fontFamily:'var(--font-ui)', fill:pieText,
            dominantBaseline:'middle', pointerEvents:'none'
          }, s.labelText)
        ))
      ),
      tip && tipDesc && renderTip()
    );
  }

  return {
    ResponsiveContainer, BarChart, LineChart, AreaChart, PieChart,
    Bar, Line, Area, Pie, Cell,
    XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine, ReferenceArea
  };
})();
