// Live country context for the Idea builder's "scope of implementation" feature. Real, current data
// from two free, keyless, CORS-enabled sources — no account, no key, auto-updating:
//   • REST Countries (restcountries.com) — geography: region, population, area, capital.
//   • World Bank Open Data (api.worldbank.org, CC BY 4.0) — health system: physicians/1,000,
//     health spending (% GDP), rural population (%), GDP per capita — most recent non-empty value.
// Nothing here is invented; the facts are passed to the AI only as real context to scope feasibility.
import { store } from './util.js';

const DAY = 864e5;

// The country picker list (name + ISO2 + region), cached 7 days. Uses the World Bank country endpoint
// (free, keyless, CORS) — it's the same source as the indicators and is reliable; aggregates are dropped.
export async function loadCountryList() {
  const cached = store.get('countries', null);
  if (cached && cached.at && Date.now() - cached.at < 7 * DAY && Array.isArray(cached.list) && cached.list.length) return cached.list;
  try {
    const r = await fetch('https://api.worldbank.org/v2/country?format=json&per_page=400');
    if (!r.ok) throw new Error('countries ' + r.status);
    const j = await r.json();
    const rows = Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
    const list = rows
      .filter(c => c && c.region && c.region.value && c.region.value !== 'Aggregates' && c.iso2Code && /^[A-Z]{2}$/.test(c.iso2Code))
      .map(c => ({ name: c.name, code: c.iso2Code.toUpperCase(), region: c.region.value }))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (list.length) store.set('countries', { at: Date.now(), list });
    return list.length ? list : (cached && cached.list) || [];
  } catch (e) {
    return (cached && cached.list) || [];
  }
}

const WB_INDICATORS = [
  ['SP.POP.TOTL', 'population', v => Math.round(v).toLocaleString()],
  ['NY.GDP.PCAP.CD', 'GDP per capita (US$)', v => '$' + Math.round(v).toLocaleString()],
  ['SH.XPD.CHEX.GD.ZS', 'health spending (% of GDP)', v => v.toFixed(1) + '%'],
  ['SH.MED.PHYS.ZS', 'physicians per 1,000 people', v => v.toFixed(2)],
  ['SH.MED.BEDS.ZS', 'hospital beds per 1,000 people', v => v.toFixed(2)],
  ['SP.RUR.TOTL.ZS', 'rural population (%)', v => v.toFixed(1) + '%'],
];

async function worldBank(iso2) {
  const out = [];
  await Promise.all(WB_INDICATORS.map(async ([code, label, fmt]) => {
    try {
      const r = await fetch(`https://api.worldbank.org/v2/country/${iso2}/indicator/${code}?format=json&mrnev=1`);
      if (!r.ok) return;
      const j = await r.json();
      const row = Array.isArray(j) && Array.isArray(j[1]) ? j[1].find(x => x && x.value != null) : null;
      if (row) out.push({ label, value: fmt(row.value), year: row.date });
    } catch { /* skip this indicator */ }
  }));
  return out;
}

// Full context for one country: geography (REST Countries) + health-system indicators (World Bank).
// Returns { name, code, region, subregion, facts (compact string for the AI), rows (for the UI) }.
export async function fetchCountryContext(country) {
  const code = (country.code || '').toUpperCase();
  const key = 'countryctx:' + code;
  const cached = store.get(key, null);
  if (cached && cached.at && Date.now() - cached.at < 7 * DAY) return cached.ctx;
  const ctx = { name: country.name, code, region: country.region || '', subregion: '', facts: '', rows: [] };
  try {
    const r = await fetch(`https://restcountries.com/v3.1/alpha/${code}?fields=name,population,region,subregion,area,capital`);
    if (r.ok) {
      const d = await r.json();
      const c = Array.isArray(d) ? d[0] : d;
      if (c) {
        ctx.name = c?.name?.common || ctx.name; ctx.region = c?.region || ctx.region; ctx.subregion = c?.subregion || '';
        if (c.capital && c.capital[0]) ctx.rows.push({ label: 'Capital', value: c.capital[0] });
        if (c.region) ctx.rows.push({ label: 'Region', value: [c.subregion, c.region].filter(Boolean).join(', ') });
        if (c.area) ctx.rows.push({ label: 'Area', value: Math.round(c.area).toLocaleString() + ' km\u00b2' });
      }
    }
  } catch { /* geography optional */ }
  // Ensure a Region row even when REST Countries is unreachable (region comes from the World Bank list).
  if (ctx.region && !ctx.rows.some(r => r.label === 'Region')) ctx.rows.unshift({ label: 'Region', value: [ctx.subregion, ctx.region].filter(Boolean).join(', ') });
  const wb = await worldBank(code);
  ctx.rows.push(...wb.map(w => ({ label: w.label[0].toUpperCase() + w.label.slice(1), value: w.value + (w.year ? ` (${w.year})` : '') })));
  ctx.facts = [`${ctx.name}${ctx.region ? ` — ${[ctx.subregion, ctx.region].filter(Boolean).join(', ')}` : ''}`,
    ...ctx.rows.map(r => `${r.label}: ${r.value}`)].join('; ');
  store.set(key, { at: Date.now(), ctx });
  return ctx;
}
