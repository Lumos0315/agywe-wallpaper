/**
 * Inject zh-extra.json translations (and a greeting regex fallback) into a
 * downloaded plugin payload before install. This keeps local translations
 * alive after the user's GitHub repo updates the plugin.
 *
 * usage: Antigravity.exe apply-zh-extra.cjs <payloadDir> <zh-extra.json>
 */
const fs = require("fs");
const path = require("path");

const payloadDir = process.argv[2];
const extraFile = process.argv[3] || path.join(__dirname, "zh-extra.json");
if (!payloadDir) {
  console.error("missing payloadDir");
  process.exit(2);
}
const preloadPath = path.join(payloadDir, "preload-inject.js");
if (!fs.existsSync(preloadPath)) {
  console.error("preload-inject.js not found in " + payloadDir);
  process.exit(2);
}
let src = fs.readFileSync(preloadPath, "utf8");
let entries = {};
try {
  const parsed = JSON.parse(fs.readFileSync(extraFile, "utf8"));
  entries = parsed && typeof parsed.entries === "object" ? parsed.entries : {};
} catch (e) {
  console.error("cannot read zh-extra.json: " + e.message);
  process.exit(2);
}

let added = 0;
const anchor = "const ZH = {";
if (src.includes(anchor)) {
  let inject = "\n      // v0.13.2 auto-i18n overlay (survives GitHub updates)\n";
  for (const [key, value] of Object.entries(entries)) {
    if (typeof key !== "string" || typeof value !== "string" || !key || !value) continue;
    const lit = JSON.stringify(key);
    if (src.includes(lit + ":") || src.includes(lit + " :")) continue;
    inject += "      " + lit + ": " + JSON.stringify(value) + ",\n";
    added++;
  }
  if (added) src = src.replace(anchor, anchor + inject);
}

let regexAdded = false;
const reAnchor = "const ZH_RE = [";
const reNeedle = "Good to see you|Hey there";
if (src.includes(reAnchor) && !src.includes(reNeedle)) {
  const rule =
    "      [/^(?:Good to see you|Hey there|Welcome back|Ready when you are|How can I help|What should we build|What are we working on|What would you like to|Let's get started|What's next)\\b.*$/i, () => \"很高兴见到你，今天想做什么？\"],\n";
  src = src.replace(reAnchor, reAnchor + "\n" + rule);
  regexAdded = true;
}

// Keep the runtime miss reporter after GitHub updates.
let reportAdded = false;
if (!src.includes("agywe:zh-report")) {
  const marker = "function zhReport() {";
  const idx = src.indexOf(marker);
  if (idx >= 0) {
    const nl = src.indexOf("\n", idx);
    const block = '\n    try { const zhSend = () => { try { ipcRenderer.send("agywe:zh-report", zhReport()); } catch { } }; setTimeout(zhSend, 8000); setInterval(zhSend, 30000); } catch { }';
    src = src.slice(0, nl + 1) + block + src.slice(nl + 1);
    reportAdded = true;
  }
}
fs.writeFileSync(preloadPath, src, "utf8");

let hookAdded = false;
const hookPath = path.join(payloadDir, "hook.js");
if (fs.existsSync(hookPath)) {
  let hook = fs.readFileSync(hookPath, "utf8");
  if (!hook.includes("agywe:zh-report")) {
    const anchor = 'ipcMain.on("agywe:boot-ok",';
    if (hook.includes(anchor)) {
      const block =
        'ipcMain.on("agywe:zh-report", (_e, r) => { try { const p = path.join(cfgDir(), "zh-missing.json"); fs.writeFileSync(p, JSON.stringify({ at: new Date().toISOString(), ...(r || {}) }, null, 2), "utf8"); } catch { } });\n  ';
      hook = hook.replace(anchor, block + anchor);
      fs.writeFileSync(hookPath, hook, "utf8");
      hookAdded = true;
    }
  }
}
console.log("i18n overlay applied: " + added + " entries, greeting regex=" + regexAdded + ", miss reporter=" + reportAdded + ", hook reporter=" + hookAdded);
