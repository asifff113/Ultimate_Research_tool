// Where to put the nodes. Both layouts are deterministic: the same graph and options give the same positions,
// on every run. Positions are in an arbitrary unit (think pixels); the first node of the box is at (0, 0).

import { adjacency, type Graph, type GraphNode, type Positions } from "./model.ts";

export interface ForceOptions {
  /** Seed of the pseudo-random start (default 1). Change it for a different, equally valid picture. */
  seed?: number;
  /** Rounds of the simulation (default 300). */
  iterations?: number;
  /** The least distance kept between any two node centres (default 34). */
  minDistance?: number;
  /** Size of the box the nodes start in; by default it grows with the number of nodes. */
  width?: number;
  height?: number;
}

/** A small seeded random number generator (mulberry32): 0 <= value < 1. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Moves nodes that are closer than `min` apart until none is, or `passes` rounds are used. Mutates x and y. */
function separate(x: number[], y: number[], min: number, passes = 300): void {
  const n = x.length;
  for (let pass = 0; pass < passes; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = x[j]! - x[i]!;
        let dy = y[j]! - y[i]!;
        let d = Math.hypot(dx, dy);
        if (d >= min) continue;
        if (d < 1e-9) {
          // On top of each other: push apart in a direction that depends only on the two indexes.
          const angle = ((i * 7919 + j * 104729) % 360) * (Math.PI / 180);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          d = 1;
        }
        const push = (min - d) / 2 + 0.01;
        x[i]! -= (dx / d) * push;
        y[i]! -= (dy / d) * push;
        x[j]! += (dx / d) * push;
        y[j]! += (dy / d) * push;
        moved = true;
      }
    }
    if (!moved) return;
  }
}

/**
 * A force-directed layout (Fruchterman and Reingold): nodes push each other away, edges pull their ends
 * together (a heavier edge pulls harder), and a weak pull to the middle keeps separate parts on the page.
 * The start is a seeded random scatter and the number of rounds is fixed, so the result is repeatable.
 * Afterwards nodes are pushed apart until every pair is at least `minDistance` apart, and the picture is
 * moved so its top-left corner is at (0, 0). Cost grows with the square of the node count: fine for a few
 * hundred nodes.
 */
export function forceLayout(graph: Graph, opts: ForceOptions = {}): Positions {
  const nodes = graph.nodes;
  const n = nodes.length;
  if (!n) return {};
  const minDistance = opts.minDistance ?? 34;
  const side = Math.max(minDistance * 4, Math.sqrt(n) * minDistance * 3);
  const width = opts.width ?? side * 1.4;
  const height = opts.height ?? side;
  const rand = seededRandom(opts.seed ?? 1);
  const index = new Map(nodes.map((nd, i) => [nd.id, i]));
  const x = nodes.map(() => rand() * width);
  const y = nodes.map(() => rand() * height);
  const edges = graph.edges.map((e) => ({ a: index.get(e.source)!, b: index.get(e.target)!, w: 1 + Math.log(Math.max(1, e.weight)) }));
  const k = Math.sqrt((width * height) / n) * 0.9;
  const iterations = opts.iterations ?? 300;
  const dx = new Array<number>(n);
  const dy = new Array<number>(n);
  for (let it = 0; it < iterations; it++) {
    const temp = (Math.max(width, height) / 10) * (1 - it / iterations) + 0.1;
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let vx = x[i]! - x[j]!;
        let vy = y[i]! - y[j]!;
        let d = Math.hypot(vx, vy);
        if (d < 0.01) {
          vx = ((i + 1) * 0.37) % 1 || 0.5;
          vy = ((j + 1) * 0.61) % 1 || 0.5;
          d = Math.hypot(vx, vy);
        }
        const f = (k * k) / d / d;
        dx[i]! += vx * f;
        dy[i]! += vy * f;
        dx[j]! -= vx * f;
        dy[j]! -= vy * f;
      }
    }
    for (const e of edges) {
      const vx = x[e.a]! - x[e.b]!;
      const vy = y[e.a]! - y[e.b]!;
      const d = Math.hypot(vx, vy) || 0.01;
      const f = (d / k) * e.w;
      dx[e.a]! -= vx * f;
      dy[e.a]! -= vy * f;
      dx[e.b]! += vx * f;
      dy[e.b]! += vy * f;
    }
    for (let i = 0; i < n; i++) {
      dx[i]! += (width / 2 - x[i]!) * 0.02;
      dy[i]! += (height / 2 - y[i]!) * 0.02;
      const len = Math.hypot(dx[i]!, dy[i]!) || 1;
      const step = Math.min(len, temp);
      x[i]! = Math.min(width * 1.5, Math.max(-width * 0.5, x[i]! + (dx[i]! / len) * step));
      y[i]! = Math.min(height * 1.5, Math.max(-height * 0.5, y[i]! + (dy[i]! / len) * step));
    }
  }
  separate(x, y, minDistance);
  const left = Math.min(...x);
  const top = Math.min(...y);
  return Object.fromEntries(nodes.map((nd, i) => [nd.id, { x: round2(x[i]! - left), y: round2(y[i]! - top) }]));
}

export interface LayeredOptions {
  /** Distance between two layers (default 80). */
  layerGap?: number;
  /** Distance between two nodes of a layer (default 36). */
  rowGap?: number;
  /** Most nodes in one column of a layer; more start a second column beside it (default 14). */
  perColumn?: number;
  /** Distance between the columns of one layer (default 60). */
  columnGap?: number;
}

/**
 * Layers from left to right by a number such as the year (the lowest first); nodes with no number
 * (`null`) share a last layer. Inside a layer, nodes are ordered by the average height of their neighbours
 * in the layer before (a few sweeps, which untangles most crossings), ties by id. Layers with many nodes are
 * split into columns of `perColumn`. Layers are spaced evenly, whatever the gaps between the numbers.
 */
export function layeredLayout(graph: Graph, layerOf: (node: GraphNode) => number | null, opts: LayeredOptions = {}): Positions {
  const layerGap = opts.layerGap ?? 80;
  const rowGap = opts.rowGap ?? 36;
  const perColumn = Math.max(1, opts.perColumn ?? 14);
  const columnGap = opts.columnGap ?? 60;
  const adj = adjacency(graph);
  const layerNo = new Map<string, number>();
  for (const nd of graph.nodes) layerNo.set(nd.id, layerOf(nd) ?? Number.POSITIVE_INFINITY);
  const keys = [...new Set(layerNo.values())].sort((a, b) => a - b);
  const layers = keys.map((k) => graph.nodes.filter((nd) => layerNo.get(nd.id) === k).map((nd) => nd.id));
  const rank = new Map<string, number>(); // position inside the layer, 0..len-1
  layers.forEach((l) => l.forEach((id, i) => rank.set(id, i)));
  const barycentre = (id: string, other: (nb: string) => boolean): number | null => {
    let sum = 0;
    let w = 0;
    for (const [nb, weight] of adj.get(id)!) if (other(nb)) (sum += rank.get(nb)! * weight, (w += weight));
    return w ? sum / w : null;
  };
  for (let sweep = 0; sweep < 4; sweep++) {
    const order = sweep % 2 === 0 ? layers.map((_, i) => i) : layers.map((_, i) => layers.length - 1 - i);
    for (const li of order) {
      const prev = layers[li + (sweep % 2 === 0 ? -1 : 1)];
      if (!prev) continue;
      const inPrev = new Set(prev);
      const keyed = layers[li]!.map((id) => ({ id, b: barycentre(id, (nb) => inPrev.has(nb)) ?? rank.get(id)! }));
      keyed.sort((a, b) => a.b - b.b || (a.id < b.id ? -1 : 1));
      layers[li] = keyed.map((k) => k.id);
      layers[li]!.forEach((id, i) => rank.set(id, i));
    }
  }
  const out: Positions = {};
  layers.forEach((layer, li) => {
    const rows = Math.min(layer.length, perColumn);
    layer.forEach((id, i) => {
      const col = Math.floor(i / perColumn);
      const row = i % perColumn;
      out[id] = { x: round2(li * layerGap + col * columnGap), y: round2((row - (rows - 1) / 2) * rowGap + ((perColumn - 1) / 2) * rowGap) };
    });
  });
  return out;
}
