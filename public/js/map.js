// Інтерактивна політична карта світу (SVG + d3-geo, дані Natural Earth 1:50 млн).
// Плавне масштабування колесом/кнопками, перетягування, підписи держав, що підлаштовуються під масштаб,
// кордони держав окремим шаром (не залежать від масштабу), контур вибраної держави.
/* global d3, topojson */
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

export class WorldMap {
  constructor(container, topology, { onClick, onHover, minLabelArea = 20 } = {}) {
    this.container = container;
    this.topology = topology;
    this.onClick = onClick;
    this.onHover = onHover;
    this.minLabelArea = minLabelArea;
    this.geoms = topology.objects.countries.geometries;
    this.features = topojson.feature(topology, topology.objects.countries).features;
    this.k = 1; this.x = 0; this.y = 0;
    this.owners = {};
    this.labels = [];
    this.markers = [];
    this.build();
    this.layout();
    new ResizeObserver(() => this.layout()).observe(container);
  }

  build() {
    const svg = el('svg', { class: 'world' });
    const defs = el('defs');
    svg.appendChild(defs);
    this.defs = defs;
    this.g = el('g');
    this.gratG = el('path', { class: 'graticule' });
    this.landG = el('g', { class: 'lands' });
    this.coastP = el('path', { class: 'coast' });
    this.borderP = el('path', { class: 'nborder' });
    this.playerP = el('path', { class: 'player-outline' });
    this.selP = el('path', { class: 'sel-outline' });
    this.overlayG = el('g');
    this.g.append(this.gratG, this.landG, this.coastP, this.borderP, this.overlayG, this.playerP, this.selP);
    this.labelG = el('g', { class: 'labels' });
    this.markerG = el('g', { class: 'markers' });
    svg.append(this.g, this.labelG, this.markerG);
    this.paths = {};
    for (const f of this.features) {
      const p = el('path', { class: 'land', 'data-id': f.id });
      p.addEventListener('click', (e) => { if (!this.dragged) this.onClick?.(f.id, e); });
      p.addEventListener('mousemove', (e) => this.onHover?.(f.id, e));
      p.addEventListener('mouseleave', () => this.onHover?.(null));
      this.paths[f.id] = p;
      this.landG.appendChild(p);
    }
    this.svg = svg;
    this.container.innerHTML = '';
    this.container.appendChild(svg);
    this.setupInteraction();
  }

  layout() {
    const w = this.container.clientWidth || 1000;
    const h = this.container.clientHeight || 600;
    if (w === this.w && h === this.h) return;
    const first = !this.w;
    const prev = this.w ? this.invert([this.w / 2, this.h / 2]) : null;
    this.w = w; this.h = h;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const fc = { type: 'FeatureCollection', features: this.features };
    this.projection = d3.geoMercator().fitExtent([[8, 8], [w - 8, h - 8]], fc);
    this.path = d3.geoPath(this.projection);
    this.gratG.setAttribute('d', this.path(d3.geoGraticule10()));
    this.geo = {};
    for (const f of this.features) {
      this.paths[f.id].setAttribute('d', this.path(f) || '');
      this.geo[f.id] = this.largestPolygon(f);
    }
    this.coastP.setAttribute('d', this.path(topojson.mesh(this.topology, this.topology.objects.countries, (a, b) => a === b)) || '');
    this.bordersKey = null;
    this.refreshBorders();
    if (first || !prev) { this.k = 1; this.x = 0; this.y = 0; this.apply(); } else this.centerOn(prev, this.k);
  }

  /** Найбільший полігон території: центр для підпису та ширина для вибору розміру шрифту. */
  largestPolygon(f) {
    const polys = f.geometry?.type === 'MultiPolygon' ? f.geometry.coordinates.map((c) => ({ type: 'Polygon', coordinates: c })) : [f.geometry];
    let best = null;
    for (const p of polys) {
      if (!p) continue;
      const a = this.path.area(p);
      if (!best || a > best.a) {
        const [[x0, y0], [x1, y1]] = this.path.bounds(p);
        best = { a, c: this.path.centroid(p), w: x1 - x0, h: y1 - y0 };
      }
    }
    return best ?? { a: 0, c: [NaN, NaN], w: 0, h: 0 };
  }

  invert([sx, sy]) {
    return this.projection.invert([(sx - this.x) / this.k, (sy - this.y) / this.k]);
  }

  setupInteraction() {
    const svg = this.svg;
    const local = (e) => {
      const r = svg.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
      this.zoomAt(local(e), this.k * factor);
    }, { passive: false });
    svg.addEventListener('dblclick', (e) => { e.preventDefault(); this.zoomAt(local(e), this.k * 2, true); });
    let start = null;
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      start = { px: e.clientX, py: e.clientY, x: this.x, y: this.y };
      this.dragged = false;
    });
    window.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.px;
      const dy = e.clientY - start.py;
      if (!this.dragged && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!this.dragged) { this.dragged = true; svg.classList.add('dragging'); }
      this.x = start.x + dx;
      this.y = start.y + dy;
      this.apply();
    });
    window.addEventListener('pointerup', () => {
      start = null;
      svg.classList.remove('dragging');
      setTimeout(() => { this.dragged = false; }, 0);
    });
  }

  zoomAt([sx, sy], nk, animate = false) {
    nk = Math.max(1, Math.min(60, nk));
    const tx = sx - ((sx - this.x) * nk) / this.k;
    const ty = sy - ((sy - this.y) * nk) / this.k;
    if (animate) return this.animateTo(nk, tx, ty);
    this.k = nk; this.x = tx; this.y = ty;
    this.apply();
  }

  zoomBy(f) { this.zoomAt([this.w / 2, this.h / 2], this.k * f, true); }

  animateTo(k, x, y, ms = 380) {
    const from = { k: this.k, x: this.x, y: this.y };
    const t0 = performance.now();
    cancelAnimationFrame(this.anim);
    const stepFn = (t) => {
      const p = Math.min(1, (t - t0) / ms);
      const e = 1 - (1 - p) ** 3;
      this.k = from.k + (k - from.k) * e;
      this.x = from.x + (x - from.x) * e;
      this.y = from.y + (y - from.y) * e;
      this.apply();
      if (p < 1) this.anim = requestAnimationFrame(stepFn);
    };
    this.anim = requestAnimationFrame(stepFn);
  }

  centerOn(lonlat, k = this.k, animate = false) {
    const [px, py] = this.projection(lonlat);
    const x = this.w / 2 - px * k;
    const y = this.h / 2 - py * k;
    if (animate) this.animateTo(k, x, y, 600);
    else { this.k = k; this.x = x; this.y = y; this.apply(); }
  }

  /** Наблизити карту до набору територій (держави). */
  focusTerritories(ids, { maxK = 8, animate = true } = {}) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of ids) {
      const g = this.geo[id];
      if (!g || !g.a) continue;
      x0 = Math.min(x0, g.c[0] - g.w / 2); x1 = Math.max(x1, g.c[0] + g.w / 2);
      y0 = Math.min(y0, g.c[1] - g.h / 2); y1 = Math.max(y1, g.c[1] + g.h / 2);
    }
    if (!Number.isFinite(x0)) return;
    const k = Math.max(1, Math.min(maxK, 0.45 * Math.min(this.w / Math.max(x1 - x0, 1), this.h / Math.max(y1 - y0, 1))));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const x = this.w / 2 - cx * k, y = this.h / 2 - cy * k;
    if (animate) this.animateTo(k, x, y, 700); else { this.k = k; this.x = x; this.y = y; this.apply(); }
  }

  apply() {
    // Не даємо відтягнути карту повністю за межі екрана.
    const minX = this.w - this.w * this.k - this.w * 0.3, maxX = this.w * 0.3;
    const minY = this.h - this.h * this.k - this.h * 0.3, maxY = this.h * 0.3;
    this.x = Math.min(maxX, Math.max(minX, this.x));
    this.y = Math.min(maxY, Math.max(minY, this.y));
    this.g.setAttribute('transform', `translate(${this.x},${this.y}) scale(${this.k})`);
    if (!this.labelFrame) this.labelFrame = requestAnimationFrame(() => { this.labelFrame = null; this.drawLabels(); this.drawMarkers(); });
  }

  stripe(id, a, b) {
    const pid = `st-${id}`;
    let pat = this.defs.querySelector(`#${pid}`);
    if (!pat) {
      pat = el('pattern', { id: pid, patternUnits: 'userSpaceOnUse', width: 3, height: 3, patternTransform: 'rotate(45)' });
      pat.append(el('rect', { width: 3, height: 3 }), el('rect', { width: 1.3, height: 3 }));
      this.defs.appendChild(pat);
    }
    pat.children[0].setAttribute('fill', a);
    pat.children[1].setAttribute('fill', b);
    return `url(#${pid})`;
  }

  refreshBorders() {
    const owners = this.owners;
    const key = Object.entries(owners).map(([a, b]) => `${a}${b}`).join(',');
    if (key === this.bordersKey) return;
    this.bordersKey = key;
    const ownerOf = (g) => owners[g.id] ?? g.id;
    const mesh = topojson.mesh(this.topology, this.topology.objects.countries, (a, b) => a !== b && ownerOf(a) !== ownerOf(b));
    this.borderP.setAttribute('d', this.path(mesh) || '');
  }

  outline(pathEl, set) {
    if (!set?.size) { pathEl.setAttribute('d', ''); return; }
    const mesh = topojson.mesh(this.topology, this.topology.objects.countries, (a, b) => (a === b ? set.has(a.id) : set.has(a.id) !== set.has(b.id)));
    pathEl.setAttribute('d', this.path(mesh) || '');
  }

  /**
   * fills: {territoryId: колір}; opts: { owners: {tid: nationId}, selected:Set, player:Set, occupied:{tid:[a,b]},
   * contested:Set, labels:[{text, tids:[...]}], markers:[{tid, icon, title}] }
   */
  render(fills, opts = {}) {
    for (const [id, p] of Object.entries(this.paths)) {
      const occ = opts.occupied?.[id];
      const fill = occ ? this.stripe(id, occ[0], occ[1]) : fills[id];
      p.setAttribute('fill', fill ?? '#2a2f33');
      p.classList.toggle('inactive', !fills[id]);
      p.classList.toggle('contested', opts.contested?.has(id) ?? false);
    }
    if (opts.owners) { this.owners = opts.owners; this.refreshBorders(); }
    const selKey = [...(opts.selected ?? [])].sort().join();
    if (selKey !== this.selKey) { this.selKey = selKey; this.outline(this.selP, opts.selected); }
    const plKey = [...(opts.player ?? [])].sort().join();
    if (plKey !== this.plKey) { this.plKey = plKey; this.outline(this.playerP, opts.player); }
    this.labels = (opts.labels ?? []).map((l) => {
      let best = null;
      for (const t of l.tids) { const g = this.geo[t]; if (g && (!best || g.a > best.a)) best = g; }
      return best && Number.isFinite(best.c[0]) ? { text: l.text, g: best, cls: l.cls ?? '' } : null;
    }).filter(Boolean).sort((a, b) => b.g.a - a.g.a);
    this.markers = opts.markers ?? [];
    this.drawLabels();
    this.drawMarkers();
  }

  drawLabels() {
    const placed = [];
    this.labelBoxes = new Map();
    const frag = document.createDocumentFragment();
    for (const l of this.labels) {
      const area = l.g.a * this.k * this.k;
      if (area < this.minLabelArea * 40) continue;
      const wpx = l.g.w * this.k;
      const len = l.text.length;
      let size = Math.min(26, Math.max(9, Math.sqrt(area) * 0.11));
      const maxBySpace = (wpx * 0.9) / (len * 0.66);
      size = Math.min(size, maxBySpace);
      if (size < 8.5) continue;
      const x = l.g.c[0] * this.k + this.x;
      const y = l.g.c[1] * this.k + this.y;
      if (x < -50 || y < -20 || x > this.w + 50 || y > this.h + 20) continue;
      const tw = len * size * 0.66;
      const box = [x - tw / 2, y - size * 0.6, x + tw / 2, y + size * 0.6];
      if (placed.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
      placed.push(box);
      this.labelBoxes.set(l.g, box);
      const t = el('text', { x: x.toFixed(1), y: y.toFixed(1), class: `lbl ${l.cls}`, 'font-size': size.toFixed(1) });
      t.style.letterSpacing = `${(size * 0.08).toFixed(2)}px`;
      t.textContent = l.text;
      frag.appendChild(t);
    }
    this.labelG.replaceChildren(frag);
  }

  drawMarkers() {
    const frag = document.createDocumentFragment();
    for (const m of this.markers) {
      const g = this.geo[m.tid];
      if (!g || !Number.isFinite(g.c[0])) continue;
      const x = g.c[0] * this.k + this.x;
      const box = this.labelBoxes?.get(g);
      const y = box ? box[3] + 12 : g.c[1] * this.k + this.y;
      const grp = el('g', { class: `marker ${m.cls ?? ''}`, transform: `translate(${x.toFixed(1)},${y.toFixed(1)})` });
      const title = el('title');
      title.textContent = m.title ?? '';
      grp.append(el('circle', { r: 9 }), Object.assign(el('text', { y: 4 }), { textContent: m.icon }), title);
      frag.appendChild(grp);
    }
    this.markerG.replaceChildren(frag);
  }
}

/** Приглушений «картографічний» відтінок кольору держави для темної теми. */
export function mapColor(color) {
  const m = /hsl\((\d+(?:\.\d+)?),\s*(\d+)%,\s*(\d+)%\)/.exec(color ?? '');
  if (!m) return color ?? '#3a4048';
  const h = Number(m[1]), s = Number(m[2]), l = Number(m[3]);
  return `hsl(${h}, ${Math.round(24 + (s - 45) * 0.55)}%, ${Math.round(31 + (l - 45) * 0.55)}%)`;
}

export function scale(v, lo, hi, from = [150, 58, 52], to = [62, 128, 84]) {
  const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  const c = from.map((f, i) => Math.round(f + (to[i] - f) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
