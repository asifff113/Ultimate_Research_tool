// The tool definitions that ship in packages/core/skills/risk-of-bias/, checked when they are loaded.

import rob2 from "../../skills/risk-of-bias/rob2.json" with { type: "json" };
import robinsI from "../../skills/risk-of-bias/robins-i.json" with { type: "json" };
import { ToolDef, type Part, type Variant } from "./model.ts";

/** The definitions in packages/core/skills/risk-of-bias/, imported (not read at run time) so the packaged app holds them too. */
const SHIPPED: Record<string, unknown> = { rob2, "robins-i": robinsI };

const cache = new Map<string, ToolDef>();

/** Checks that every reference of a definition leads somewhere. Throws a plain message naming the place. */
export function checkTool(t: ToolDef): ToolDef {
  const levels = new Set(t.levels.map((l) => l.id));
  const level = (id: string, where: string) => {
    if (!levels.has(id)) throw new Error(`${t.id}: ${where} names the level "${id}", which the tool does not have.`);
  };
  for (const h of t.overall.hints) level(h.level, "an overall hint");
  for (const d of t.domains) {
    for (const v of d.variants) {
      const where = `${d.id}/${v.id}`;
      const ids = new Set(v.questions.map((q) => q.id));
      if (ids.size !== v.questions.length) throw new Error(`${t.id}: ${where} has a question id twice.`);
      if (!v.manual && !v.parts.length) throw new Error(`${t.id}: ${where} has no algorithm and is not marked manual.`);
      const partIds = new Set(v.parts.map((p) => p.id));
      for (const p of v.parts) {
        if (!p.nodes[p.start]) throw new Error(`${t.id}: ${where}/${p.id} starts at a node that does not exist.`);
        for (const [nid, node] of Object.entries(p.nodes)) {
          for (const q of asked(node.ask)) if (!ids.has(q)) throw new Error(`${t.id}: ${where}/${p.id}/${nid} asks question ${q}, which the variant does not have.`);
          for (const b of node.branches) {
            if (b.to.startsWith("=")) level(b.to.slice(1), `${where}/${p.id}/${nid}`);
            else if (!p.nodes[b.to]) throw new Error(`${t.id}: ${where}/${p.id}/${nid} leads to the node "${b.to}", which does not exist.`);
          }
        }
      }
      for (const s of v.combine.stages ?? []) if (!partIds.has(s)) throw new Error(`${t.id}: ${where} combines the part "${s}", which does not exist.`);
      if (v.combine.then && !partIds.has(v.combine.then.part)) throw new Error(`${t.id}: ${where} continues with the part "${v.combine.then.part}", which does not exist.`);
      for (const e of v.combine.escalate ?? []) {
        level(e.level, where);
        level(e.to, where);
      }
    }
  }
  return t;
}

export const asked = (ask: string | string[]): string[] => (Array.isArray(ask) ? ask : [ask]);

/** The tool with this id ("rob2", "robins-i"), from the shipped definitions. */
export function loadTool(id: string): ToolDef {
  const hit = cache.get(id);
  if (hit) return hit;
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`"${id}" is not a risk-of-bias tool.`);
  const raw = SHIPPED[id];
  if (!raw) throw new Error(`There is no risk-of-bias tool "${id}". Tools: ${Object.keys(SHIPPED).join(", ")}.`);
  const tool = checkTool(ToolDef.parse(raw));
  cache.set(id, tool);
  return tool;
}

export function listTools(): ToolDef[] {
  return Object.keys(SHIPPED).map((id) => loadTool(id));
}

export const domainOf = (t: ToolDef, id: string) => {
  const d = t.domains.find((x) => x.id === id);
  if (!d) throw new Error(`The tool ${t.name} has no domain "${id}".`);
  return d;
};

/** The variant of a domain that an assessment uses: the one it chose, else the first. */
export const variantOf = (t: ToolDef, domainId: string, chosen: Record<string, string>): Variant => {
  const d = domainOf(t, domainId);
  const id = chosen[domainId];
  const v = d.variants.find((x) => x.id === id);
  if (id && !v) throw new Error(`The domain "${d.name}" has no variant "${id}".`);
  return v ?? d.variants[0]!;
};

export const partOf = (v: Variant, id: string): Part => v.parts.find((p) => p.id === id)!;
export const levelRank = (t: ToolDef, id: string) => t.levels.findIndex((l) => l.id === id);
