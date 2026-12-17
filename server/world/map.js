// Завантаження карти світу (TopoJSON world-atlas), побудова територій, сусідства та центроїдів.
import { createRequire } from 'node:module';
import * as topojson from 'topojson-client';
import { geoCentroid, geoArea, geoDistance } from 'd3-geo';
import { NATIONS, DEPENDENT_TERRITORIES } from '../data/nations.js';

const require = createRequire(import.meta.url);
const rawTopology = require('world-atlas/countries-110m.json');
const worldCountries = require('world-countries');

const ccn3ToCca3 = {};
for (const c of worldCountries) if (c.ccn3) ccn3ToCca3[c.ccn3] = c.cca3;
const SPECIAL_BY_NAME = { 'N. Cyprus': 'NCY', Somaliland: 'SML', Kosovo: 'XKX' };

function territoryIdFor(geom) {
  if (geom.id && ccn3ToCca3[geom.id]) return ccn3ToCca3[geom.id];
  return SPECIAL_BY_NAME[geom.properties?.name] ?? null;
}

// Топологія з id = код території, без Антарктиди.
const topology = structuredClone(rawTopology);
topology.objects.countries.geometries = topology.objects.countries.geometries
  .map((g) => ({ ...g, id: territoryIdFor(g) }))
  .filter((g) => g.id && g.id !== 'ATA');

const geoms = topology.objects.countries.geometries;
const neighborIdx = topojson.neighbors(geoms);
const features = topojson.feature(topology, topology.objects.countries).features;

export const TERRITORIES = {};
features.forEach((f, i) => {
  const id = f.id;
  const base = NATIONS[id] ?? DEPENDENT_TERRITORIES[id];
  TERRITORIES[id] = {
    id,
    name: base ? base[0] : f.properties.name,
    centroid: geoCentroid(f),
    area: geoArea(f), // у стерадіанах — лише для відносних порівнянь
    neighbors: neighborIdx[i].map((j) => geoms[j].id),
  };
});

// Додаткові морські/вузькі зв'язки, яких немає у спільних кордонах карти 110m.
const EXTRA_LINKS = [
  ['GBR', 'FRA'], ['GBR', 'IRL'], ['DNK', 'SWE'], ['DNK', 'DEU'], ['ESP', 'MAR'], ['ITA', 'TUN'],
  ['JPN', 'KOR'], ['JPN', 'RUS'], ['TWN', 'CHN'], ['TWN', 'PHL'], ['LKA', 'IND'], ['CUB', 'USA'],
  ['BHS', 'USA'], ['FIN', 'EST'], ['SWE', 'FIN'], ['TUR', 'CYP'], ['GRC', 'CYP'], ['IDN', 'AUS'],
  ['PNG', 'AUS'], ['NZL', 'AUS'], ['SAU', 'EGY'], ['YEM', 'DJI'], ['YEM', 'ERI'], ['MDG', 'MOZ'],
  ['ISL', 'GBR'], ['ISL', 'GRL'], ['GRL', 'CAN'], ['HTI', 'CUB'], ['JAM', 'CUB'], ['TTO', 'VEN'],
  ['PRI', 'DOM'], ['ITA', 'ALB'], ['NOR', 'GBR'], ['ESP', 'DZA'], ['FLK', 'ARG'], ['BHR', 'SAU'],
  ['PHL', 'MYS'], ['IDN', 'PHL'], ['SGP', 'MYS'], ['FJI', 'VUT'], ['VUT', 'NCL'], ['SLB', 'PNG'],
  ['NCY', 'TUR'], ['KOR', 'CHN'], ['RUS', 'USA'], ['DEU', 'SWE'], ['ATF', 'MDG'], ['BRN', 'IDN'],
];
for (const [a, b] of EXTRA_LINKS) {
  if (!TERRITORIES[a] || !TERRITORIES[b]) continue;
  if (!TERRITORIES[a].neighbors.includes(b)) TERRITORIES[a].neighbors.push(b);
  if (!TERRITORIES[b].neighbors.includes(a)) TERRITORIES[b].neighbors.push(a);
}

export const TERRITORY_IDS = Object.keys(TERRITORIES);

export function territoryDistance(a, b) {
  return geoDistance(TERRITORIES[a].centroid, TERRITORIES[b].centroid); // радіани
}

// Детальніша карта (1:50 млн) для відображення. Межі територій симуляції лишаються з 1:110 млн,
// а дрібні острівні держави, яких немає в симуляції, малюються як нейтральна суша.
let clientTopology = null;
export function getClientTopology() {
  if (clientTopology) return clientTopology;
  const detailed = structuredClone(require('world-atlas/countries-50m.json'));
  detailed.objects.countries.geometries = detailed.objects.countries.geometries
    .map((g) => ({ ...g, id: territoryIdFor(g), properties: { name: g.properties?.name } }))
    .filter((g) => g.id && g.id !== 'ATA');
  clientTopology = detailed;
  return clientTopology;
}

/** ISO3 → ISO2 (для прапорів). */
export const FLAG_CODES = {};
for (const c of worldCountries) if (c.cca3 && c.cca2) FLAG_CODES[c.cca3] = c.cca2.toLowerCase();
FLAG_CODES.XKX = 'xk';
