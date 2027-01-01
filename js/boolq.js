// Boolean search for the Research hub: AND, OR, NOT, brackets and "quoted phrases".
// Operators are written in capitals, as in PubMed and Europe PMC. NOR is read as NOT, a leading minus
// (-surgery) is NOT, and words next to each other are joined by AND. NOT binds tightest, then AND, then OR.
// The same parsed query is used three ways: the full expression for databases that understand boolean
// search, the wanted terms only (NOT parts removed) for plain-text databases, and a filter that applies
// the whole logic, NOT included, to every merged result.

const OPS = { AND: 'AND', OR: 'OR', NOT: 'NOT', NOR: 'NOT', '&&': 'AND', '||': 'OR', and: 'AND' };   // lowercase "and" in plain wording just joins words
const STOP = new Set(['and', 'not', 'the', 'for', 'with', 'from', 'into']);

export function tokenize(src) {
  const s = String(src || ''), t = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')') { t.push({ k: c }); i++; continue; }
    if (c === '"' || c === '“' || c === '”') {
      let j = i + 1; while (j < s.length && !'"“”'.includes(s[j])) j++;
      const v = s.slice(i + 1, j).trim(); if (v) t.push({ k: 'term', v, phrase: true });
      i = j + 1; continue;
    }
    if (c === '-' && (i === 0 || /[\s(]/.test(s[i - 1])) && /[\w"(“]/.test(s[i + 1] || '')) { t.push({ k: 'NOT' }); i++; continue; }
    let j = i; while (j < s.length && !/[\s()"“”]/.test(s[j])) j++;
    const w = s.slice(i, j); i = j;
    if (OPS[w]) t.push({ k: OPS[w], nor: w === 'NOR' }); else t.push({ k: 'term', v: w });
  }
  return t;
}

// AST: {t:'term', v, phrase} | {t:'and', a:[...]} | {t:'or', a:[...]} | {t:'not', x}
export function parse(src) {
  const tk = tokenize(src); let p = 0;
  const peek = () => tk[p], eat = () => tk[p++];
  const startsUnary = x => x && (x.k === 'term' || x.k === '(' || x.k === 'NOT');
  function orX() {
    const a = [andX()];
    while (peek() && peek().k === 'OR') { eat(); a.push(andX()); }
    const b = a.filter(Boolean); return b.length > 1 ? { t: 'or', a: b } : b[0] || null;
  }
  function andX() {
    while (peek() && (peek().k === 'AND' || peek().k === 'OR')) eat();          // stray leading operator
    const a = [unary()];
    for (;;) {
      if (peek() && peek().k === 'AND') { eat(); a.push(unary()); continue; }
      if (startsUnary(peek())) { a.push(unary()); continue; }                     // implicit AND, and "A NOT B"
      break;
    }
    const b = a.filter(Boolean); return b.length > 1 ? { t: 'and', a: b } : b[0] || null;
  }
  function unary() {
    const x = peek(); if (!x) return null;
    if (x.k === 'NOT') { eat(); const y = unary(); return y ? { t: 'not', x: y } : null; }
    if (x.k === '(') { eat(); const e = orX(); if (peek() && peek().k === ')') eat(); return e; }
    if (x.k === ')') { eat(); return null; }                                       // unmatched bracket
    if (x.k === 'term') { eat(); return { t: 'term', v: x.v, phrase: !!x.phrase }; }
    eat(); return null;
  }
  let ast = orX();
  while (p < tk.length) { const more = orX(); if (more) ast = ast ? { t: 'and', a: [ast, more] } : more; else p++; }
  return ast;
}

export const hasOperators = src => tokenize(src).some(x => x.k !== 'term' && x.k !== 'AND') || /(^|\s)-\w/.test(String(src || ''));
export const usesNor = src => tokenize(src).some(x => x.nor);

const termStr = n => (n.phrase || /\s/.test(n.v)) ? `"${n.v}"` : n.v;
// Canonical boolean text for databases with boolean search.
export function toQuery(n, top = true) {
  if (!n) return '';
  if (n.t === 'term') return termStr(n);
  if (n.t === 'not') return `NOT ${n.x.t === 'term' ? termStr(n.x) : `(${toQuery(n.x, false)})`}`;
  const join = n.a.map(c => (c.t === 'and' || c.t === 'or') && c.t !== n.t ? `(${toQuery(c, false)})` : toQuery(c, false)).join(n.t === 'and' ? ' AND ' : ' OR ');
  return join;
}
// The same query with every NOT part removed, for databases that only take plain text.
export function positive(n) {
  if (!n) return null;
  if (n.t === 'term') return n;
  if (n.t === 'not') return null;
  const a = n.a.map(positive).filter(Boolean);
  return a.length > 1 ? { t: n.t, a } : a[0] || null;
}
export const positiveQuery = src => toQuery(positive(parse(src)));

export const words = v => String(v).toLowerCase().split(/[^a-z0-9'-]+/).filter(w => w.length > 2 && !STOP.has(w)).map(stem);
// Light stemming so word families match: surgery/surgical -> surg, sprinting/sprints -> sprint, injury/injuries -> injur.
export function stem(w) { const c = w.replace(/(ically|ical|ings|ing|ery|ies|ied|ed|al|es|s|y)$/, ''); return c.length >= 4 ? c : w.replace(/(ies|es|s|y)$/, '') || w; }
// Does a text (title + abstract) satisfy the whole query? A term matches when all its main words appear.
export function matcher(src) {
  const ast = parse(src);
  if (!ast) return () => true;
  const test = (n, t) => {
    if (n.t === 'term') { const ws = n._w || (n._w = words(n.v)); return ws.every(w => t.includes(w)); }
    if (n.t === 'not') return !test(n.x, t);
    if (n.t === 'and') return n.a.every(c => test(c, t));
    return n.a.some(c => test(c, t));
  };
  return text => test(ast, String(text || '').toLowerCase());
}
// Does a text hit any excluded (NOT) term anywhere in the query? Used for records with no abstract, which can't be
// checked against the whole query but must still honour every exclusion the reader asked for.
export function excluder(src) {
  const ast = parse(src);
  const negs = [];
  const walk = (n, neg) => { if (!n) return; if (n.t === 'term') { if (neg) negs.push(words(n.v)); return; }
    if (n.t === 'not') return walk(n.x, true); n.a.forEach(c => walk(c, neg)); };
  walk(ast, false);
  if (!negs.length) return () => false;
  return text => { const t = String(text || '').toLowerCase(); return negs.some(ws => ws.length && ws.every(w => t.includes(w))); };
}
// Plain-English reading of the query, shown under the search box.
export function explain(src) {
  const ast = parse(src); if (!ast) return '';
  return toQuery(ast);
}
