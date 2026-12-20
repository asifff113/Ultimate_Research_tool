// Published numeric data used as reference examples. The counts and summary statistics are those printed in the
// documentation of the R package metadat (dat.bcg and dat.normand1999), https://wviechtb.github.io/metadat/ .

/** dat.bcg: trial, tpos, tneg, cpos, cneg (vaccinated cases and non-cases, control cases and non-cases). */
export const BCG: { trial: string; a: number; b: number; c: number; d: number; alloc: string }[] = [
  ["Aronson 1948", 4, 119, 11, 128, "random"],
  ["Ferguson & Simes 1949", 6, 300, 29, 274, "random"],
  ["Rosenthal et al 1960", 3, 228, 11, 209, "random"],
  ["Hart & Sutherland 1977", 62, 13536, 248, 12619, "random"],
  ["Frimodt-Moller et al 1973", 33, 5036, 47, 5761, "alternate"],
  ["Stein & Aronson 1953", 180, 1361, 372, 1079, "alternate"],
  ["Vandiviere et al 1973", 8, 2537, 10, 619, "random"],
  ["TPT Madras 1980", 505, 87886, 499, 87892, "random"],
  ["Coetzee & Berjak 1968", 29, 7470, 45, 7232, "random"],
  ["Rosenthal et al 1961", 17, 1699, 65, 1600, "systematic"],
  ["Comstock et al 1974", 186, 50448, 141, 27197, "systematic"],
  ["Comstock & Webster 1969", 5, 2493, 3, 2338, "systematic"],
  ["Comstock et al 1976", 27, 16886, 29, 17825, "systematic"],
].map(([trial, a, b, c, d, alloc]) => ({ trial: trial as string, a: a as number, b: b as number, c: c as number, d: d as number, alloc: alloc as string }));

/** dat.normand1999: length of hospital stay (days) under specialised stroke-unit care (1) and routine care (2). */
export const NORMAND: { source: string; n1: number; m1: number; sd1: number; n2: number; m2: number; sd2: number }[] = [
  ["Edinburgh", 155, 55, 47, 156, 75, 64],
  ["Orpington-Mild", 31, 27, 7, 32, 29, 4],
  ["Orpington-Moderate", 75, 64, 17, 71, 119, 29],
  ["Orpington-Severe", 18, 66, 20, 18, 137, 48],
  ["Montreal-Home", 8, 14, 8, 13, 18, 11],
  ["Montreal-Transfer", 57, 19, 7, 52, 18, 4],
  ["Newcastle", 34, 52, 45, 33, 41, 34],
  ["Umea", 110, 21, 16, 183, 31, 27],
  ["Uppsala", 60, 30, 27, 52, 23, 20],
].map(([source, n1, m1, sd1, n2, m2, sd2]) => ({ source: source as string, n1: n1 as number, m1: m1 as number, sd1: sd1 as number, n2: n2 as number, m2: m2 as number, sd2: sd2 as number }));

export const BCG_CSV = ["trial,tpos,tneg,cpos,cneg,alloc", ...BCG.map((r) => `"${r.trial}",${r.a},${r.b},${r.c},${r.d},${r.alloc}`)].join("\n");
export const NORMAND_CSV = ["source,n1i,m1i,sd1i,n2i,m2i,sd2i", ...NORMAND.map((r) => `${r.source},${r.n1},${r.m1},${r.sd1},${r.n2},${r.m2},${r.sd2}`)].join("\n");
