// Groups of nodes: connected components, and clusters found by greedy modularity.

import { adjacency, type Graph } from "./model.ts";

/** Sorts groups of ids: biggest first, ties by the smallest id. Each group is sorted too. */
function bySize(groups: string[][]): string[][] {
  for (const g of groups) g.sort();
  return groups.sort((a, b) => b.length - a.length || (a[0]! < b[0]! ? -1 : 1));
}

/** The connected components, biggest first. A node with no edge is a component of its own. */
export function connectedComponents(graph: Graph): string[][] {
  const adj = adjacency(graph);
  const seen = new Set<string>();
  const groups: string[][] = [];
  for (const n of graph.nodes) {
    if (seen.has(n.id)) continue;
    const group: string[] = [];
    const stack = [n.id];
    seen.add(n.id);
    while (stack.length) {
      const id = stack.pop()!;
      group.push(id);
      for (const next of adj.get(id)!.keys()) if (!seen.has(next)) (seen.add(next), stack.push(next));
    }
    groups.push(group);
  }
  return bySize(groups);
}

/** Component number (0 = the biggest) of every node. */
export function componentOf(graph: Graph): Record<string, number> {
  const out: Record<string, number> = {};
  connectedComponents(graph).forEach((g, i) => g.forEach((id) => (out[id] = i)));
  return out;
}

/**
 * Newman's modularity Q of a division of the graph, from -0.5 to 1: how much more of the edge weight stays
 * inside the groups than chance would give. `groupOf` must name a group for every node.
 */
export function modularity(graph: Graph, groupOf: Record<string, number>): number {
  const m = graph.edges.reduce((s, e) => s + e.weight, 0);
  if (m === 0) return 0;
  const inside = new Map<number, number>();
  const total = new Map<number, number>();
  for (const e of graph.edges) {
    const a = groupOf[e.source]!;
    const b = groupOf[e.target]!;
    total.set(a, (total.get(a) ?? 0) + e.weight);
    total.set(b, (total.get(b) ?? 0) + e.weight);
    if (a === b) inside.set(a, (inside.get(a) ?? 0) + e.weight);
  }
  let q = 0;
  for (const [g, tot] of total) q += (inside.get(g) ?? 0) / m - (tot / (2 * m)) ** 2;
  return q;
}

/**
 * Clusters by greedy modularity (the first, "local moving" phase of the Louvain method): every node starts
 * alone and moves, in id order, to the neighbouring group that raises modularity most, until no move helps
 * (at most `maxSweeps` rounds, default 20). The order is fixed, so the same graph gives the same clusters.
 * Clusters are numbered from 0, biggest first. A node with no edge is a cluster of its own.
 */
export function modularityClusters(graph: Graph, maxSweeps = 20): Record<string, number> {
  const adj = adjacency(graph);
  const m2 = 2 * graph.edges.reduce((s, e) => s + e.weight, 0);
  const group = new Map<string, string>(graph.nodes.map((n) => [n.id, n.id]));
  if (m2 > 0) {
    const strength = new Map<string, number>();
    for (const [id, nb] of adj) strength.set(id, [...nb.values()].reduce((s, w) => s + w, 0));
    const tot = new Map<string, number>(graph.nodes.map((n) => [n.id, strength.get(n.id)!]));
    for (let sweep = 0; sweep < maxSweeps; sweep++) {
      let moved = false;
      for (const n of graph.nodes) {
        const k = strength.get(n.id)!;
        if (k === 0) continue;
        const own = group.get(n.id)!;
        const toGroup = new Map<string, number>();
        for (const [nb, w] of adj.get(n.id)!) toGroup.set(group.get(nb)!, (toGroup.get(group.get(nb)!) ?? 0) + w);
        tot.set(own, tot.get(own)! - k); // take the node out, then compare every place it could go
        const gain = (g: string) => (toGroup.get(g) ?? 0) - (tot.get(g)! * k) / m2;
        let best = own;
        let bestGain = gain(own);
        for (const g of [...toGroup.keys()].sort()) {
          const gg = gain(g);
          if (gg > bestGain + 1e-12) (best = g, bestGain = gg);
        }
        tot.set(best, tot.get(best)! + k);
        if (best !== own) (group.set(n.id, best), (moved = true));
      }
      if (!moved) break;
    }
  }
  const members = new Map<string, string[]>();
  for (const [id, g] of group) members.set(g, [...(members.get(g) ?? []), id]);
  const out: Record<string, number> = {};
  bySize([...members.values()]).forEach((g, i) => g.forEach((id) => (out[id] = i)));
  return out;
}
