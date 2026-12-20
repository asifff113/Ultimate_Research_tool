import { test } from "node:test";
import assert from "node:assert/strict";
import { adjacency, connectedComponents, forceLayout, layeredLayout, makeGraph, modularity, modularityClusters, seededRandom, type GraphEdge, type GraphNode } from "../../src/graph/index.ts";

const node = (id: string, weight = 1): GraphNode => ({ id, label: id, group: "", weight });
const edge = (source: string, target: string, weight = 1): GraphEdge => ({ source, target, weight });

// Two triangles (a b c) and (d e f) joined by one weak edge, and a loner g.
const twoTriangles = () =>
  makeGraph(["a", "b", "c", "d", "e", "f", "g"].map((id) => node(id)), [edge("a", "b"), edge("b", "c"), edge("a", "c"), edge("d", "e"), edge("e", "f"), edge("d", "f"), edge("c", "d")]);

test("makeGraph drops loops, unknown ends and duplicates, and adds up parallel edges", () => {
  const g = makeGraph([node("b"), node("a"), node("a", 9)], [edge("a", "b", 2), edge("b", "a", 3), edge("a", "a"), edge("a", "zzz"), edge("a", "b", 0)]);
  assert.deepEqual(g.nodes.map((n) => n.id), ["a", "b"]);
  assert.equal(g.nodes[0]!.weight, 1, "the first entry of a node wins");
  assert.deepEqual(g.edges, [{ source: "a", target: "b", weight: 5 }]);
  assert.equal(adjacency(g).get("b")!.get("a"), 5);
});

test("connected components are listed biggest first, loners included", () => {
  const g = makeGraph(["a", "b", "c", "x", "y", "z"].map((id) => node(id)), [edge("a", "b"), edge("b", "c"), edge("x", "y")]);
  assert.deepEqual(connectedComponents(g), [["a", "b", "c"], ["x", "y"], ["z"]]);
});

test("modularity clusters split two triangles and keep the loner alone", () => {
  const g = twoTriangles();
  const c = modularityClusters(g);
  assert.equal(c.a, c.b);
  assert.equal(c.b, c.c);
  assert.equal(c.d, c.e);
  assert.equal(c.e, c.f);
  assert.notEqual(c.a, c.d);
  assert.notEqual(c.g, c.a);
  assert.notEqual(c.g, c.d);
  assert.ok(modularity(g, c) > 0.3);
  assert.ok(modularity(g, c) > modularity(g, Object.fromEntries(g.nodes.map((n) => [n.id, 0]))), "better than one big group");
  assert.deepEqual(modularityClusters(g), c, "the same graph gives the same clusters");
  assert.equal(Math.min(...Object.values(c)), 0, "numbered from 0");
});

test("the modularity of a graph without edges is 0, and every node is its own cluster", () => {
  const g = makeGraph([node("a"), node("b")], []);
  assert.equal(modularity(g, { a: 0, b: 1 }), 0);
  assert.deepEqual(Object.values(modularityClusters(g)).sort(), [0, 1]);
});

test("the force layout is the same twice, differs with another seed, and keeps nodes apart", () => {
  const g = makeGraph(Array.from({ length: 60 }, (_, i) => node(`n${String(i).padStart(2, "0")}`)), Array.from({ length: 90 }, (_, i) => edge(`n${String(i % 60).padStart(2, "0")}`, `n${String((i * 7 + 3) % 60).padStart(2, "0")}`)));
  const a = forceLayout(g);
  const b = forceLayout(g);
  assert.deepEqual(a, b);
  assert.notDeepEqual(forceLayout(g, { seed: 2 }), a);
  const pts = Object.values(a);
  assert.equal(pts.length, 60);
  let least = Infinity;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) least = Math.min(least, Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y));
  assert.ok(least >= 34 - 0.05, `closest pair is ${least}`);
  assert.ok(pts.every((p) => p.x >= 0 && p.y >= 0 && Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test("nodes that start on top of each other are pulled apart", () => {
  const g = makeGraph([node("a"), node("b"), node("c")], []);
  const p = forceLayout(g, { width: 0, height: 0, iterations: 0 });
  assert.ok(Math.hypot(p.a!.x - p.b!.x, p.a!.y - p.b!.y) >= 33.9);
});

test("connected nodes end up closer than unconnected ones", () => {
  const p = forceLayout(twoTriangles());
  const d = (u: string, v: string) => Math.hypot(p[u]!.x - p[v]!.x, p[u]!.y - p[v]!.y);
  assert.ok((d("a", "b") + d("b", "c") + d("d", "e") + d("e", "f")) / 4 < (d("a", "e") + d("b", "f") + d("a", "f") + d("b", "d")) / 4);
});

test("the layered layout puts years left to right, unknown years last, and is repeatable", () => {
  const years: Record<string, number | null> = { a: 2010, b: 2012, c: 2012, d: 2015, e: null };
  const g = makeGraph(Object.keys(years).map((id) => node(id)), [edge("a", "b"), edge("a", "c"), edge("b", "d")]);
  const p = layeredLayout(g, (n) => years[n.id]!);
  assert.ok(p.a!.x < p.b!.x && p.b!.x === p.c!.x && p.c!.x < p.d!.x && p.d!.x < p.e!.x);
  assert.notEqual(p.b!.y, p.c!.y);
  assert.deepEqual(layeredLayout(g, (n) => years[n.id]!), p);
  assert.ok(Object.values(p).every((q) => q.y >= 0));
});

test("a crowded layer is split into columns that do not overlap", () => {
  const ids = Array.from({ length: 30 }, (_, i) => `n${String(i).padStart(2, "0")}`);
  const g = makeGraph(ids.map((id) => node(id)), []);
  const p = layeredLayout(g, () => 2020, { perColumn: 10 });
  const keys = new Set(Object.values(p).map((q) => `${q.x},${q.y}`));
  assert.equal(keys.size, 30);
});

test("seededRandom is repeatable and spreads over 0..1", () => {
  const a = seededRandom(5);
  const b = seededRandom(5);
  const xs = Array.from({ length: 5 }, () => a());
  assert.deepEqual(xs, Array.from({ length: 5 }, () => b()));
  assert.ok(xs.every((v) => v >= 0 && v < 1));
});
