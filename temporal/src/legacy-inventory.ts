import { legacyInventory } from "./legacy-state.js";

const [database, ...extra] = process.argv.slice(2);
if (!database || extra.length) {
  console.error("Usage: node dist/legacy-inventory.js <legacy workflow.sqlite>");
  process.exit(2);
}

console.log(JSON.stringify({ issues: legacyInventory(database) }, null, 2));
