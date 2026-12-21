// Draws the word counts printed by the Rust program as a text bar chart.
export function barChart(lines) {
  return lines
    .map((line) => line.trim().split(/\s+/))
    .map(([n, word]) => `${word.padEnd(12)} ${"#".repeat(Number(n))}`)
    .join("\n");
}
