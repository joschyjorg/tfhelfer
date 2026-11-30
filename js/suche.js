'use strict';
// Reine Rechenfunktionen (ohne Oberfläche): Suche nach Betriebsstellen, Reihenfolge einer Strecke, Lücken im Netz.
const Suche = (() => {
  // Kombinierende Akzentzeichen (U+0300 bis U+036F) entfernen
  const ACCENTS = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');
  // ä = ae, ö = oe, ü = ue, ß = ss; Groß/Klein egal
  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .normalize('NFD').replace(ACCENTS, '');
  }
  // Zweite, mildere Schreibweise: Umlaute einfach ohne Punkte (Brücke = Brucke), damit beides gefunden wird
  function strip(s) {
    return String(s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(ACCENTS, '');
  }

  // Index einmal aufbauen (beim Öffnen der Auswahl): so bleibt das Tippen auch bei Tausenden Einträgen sofort.
  // entries: [{ ril, name, ... }] -> alphabetisch sortiert, mit vorbereiteten Suchtexten
  function index(entries) {
    const coll = new Intl.Collator('de');
    return entries.map(e => Object.assign({}, e, { n: norm(e.name), m: strip(e.name), r: /^TMP-/.test(e.ril) ? '' : norm(e.rilText !== undefined ? e.rilText : e.ril), a: e.alt ? norm(e.alt) : '' }))
      .sort((a, b) => coll.compare(a.n, b.n) || coll.compare(a.r, b.r));
  }
  const WORD_SEP = /[\s\-\/(),.]/;
  function atWordStart(text, q) {
    for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) {
      if (i === 0 || WORD_SEP.test(text[i - 1])) return true;
    }
    return false;
  }
  // Treffer in drei Gruppen, je alphabetisch: 1. der Name BEGINNT mit der Eingabe, 2. ein anderes Wort des Namens
  // (oder die Ril 100) beginnt damit, 3. die Eingabe kommt irgendwo sonst vor
  function search(idx, query) {
    const raw = String(query || '').trim();
    if (!raw) return idx;
    const qn = norm(raw), qm = strip(raw);
    const start = [], word = [], rest = [];
    for (const e of idx) {
      const inName = e.n.includes(qn) || e.m.includes(qm), inRil = e.r !== '' && e.r.includes(qn), inAlt = e.a !== '' && e.a.includes(qn);
      if (!inName && !inRil && !inAlt) continue;
      if (e.n.startsWith(qn) || e.m.startsWith(qm) || (inAlt && e.a.startsWith(qn))) start.push(e);
      else if ((e.r !== '' && e.r.startsWith(qn)) || atWordStart(e.n, qn) || atWordStart(e.m, qm) || (inAlt && atWordStart(e.a, qn))) word.push(e);
      else rest.push(e);
    }
    return start.concat(word, rest);
  }

  // ---------- Netz ----------
  function neighbours(net) {
    const adj = new Map(net.stations.map(s => [s.ril100, []]));
    for (const g of net.segments) {
      if (!adj.has(g.from) || !adj.has(g.to)) continue;
      adj.get(g.from).push({ to: g.to, len: g.length_km * 1000 });
      adj.get(g.to).push({ to: g.from, len: g.length_km * 1000 });
    }
    return adj;
  }
  // Zusammenhängende Teile, beschränkt auf die Menge "ids"
  function parts(adj, ids) {
    const inSet = new Set(ids), comp = new Map();
    let n = 0;
    for (const id of ids) {
      if (comp.has(id)) continue;
      const todo = [id];
      comp.set(id, n);
      while (todo.length) {
        for (const e of adj.get(todo.pop())) {
          if (inSet.has(e.to) && !comp.has(e.to)) { comp.set(e.to, n); todo.push(e.to); }
        }
      }
      n++;
    }
    return { comp, count: n };
  }
  // Kürzeste Luftlinie zwischen je zwei Teilen: Map "i|j" -> { a, b, d }
  function gaps(byId, comp) {
    const list = [...comp.keys()], best = new Map();
    for (let i = 0; i < list.length; i++) {
      const A = byId.get(list[i]), ca = comp.get(list[i]);
      for (let j = i + 1; j < list.length; j++) {
        const cb = comp.get(list[j]);
        if (ca === cb) continue;
        const B = byId.get(list[j]);
        const d = Geo.dist([A.lat, A.lon], [B.lat, B.lon]);
        const key = ca < cb ? ca + '|' + cb : cb + '|' + ca;
        const old = best.get(key);
        if (!old || d < old.d) best.set(key, ca < cb ? { i: ca, j: cb, a: A.ril100, b: B.ril100, d } : { i: cb, j: ca, a: B.ril100, b: A.ril100, d });
      }
    }
    return best;
  }
  function farthest(adj, from) {
    const dist = new Map([[from, 0]]), done = new Set();
    for (;;) {
      let u = null;
      for (const [k, d] of dist) if (!done.has(k) && (u === null || d < dist.get(u))) u = k;
      if (u === null) return dist;
      done.add(u);
      for (const e of adj.get(u)) {
        const nd = dist.get(u) + e.len;
        if (!dist.has(e.to) || nd < dist.get(e.to)) dist.set(e.to, nd);
      }
    }
  }

  // Betriebsstellen einer Strecke in Linienreihenfolge. Die Reihenfolge steht nicht in den Daten und wird berechnet:
  // Abschnitte zwischen den Stationen dieser Strecke; getrennte Teile werden über die kürzeste Luftlinie verbunden;
  // sortiert wird nach dem Weg von einem Ende. Die Richtung folgt der Reihenfolge in den persönlichen Daten
  // (dort stehen die Stationen so, wie sie aus dem Streckenbuch eingelesen wurden).
  // ids: Ril 100 der Strecke in der Reihenfolge der persönlichen Daten
  function lineOrder(net, ids) {
    const byId = new Map(net.stations.map(s => [s.ril100, s]));
    const list = ids.filter(id => byId.has(id));
    if (list.length < 3) return list;
    const all = neighbours(net), inSet = new Set(list);
    const adj = new Map(list.map(id => [id, all.get(id).filter(e => inSet.has(e.to))]));
    const { comp, count } = parts(adj, list);
    if (count > 1) {
      // Teile so verbinden, dass die Lücken insgesamt am kleinsten sind (minimaler Spannbaum)
      const edges = [...gaps(byId, comp).values()].sort((x, y) => x.d - y.d);
      const root = Array.from({ length: count }, (_, i) => i);
      const find = i => (root[i] === i ? i : (root[i] = find(root[i])));
      for (const g of edges) {
        const x = find(g.i), y = find(g.j);
        if (x === y) continue;
        root[x] = y;
        adj.get(g.a).push({ to: g.b, len: g.d });
        adj.get(g.b).push({ to: g.a, len: g.d });
      }
    }
    const argmax = m => [...m].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    const end = argmax(farthest(adj, list[0]));
    const dist = farthest(adj, end);
    const out = list.slice().sort((a, b) => dist.get(a) - dist.get(b));
    const pos = new Map(out.map((id, i) => [id, i]));
    let score = 0;
    for (let i = 1; i < list.length; i++) score += Math.sign(pos.get(list[i]) - pos.get(list[i - 1]));
    return score < 0 ? out.reverse() : out;
  }

  // Warum gibt es keinen Weg von a nach b? Kette der Lücken zwischen den nicht verbundenen Netzteilen.
  // Ergebnis: [] = verbunden, sonst [{ a, b, d }] (a, b: Ril 100 an den beiden Rändern, d: Luftlinie in m)
  function gapChain(net, from, to) {
    const byId = new Map(net.stations.map(s => [s.ril100, s]));
    const { comp, count } = parts(neighbours(net), [...byId.keys()]);
    const start = comp.get(from), goal = comp.get(to);
    if (start === goal) return [];
    const all = [...gaps(byId, comp).values()];
    // Weg über die Netzteile mit möglichst kleinen Lücken (Quadrate: viele kleine Lücken sind besser als eine große)
    const cost = new Array(count).fill(Infinity), prev = new Array(count).fill(null), done = new Set();
    cost[start] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < count; i++) if (!done.has(i) && cost[i] < Infinity && (u < 0 || cost[i] < cost[u])) u = i;
      if (u < 0 || u === goal) break;
      done.add(u);
      for (const g of all) {
        if (g.i !== u && g.j !== u) continue;
        const v = g.i === u ? g.j : g.i;
        const c = cost[u] + g.d * g.d;
        if (c < cost[v]) { cost[v] = c; prev[v] = { from: u, a: g.i === u ? g.a : g.b, b: g.i === u ? g.b : g.a, d: g.d }; }
      }
    }
    const chain = [];
    for (let c = goal; c !== start && prev[c]; c = prev[c].from) chain.unshift({ a: prev[c].a, b: prev[c].b, d: prev[c].d });
    return chain;
  }

  return { norm, strip, index, search, lineOrder, gapChain };
})();
