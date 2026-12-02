const fs = require("fs");
const path = require("path");
const { OPEN_CHAPTERS } = require("../access-config.js");

function render(openChapters, template) {
  const seen = new Set();
  for (const id of openChapters) {
    if (typeof id !== "string" || !id.trim()) throw new Error("Empty/invalid chapter id in OPEN_CHAPTERS");
    if (id.includes("/")) throw new Error(`"/" is not allowed in a Firestore doc id: ${id}`);
    if (seen.has(id)) throw new Error(`Duplicate open chapter: ${id}`);
    seen.add(id);
  }
  const list = openChapters.map((id) => JSON.stringify(id)).join(", ");
  return template.replace("/*__OPEN_CHAPTERS__*/", list);
}

const template = fs.readFileSync(path.join(__dirname, "..", "firestore.rules.template"), "utf8");
if (require.main === module) {
  fs.writeFileSync(path.join(__dirname, "..", "firestore.rules"), render(OPEN_CHAPTERS, template));
  console.log(`firestore.rules written (${OPEN_CHAPTERS.length} open chapters)`);
}
module.exports = { render, template };
