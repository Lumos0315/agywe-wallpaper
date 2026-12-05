"use strict";
/*
 * agywe 界面文字集中管理（非官方增强，v0.15 起）
 *
 * 范围说明（如实告知，不夸大）：本文件目前集中了本次改动新增/涉及的提示文字
 * （版本漂移通知、自动更新相关提示、安装器关键报错）。原项目里 settings.js /
 * wall.js 等文件里原有的大量界面文案（壁纸库、设置面板的标签等）体量很大、
 * 散落在交互逻辑内部，这次没有做全量搬迁——贸然用脚本批量抽取容易在模板字符串、
 * 动态拼接的地方出错，反而降低稳定性。如果以后要做全量文字集中管理，建议按
 * 模块（壁纸库/设置面板/桌宠）分批人工核对着抽，而不是一次性正则替换。
 */
const TEXTS = {
  update: {
    checking: "正在查询 GitHub 上的最新版本…",
    upToDate: (v) => `已经是最新版本 v${v}。`,
    queryFailed: (v, reason) => `查询失败（${reason}），本机仍是 v${v}，不影响正常使用。`,
    found: (latest, current, url) => `发现新版本 v${latest}（当前 v${current}）。详情：${url || "(无链接)"}`,
    rejectedUrl: "不是来自 GitHub 的合法下载地址，已拒绝",
    updaterUnavailable: "更新模块暂不可用",
  },
  versionDrift: {
    title: "agywe 壁纸插件",
    body: (installedFor, running) =>
      `检测到 Antigravity 已更新到 ${running}（装插件时是 ${installedFor}）。如果壁纸/桌宠外观有异常，重新运行一次 install.cmd 即可恢复。`,
  },
  install: {
    needExe: (asar) => "找不到 " + asar + "，请用 --exe 或 --dir 指定 Antigravity 的位置",
    fuseBlocked:
      "这个版本的 Antigravity 打开了「程序包完整性校验」（Electron 的 EnableEmbeddedAsarIntegrityValidation）。\n" +
      "  改动 app.asar 后它会直接启动失败，所以这次没有修改任何文件，Antigravity 照常能用。\n" +
      "  插件暂时没法装在这个版本上，等插件更新吧。",
    stillRunning: (pids) =>
      "Antigravity 还在运行（进程 " + pids.join(", ") + "）。请先完全退出它（包括右下角托盘图标 → 退出），再重新运行。\n  也可以加 --force 让安装器自动结束它（未保存的内容会丢失）。",
  },
};

module.exports = TEXTS;
