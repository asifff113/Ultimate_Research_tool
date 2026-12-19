// A small graph shared by the tools that draw networks (citation map, bibliometrics). It knows nothing about
// papers: a node has an id, a label, a group (any string, for example a cluster or a year) and a weight (how
// big to draw it). Edges are undirected and weighted. Everything here is pure and works offline.

export interface GraphNode {
  id: string;
  label: string;
  /** Any string the caller wants to colour by: a cluster number, a year, a kind of node. */
  group: string;
  /** How important the node is (citations, a count). Drawn as size; never negative. */
  weight: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  /** How strong the tie is (a count of shared references, say). Always positive. */
  weight: number;
}

export interface Graph {
  /** Sorted by id, so the same input always gives the same order. */
  nodes: GraphNode[];
  /** Undirected, one per pair of nodes (source id < target id), sorted. */
  edges: GraphEdge[];
}

export interface GraphPoint {
  x: number;
  y: number;
}

/** Where each node is, by node id. */
export type Positions = Record<string, GraphPoint>;

/**
 * Builds a graph from nodes and edges. A node listed twice keeps its first entry. An edge to a node that is
 * not listed, a loop (a node to itself) and an edge without a positive weight are dropped. Two edges between
 * the same pair of nodes, in either direction, become one whose weight is their sum.
 */
export function makeGraph(nodes: GraphNode[], edges: GraphEdge[]): Graph {
  const byId = new Map<string, GraphNode>();
  for (const n of nodes) if (!byId.has(n.id)) byId.set(n.id, { ...n, weight: Math.max(0, n.weight) || 0 });
  const merged = new Map<string, GraphEdge>();
  for (const e of edges) {
    if (e.source === e.target || !(e.weight > 0) || !byId.has(e.source) || !byId.has(e.target)) continue;
    const [source, target] = e.source < e.target ? [e.source, e.target] : [e.target, e.source];
    const key = `${source}\u0000${target}`;
    const old = merged.get(key);
    if (old) old.weight += e.weight;
    else merged.set(key, { source, target, weight: e.weight });
  }
  return {
    nodes: [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    edges: [...merged.values()].sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : a.target < b.target ? -1 : a.target > b.target ? 1 : 0)),
  };
}

/** For each node id, its neighbours and the weight of the tie. */
export function adjacency(graph: Graph): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>(graph.nodes.map((n) => [n.id, new Map()]));
  for (const e of graph.edges) {
    out.get(e.source)!.set(e.target, e.weight);
    out.get(e.target)!.set(e.source, e.weight);
  }
  return out;
}

/** The box that holds every position: `{ minX, minY, maxX, maxY }`, all 0 for no positions. */
export function bounds(positions: Positions): { minX: number; minY: number; maxX: number; maxY: number } {
  const pts = Object.values(positions);
  if (!pts.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return {
    minX: Math.min(...pts.map((p) => p.x)),
    minY: Math.min(...pts.map((p) => p.y)),
    maxX: Math.max(...pts.map((p) => p.x)),
    maxY: Math.max(...pts.map((p) => p.y)),
  };
}
