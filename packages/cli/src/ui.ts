// Colours for the terminal; plain text when the output is not a terminal.

const tty = process.stdout.isTTY;
const c = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
export const bold = c("1"), dim = c("2"), red = c("31"), yellow = c("33"), green = c("32"), cyan = c("36");
