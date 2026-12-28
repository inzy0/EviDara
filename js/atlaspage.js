// #atlas: the Evidence Atlas (js/atlas3d.js) as an app page. The same globe as the home page: every MeSH 2026
// disease heading, raised by how much Europe PMC has indexed under it (2016-2026), with the World <-> India lens.
// Picking a heading (tap a point or search) shows its counts and opens it in the Research hub.
import { h } from './util.js';
import { icon } from './icons.js';

const fmt = n => Number(n || 0).toLocaleString('en-IN');

export async function atlasPage() {
  const view = document.getElementById('view');
  const stage = h('div', { class: 'atlas-stage', role: 'application', 'aria-label': 'Evidence Atlas: drag to turn, tap a point to read it' });
  const pickBar = h('div', { class: 'atlas-pick', 'aria-live': 'polite' }, h('span', { class: 'meta' }, 'Tap a point or search a condition to read its numbers.'));
  view.replaceChildren(h('section', { class: 'section wide atlas-page' },
    h('div', { class: 'kicker' }, 'Research tools'),
    h('h2', {}, 'Evidence atlas'),
    h('p', { class: 'sub' }, 'Every MeSH 2026 disease heading as one point, raised by how much it has been studied (Europe PMC, 2016 to 2026). Drag to turn it, pick a body system on the right, and scrub the lens from the world\u2019s research to India\u2019s. Counts measure research attention, not disease burden.'),
    stage, pickBar));

  let atlas = null;
  const showPick = name => {
    const d = name && atlas?.info(name);
    if (!d) { pickBar.replaceChildren(h('span', { class: 'meta' }, 'Tap a point or search a condition to read its numbers.')); return; }
    const share = d.world ? (d.india / d.world * 100) : 0;
    pickBar.replaceChildren(
      h('div', { class: 'atlas-pick-main' }, h('span', { class: 'kicker' }, d.group), h('b', {}, d.name)),
      h('div', { class: 'atlas-pick-nums' },
        h('span', {}, h('b', {}, fmt(d.world)), ' papers worldwide'),
        h('span', {}, h('b', {}, fmt(d.india)), ' with an Indian affiliation', d.world ? ` (${share.toFixed(1)}%)` : ''),
        d.ratio >= 2 ? h('span', { class: 'chip warn' }, `India studies it ${d.ratio.toFixed(1)}\u00d7 its average share`) : null),
      h('a', { class: 'btn', href: `#hub?q=${encodeURIComponent(d.name)}` }, icon('search', 16), ' Search it in the Research hub'));
  };

  try {
    const M = await import('./atlas3d.js');
    if (!document.body.contains(stage)) return; // navigated away while loading
    atlas = await M.mountAtlas(stage, { onPick: name => showPick(name) });
    // Stop the render loop when the page is left.
    const mo = new MutationObserver(() => { if (!document.body.contains(stage)) { atlas?.destroy?.(); mo.disconnect(); } });
    mo.observe(view, { childList: true });
  } catch (e) {
    stage.replaceChildren(h('div', { class: 'empty' }, 'The atlas could not load here: ' + (e?.message || e)));
  }
}
