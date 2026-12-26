// Part 6: checks README.md is ready for someone who has never seen the
// project: every section is there and no TODO is left.
// usage: node scripts/readme-check.mjs
import { readFile } from "node:fs/promises";
const text = await readFile("README.md", "utf8");
const sections = ["What it does", "Architecture", "How to run", "Decisions", "Next steps"];
const problems = [];
for (const name of sections) {
  const at = text.indexOf(`\n## ${name}\n`);
  if (at === -1) {
    problems.push(`there is no "## ${name}" section`);
    continue;
  }
  const rest = text.slice(at + name.length + 5);
  const body = rest.slice(0, rest.search(/\n## |$/)).trim();
  if (body.split(/\s+/).length < 15) problems.push(`"## ${name}" has fewer than 15 words`);
}
const todos = text.split("\n").filter((line) => line.includes("TODO"));
for (const line of todos) problems.push(`a TODO is left: ${line.trim()}`);
if (problems.length > 0) {
  for (const p of problems) console.log(p);
  process.exit(1);
}
console.log(`README.md has all ${sections.length} sections and no TODO.`);
