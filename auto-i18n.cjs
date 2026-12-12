/**
 * Auto-i18n: read %APPDATA%\Antigravity\agywe\zh-missing.json (written by the
 * plugin's runtime scanner), translate new fixed UI strings, persist them to
 * zh-extra.json and config.json zhExtra. Runs after plugin updates / at logon.
 *
 * usage: Antigravity.exe auto-i18n.cjs [--no-online]
 */
const fs = require("fs");
const path = require("path");
const https = require("https");

const args = process.argv.slice(2);
const allowOnline = !args.includes("--no-online");
const appData = process.env.APPDATA || "";
const agyweDir = path.join(appData, "Antigravity", "agywe");
const pluginDir = __dirname;
const missingPath = path.join(agyweDir, "zh-missing.json");
const extraPath = path.join(pluginDir, "zh-extra.json");
const cfgPath = path.join(agyweDir, "config.json");
const reportPath = path.join(agyweDir, "i18n-report.json");

function log(msg) {
  try { console.log(new Date().toISOString() + " " + msg); } catch { }
}
function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
}
function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), "utf8");
}
function translatable(s) {
  if (typeof s !== "string") return false;
  const t = s.trim();
  if (t.length < 3 || t.length > 60) return false;
  if (!/[A-Za-z]/.test(t)) return false;
  if (/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(t)) return false;
  if (/^(?:https?:\/\/|[A-Za-z]:\\|\/|[.\w-]+\.[a-z]{2,6}$)/i.test(t)) return false;
  if (/^[\w./\\:@#-]+$/.test(t)) return false;
  if (/^(?:Gemini|Claude|GPT|Qwen|Llama|DeepSeek)\b/i.test(t)) return false;
  if (/\b(?:PASSED|FAILED)\b/.test(t)) return false;
  if (/\*\*|[\[\]|`\\]|\.com\s+for\b|:\d{2,5}\b|\s[\/\\]\s/.test(t)) return false;
  return true;
}
function googleTranslate(text) {
  return new Promise((resolve) => {
    const q = encodeURIComponent(text);
    const url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=" + q;
    const req = https.get(url, { headers: { "User-Agent": "Mozilla/5.0" }, timeout: 12000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d) => { body += d; });
      res.on("end", () => {
        try {
          const arr = JSON.parse(body);
          const out = (arr && arr[0] ? arr[0] : []).map((x) => x && x[0] ? x[0] : "").join("").trim();
          resolve(out && /[\u4e00-\u9fff]/.test(out) ? out : "");
        } catch { resolve(""); }
      });
    });
    req.on("timeout", () => { req.destroy(); resolve(""); });
    req.on("error", () => resolve(""));
  });
}

(async () => {
  const missing = readJson(missingPath, null);
  if (!missing || !Array.isArray(missing.miss)) { log("no zh-missing.json, skip"); return; }
  const extra = readJson(extraPath, { version: 1, entries: {} });
  if (!extra.entries || typeof extra.entries !== "object") extra.entries = {};
  const existing = readJson(cfgPath, null);
  const cfgExtra = existing && typeof existing.zhExtra === "string" ? existing.zhExtra : "";
  const known = new Set(Object.keys(extra.entries).map((s) => s.trim()));
  for (const line of cfgExtra.split(/\r?\n/)) {
    const i = line.indexOf(" = ");
    if (i > 0) known.add(line.slice(0, i).trim());
  }

  const todo = [...new Set(missing.miss.map((s) => String(s).trim()))]
    .filter((s) => translatable(s) && !known.has(s))
    .slice(0, 40);

  let added = 0, failed = 0;
  for (const text of todo) {
    let zh = "";
    if (extra.entries[text]) zh = extra.entries[text];
    else if (allowOnline) zh = await googleTranslate(text);
    if (zh) {
      extra.entries[text] = zh;
      known.add(text);
      added++;
      log("translated: " + text + " => " + zh);
    } else {
      failed++;
      log("untranslated: " + text);
    }
  }
  extra.updatedAt = new Date().toISOString();
  writeJson(extraPath, extra);

  if (existing) {
    const lines = Object.entries(extra.entries).map(([k, v]) => k + " = " + v);
    const merged = [...new Set([...cfgExtra.split(/\r?\n/).map((s) => s.trim()).filter(Boolean), ...lines])];
    existing.zhExtra = merged.join("\n");
    writeJson(cfgPath, existing);
  }

  const report = {
    at: new Date().toISOString(),
    missCount: missing.miss.length,
    added,
    failed,
    remaining: [...new Set(missing.miss.map((s) => String(s).trim()))].filter((s) => translatable(s) && !known.has(s)),
  };
  writeJson(reportPath, report);
  log("done: added=" + added + " failed=" + failed + " remaining=" + report.remaining.length);
})().catch((e) => { log("fatal: " + (e && e.stack || e)); process.exit(1); });
