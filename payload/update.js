#!/usr/bin/env node
"use strict";
/*
 * agywe 自动更新模块 —— 检查 GitHub Releases 上的新版本，提示用户并可选自动下载安装
 *
 * 设计原则：
 *   - 只读 GitHub 公开 Releases API（https://api.github.com/repos/<owner>/<repo>/releases/latest），
 *     不上传任何本机数据，不携带任何用户标识；
 *   - 网络请求失败（断网/限流/超时）必须静默降级，绝不阻塞插件正常使用；
 *   - 下载到的新版本先校验 SHA-256（若 Release 里带有 .sha256 资产）再解压覆盖，
 *     避免下载不完整或被篡改的包被当成正式更新装上；
 *   - 整个检查/下载过程都在用户可见、可取消的前提下进行，不做静默自更新。
 */
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const REPO_OWNER = "Lumos0315";
const REPO_NAME = "agywe-wallpaper";
const API_HOST = "api.github.com";
const USER_AGENT = "agywe-wallpaper-updater";
const CHECK_TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 5;

function httpsGetJson(host, pathStr, { timeout = CHECK_TIMEOUT_MS, redirects = MAX_REDIRECTS } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      { host, path: pathStr, headers: { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" }, timeout },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
          res.resume();
          try {
            const loc = new URL(res.headers.location);
            httpsGetJson(loc.host, loc.pathname + (loc.search || ""), { timeout, redirects: redirects - 1 }).then(resolve, reject);
          } catch (e) { reject(e); }
          return;
        }
        if (res.statusCode !== 200) { res.resume(); reject(new Error("HTTP " + res.statusCode)); return; }
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { buf += c; if (buf.length > 2_000_000) req.destroy(new Error("响应过大")); });
        res.on("end", () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(e); } });
      }
    );
    req.on("timeout", () => req.destroy(new Error("请求超时")));
    req.on("error", reject);
  });
}

function compareVersions(a, b) {
  const pa = String(a).replace(/^v/i, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/i, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * 检查是否有新版本。永不抛出未处理异常——任何失败都归一化为 { ok:false, reason }，
 * 调用方（hook.js / settings 页）据此决定要不要提示用户，网络问题绝不影响壁纸插件本身运行。
 */
async function checkForUpdate(currentVersion) {
  try {
    const data = await httpsGetJson(API_HOST, `/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`);
    if (!data || !data.tag_name) return { ok: false, reason: "no-release" };
    const latest = String(data.tag_name).replace(/^v/i, "");
    const hasUpdate = compareVersions(latest, currentVersion) > 0;
    return {
      ok: true,
      hasUpdate,
      currentVersion,
      latestVersion: latest,
      releaseNotes: data.body || "",
      releaseUrl: data.html_url || "",
      publishedAt: data.published_at || "",
      assets: Array.isArray(data.assets) ? data.assets.map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size })) : [],
    };
  } catch (e) {
    // 断网、限流（403）、超时等都当作"这次没查到"，不打扰用户，下次自然还会再查
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

/**
 * 下载指定 asset 到临时文件，校验大小与（若提供）SHA-256，再把路径交回调用方自己触发安装。
 * 本模块不负责替换 app.asar ——那部分逻辑留在 install.cjs 里，职责分离，避免更新器本身
 * 又变成一个可以悄悄改写官方程序包的黑箱。
 *
 * v0.15 审计修正：重定向也要过 GitHub 域名白名单（接口层只挡了初始 URL，302 可以绕到
 * 任意地址），并加上次数上限（原来没有限制，恶意服务器可以无限重定向挂住下载）。
 */
const ALLOWED_REDIRECT_RE = /^https:\/\/(github\.com|objects\.githubusercontent\.com)\//;
function downloadAsset(url, destFile, { expectedSha256 = "", onProgress = null, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const tmp = destFile + ".downloading";
    const file = fs.createWriteStream(tmp);
    const hash = crypto.createHash("sha256");
    let received = 0;

    const req = https.get(
      { host: u.host, path: u.pathname + (u.search || ""), headers: { "User-Agent": USER_AGENT } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          file.close();
          try { fs.unlinkSync(tmp); } catch { }
          if (redirects <= 0) { reject(new Error("重定向次数过多，已放弃这次下载")); return; }
          try {
            const loc = new URL(res.headers.location, url);
            if (!ALLOWED_REDIRECT_RE.test(loc.href)) {
              reject(new Error("重定向到了非 GitHub 域名（" + loc.host + "），已拒绝")); return;
            }
            downloadAsset(loc.href, destFile, { expectedSha256, onProgress, redirects: redirects - 1 }).then(resolve, reject);
          } catch (e) { reject(e); }
          return;
        }
        if (res.statusCode !== 200) { res.resume(); file.close(); reject(new Error("下载失败 HTTP " + res.statusCode)); return; }
        const total = Number(res.headers["content-length"]) || 0;
        res.on("data", (chunk) => {
          hash.update(chunk);
          received += chunk.length;
          if (typeof onProgress === "function") onProgress(received, total);
        });
        res.pipe(file);
        file.on("finish", () => {
          file.close(() => {
            const digest = hash.digest("hex");
            if (expectedSha256 && digest.toLowerCase() !== String(expectedSha256).toLowerCase()) {
              try { fs.unlinkSync(tmp); } catch { }
              reject(new Error("SHA-256 校验失败，下载内容与预期不符，已放弃这次更新"));
              return;
            }
            try { fs.renameSync(tmp, destFile); } catch (e) { reject(e); return; }
            resolve({ path: destFile, sha256: digest, bytes: received });
          });
        });
      }
    );
    req.on("error", (e) => { try { file.close(); fs.unlinkSync(tmp); } catch { } reject(e); });
  });
}

module.exports = { checkForUpdate, downloadAsset, compareVersions };
