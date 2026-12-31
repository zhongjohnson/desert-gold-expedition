'use strict';
/** 版本信息：版本号取自 package.json，提交号取自部署平台环境变量或本地 git */
const { execSync } = require('child_process');
const pkg = require('../package.json');

const CHANGELOG = [
  { version: '1.3.2', date: '2026-12-31', items: [
    '电脑端购买、取水数量框改为明显的输入框样式，可直接点击输入数量，回车确认',
  ] },
  { version: '1.3.1', date: '2026-12-31', items: [
    '购买、取水数量可以直接输入，回车即可购买',
    '修复手机上点击按钮后页面自动滚回顶部的问题；他人操作刷新界面时不再打断输入',
  ] },
  { version: '1.3.0', date: '2026-12-31', items: [
    '统计数据可保存到 Postgres 数据库（设置 DATABASE_URL，推荐 Neon 免费版），服务器重启不再丢失',
    '数据库不可用、被清空或表被删除时游戏照常进行，统计先存在内存中，恢复后自动合并写回',
    '管理后台新增存储状态、统计备份下载与导入',
  ] },
  { version: '1.2.1', date: '2026-12-31', items: ['首页底部新增访问计数（累计访问次数与访客数）'] },
  { version: '1.2.0', date: '2026-12-31', items: [
    '天气分布改为三选一：全图统一 / 同类地形天气相同 / 每个位置各不相同',
    '新增「同类地形天气相同」：同一天所有沙漠一样、所有村庄一样……不同地形各自随机，每日结算会列出各类地形的天气',
  ] },
  { version: '1.1.0', date: '2026-12-31', items: [
    '新增「各地天气不同」选项：同一天不同位置的天气各自随机，老人会透露各地天气，可在地图上逐日查看',
    '新增管理后台：管理员可查看在线玩家、房间、所有用户与对局记录',
    '新增版本信息与更新日志',
  ] },
  { version: '1.0.2', date: '2026-12-30', items: ['支持部署到 Render 等公网平台，新增健康检查接口'] },
  { version: '1.0.1', date: '2026-12-30', items: ['新增地图编辑器与 6 张内置地图，默认地图「驼铃古道」'] },
  { version: '1.0.0', date: '2026-12-30', items: ['首个版本：多人在线沙漠掘金沙盘，程序生成美术与音效'] },
];

function gitCommit() {
  const env = process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || process.env.SOURCE_COMMIT;
  if (env) return env.slice(0, 7);
  try { return execSync('git rev-parse --short HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).toString().trim(); } catch { return ''; }
}

const VERSION = {
  name: '沙海金途',
  version: pkg.version,
  commit: gitCommit(),
  startedAt: Date.now(),
  node: process.version,
  changelog: CHANGELOG,
};

module.exports = { VERSION };
