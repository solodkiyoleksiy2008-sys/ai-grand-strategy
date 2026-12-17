// Інтерактивна карта світу (SVG + d3-geo): масштабування, перетягування, режими відображення.
/* global d3, topojson */
const SVG_NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}) => {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

export class WorldMap {
  constructor(container, topology, { onClick, onHover, labels = true } = {}) {
    this.container = container;
    this.onClick = onClick;
    this.onHover = onHover;
    this.showLabels = labels;
    this.features = topojson.feature(topology, topology.objects.countries).features;
    this.width = 1000;
    this.height = 520;
    this.projection = d3.geoNaturalEarth1().fitExtent([[5, 5], [this.width - 5, this.height - 5]], { type: 'FeatureCollection', features: this.features });
    this.path = d3.geoPath(this.projection);
    this.k = 1; this.tx = 0; this.ty = 0;
    this.paths = {};
    this.centroids = {};
    this.areas = {};
    this.build();
  }

  build() {
    const svg = el('svg', { viewBox: `0 0 ${this.width} ${this.height}`, preserveAspectRatio: 'xMidYMid meet' });
    const defs = el('defs');
    this.defs = defs;
    svg.appendChild(defs);
    this.g = el('g');
    svg.appendChild(this.g);
    this.landG = el('g');
    this.overlayG = el('g');
    this.labelG = el('g');
    this.g.append(this.landG, this.overlayG, this.labelG);
    for (const f of this.features) {
      const p = el('path', { d: this.path(f) || '', class: 'terr', 'data-id': f.id });
      this.paths[f.id] = p;
      this.centroids[f.id] = this.path.centroid(f);
      this.areas[f.id] = this.path.area(f);
      p.addEventListener('click', (e) => { if (!this.dragged) this.onClick?.(f.id, e); });
      p.addEventListener('mousemove', (e) => this.onHover?.(f.id, e));
      p.addEventListener('mouseleave', () => this.onHover?.(null));
      this.landG.appendChild(p);
    }
    this.svg = svg;
    this.container.innerHTML = '';
    this.container.appendChild(svg);
    this.setupZoom();
  }

  setupZoom() {
    const svg = this.svg;
    const toSvg = (e) => {
      const r = svg.getBoundingClientRect();
      const scale = Math.min(r.width / this.width, r.height / this.height);
      const ox = (r.width - this.width * scale) / 2;
      const oy = (r.height - this.height * scale) / 2;
      return [(e.clientX - r.left - ox) / scale, (e.clientY - r.top - oy) / scale];
    };
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [mx, my] = toSvg(e);
      const nk = Math.max(1, Math.min(14, this.k * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
      this.tx = mx - ((mx - this.tx) * nk) / this.k;
      this.ty = my - ((my - this.ty) * nk) / this.k;
      this.k = nk;
      this.applyTransform();
    }, { passive: false });
    let start = null;
    svg.addEventListener('mousedown', (e) => { start = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty }; this.dragged = false; });
    window.addEventListener('mousemove', (e) => {
      if (!start) return;
      const r = svg.getBoundingClientRect();
      const scale = Math.min(r.width / this.width, r.height / this.height);
      const dx = (e.clientX - start.x) / scale;
      const dy = (e.clientY - start.y) / scale;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.dragged = true;
      this.tx = start.tx + dx;
      this.ty = start.ty + dy;
      this.applyTransform();
    });
    window.addEventListener('mouseup', () => { start = null; setTimeout(() => { this.dragged = false; }, 0); });
  }

  applyTransform() {
    const maxX = 0, minX = this.width - this.width * this.k;
    const maxY = 0, minY = this.height - this.height * this.k;
    this.tx = Math.min(maxX + 200, Math.max(minX - 200, this.tx));
    this.ty = Math.min(maxY + 100, Math.max(minY - 100, this.ty));
    this.g.setAttribute('transform', `translate(${this.tx},${this.ty}) scale(${this.k})`);
    this.labelG.querySelectorAll('text').forEach((t) => t.setAttribute('font-size', (Number(t.dataset.size) / Math.sqrt(this.k)).toFixed(2)));
  }

  focus(id) {
    const c = this.centroids[id];
    if (!c || Number.isNaN(c[0])) return;
    this.k = Math.max(this.k, 2.5);
    this.tx = this.width / 2 - c[0] * this.k;
    this.ty = this.height / 2 - c[1] * this.k;
    this.applyTransform();
  }

  stripe(id, colorA, colorB) {
    const pid = `st-${id}`;
    let pat = this.defs.querySelector(`#${pid}`);
    if (!pat) {
      pat = el('pattern', { id: pid, patternUnits: 'userSpaceOnUse', width: 4, height: 4, patternTransform: 'rotate(45)' });
      pat.append(el('rect', { width: 4, height: 4 }), el('rect', { width: 2, height: 4 }));
      this.defs.appendChild(pat);
    }
    pat.children[0].setAttribute('fill', colorA);
    pat.children[1].setAttribute('fill', colorB);
    return `url(#${pid})`;
  }

  /**
   * Перемалювати карту: fills — {territoryId: color}, extra — {selected, contested:Set, occupied:{tid: [owner, occ]}, labels:[{text, at:tid, size}], warLines:[[tidA,tidB]]}
   */
  render(fills, extra = {}) {
    for (const [id, p] of Object.entries(this.paths)) {
      const occ = extra.occupied?.[id];
      p.setAttribute('fill', occ ? this.stripe(id, occ[0], occ[1]) : fills[id] ?? '#333');
      p.classList.toggle('sel', extra.selected?.has?.(id) ?? false);
      p.classList.toggle('contested', extra.contested?.has(id) ?? false);
    }
    this.overlayG.innerHTML = '';
    for (const [a, b] of extra.warLines ?? []) {
      const ca = this.centroids[a], cb = this.centroids[b];
      if (!ca || !cb || Number.isNaN(ca[0]) || Number.isNaN(cb[0])) continue;
      this.overlayG.appendChild(el('line', { x1: ca[0], y1: ca[1], x2: cb[0], y2: cb[1], class: 'war-line' }));
    }
    this.labelG.innerHTML = '';
    if (this.showLabels) {
      for (const l of extra.labels ?? []) {
        const c = this.centroids[l.at];
        if (!c || Number.isNaN(c[0])) continue;
        const t = el('text', { x: c[0], y: c[1], class: 'label' });
        t.dataset.size = l.size;
        t.setAttribute('font-size', (l.size / Math.sqrt(this.k)).toFixed(2));
        t.textContent = l.text;
        this.labelG.appendChild(t);
      }
    }
  }
}

// Колірні шкали
export function scale(v, lo, hi, from = [200, 60, 50], to = [70, 170, 90]) {
  const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  const c = from.map((f, i) => Math.round(f + (to[i] - f) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
