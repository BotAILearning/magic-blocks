const fs = require("node:fs");
const path = require("node:path");

const types = {
  "index.html": "text/html; charset=utf-8", "game.css": "text/css; charset=utf-8",
  "engine.js": "text/javascript; charset=utf-8", "ui.js": "text/javascript; charset=utf-8"
};
const lines = [], entries = [];
for (const [name, mime] of Object.entries(types)) {
  const bytes = fs.readFileSync(path.join(__dirname, "../../web", name));
  const symbol = "asset_" + entries.length;
  lines.push("static const unsigned char " + symbol + "[] = {");
  for (let start = 0; start < bytes.length; start += 24) {
    lines.push(bytes.subarray(start, start + 24).join(",") + ",");
  }
  lines.push("};");
  entries.push('  {"/' + name + '", "' + mime + '", ' + symbol + ', sizeof(' + symbol + ')}');
}
fs.writeFileSync(process.argv[2], lines.concat("static const struct asset assets[] = {",
  entries.join(",\n"), "};", "").join("\n"));
