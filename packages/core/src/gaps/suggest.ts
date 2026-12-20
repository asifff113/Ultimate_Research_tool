// A model may suggest groupings, never decide them: it proposes which values belong together, and every group
// comes back with the items it holds so a person can see them. Ids the model invents are dropped; an item
// is in at most one group. Nothing here is a finding.

import { z } from "zod";
import type { ChatModel } from "../llm.ts";
import { structured } from "../llm.ts";
import type { SynonymGroup } from "./normalise.ts";

export interface Suggestable {
  id: number;
  text: string;
}

export interface SuggestedGroup {
  label: string;
  ids: number[];
}

const Reply = z.object({ groups: z.array(z.object({ label: z.string(), ids: z.array(z.number()) })) });

/** Asks for groups of items that say the same thing. The reply is checked: unknown ids and repeats are removed, one-item groups are kept out. */
export async function suggestGroups(model: ChatModel, items: Suggestable[], what: string): Promise<SuggestedGroup[]> {
  if (items.length < 2) return [];
  const reply = await structured(model, Reply, {
    system: "You group short texts that say the same thing. You only group; you add and judge nothing. You use only the numbers given.",
    user: `These are ${what}, each with a number:\n${items.map((i) => `${i.id}. ${i.text}`).join("\n")}\n\nGroup the ones that say the same thing. Give each group a short label in plain words and the numbers it holds. Leave out any text that fits no group.`,
  });
  const valid = new Set(items.map((i) => i.id));
  const used = new Set<number>();
  const out: SuggestedGroup[] = [];
  for (const g of reply.groups) {
    const ids = [...new Set(g.ids)].filter((id) => valid.has(id) && !used.has(id));
    if (ids.length < 2 || !g.label.trim()) continue;
    ids.forEach((id) => used.add(id));
    out.push({ label: g.label.trim(), ids });
  }
  return out;
}

/** Suggested synonym groups for the distinct values of a column. They take effect only when you accept them. */
export async function suggestSynonyms(model: ChatModel, values: string[]): Promise<SynonymGroup[]> {
  const distinct = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
  const groups = await suggestGroups(model, distinct.map((text, id) => ({ id, text })), "values of one column of a table");
  return groups.map((g) => ({ canonical: g.label, aliases: g.ids.map((id) => distinct[id]!) }));
}
