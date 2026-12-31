'use strict';
/**
 * 沙海金途 —— 规则配置
 * 数值依据培训界通行的「沙漠掘金」沙盘规则整理。各培训机构版本略有出入，
 * 主持人可在房间设置中覆盖其中的大部分数值（见 SETTING_FIELDS）。
 */

const WEATHER = {
  sunny:    { name: '晴天',     storm: false, hot: false },
  hot:      { name: '高温',     storm: false, hot: true  },
  storm:    { name: '沙尘暴',   storm: true,  hot: false },
  hotstorm: { name: '高温沙暴', storm: true,  hot: true  },
};

const DEFAULT_RULES = {
  totalDays: 25,            // 远征总天数（含往返与挖金）
  startMoney: 1000,         // 初始资金（金币）
  capacity: 1000,           // 骆驼负重上限（磅）

  items: {
    water:   { name: '水',     unit: '箱', weight: 50, price: 25,  village: true  },
    food:    { name: '食物',   unit: '箱', weight: 10, price: 10,  village: true  },
    tent:    { name: '帐篷',   unit: '顶', weight: 60, price: 400, village: false, uses: 3 },
    compass: { name: '指南针', unit: '个', weight: 10, price: 100, village: false, uses: 1 },
    gold:    { name: '黄金',   unit: '块', weight: 50, value: 1000 },
    relic:   { name: '王陵古玉', unit: '件', weight: 10, value: 300 },
  },
  villagePriceMultiplier: 2, // 村庄价格为大本营的倍数（只卖水和食物）

  // 每日消耗（每队）
  consumption: {
    sunny: { water: 1, food: 1 },
    hot:   { water: 3, food: 1 },
  },
  // 沙尘暴：使用指南针可继续按计划行动（消耗加大）；使用帐篷则原地扎营（消耗按晴天/高温计）
  stormCompass: {
    storm:    { water: 2, food: 5 },
    hotstorm: { water: 4, food: 5 },
  },
  stormTentAs: { storm: 'sunny', hotstorm: 'hot' },

  goldPerDay: 1,            // 大山每天可挖黄金块数（到达当天休息，次日起可挖）
  miningMultiplier: 1,      // 挖金当天的消耗倍数
  oldManForecastDays: 10,   // 神秘老人透露未来几天的天气（需在大本营陪他聊一天）
  baseAlwaysSunny: true,    // 大本营风和日丽
  tombHarshEveryOtherDay: true, // 王陵天气多变：每隔一天必有高温或沙尘暴
  tombEventChance: 0.5,     // 在王陵过夜时触发随机事件的概率
  dieWhenShort: true,       // 当天水或食物不足以支付消耗 → 全队葬身沙海
  sellBackRate: 0,          // 回到大本营后剩余物资的回收比例（0 = 不回收，不计入成绩）

  weatherWeights: { sunny: 46, hot: 26, storm: 16, hotstorm: 12 },
  customWeather: '',        // 主持人自定义天气序列，如「晴晴热暴晴…」，留空随机（设置后全图天气统一按剧本）
  // 天气分布：global 全图统一 | type 同类地形相同（所有沙漠一样、所有村庄一样…）| tile 每个位置各不相同
  weatherMode: 'global',
  regionalWeather: false,   // 由 weatherMode 推导：非 global 时为 true（各地天气不同）

  dayTimer: 120,            // 每天决策时限（秒，0 = 不限时，等待全部队伍确认）
  showOtherTeams: true,     // 地图上显示其他队伍的位置
};

// 主持人可调整的字段：[path, label, min, max, step]
const SETTING_FIELDS = [
  ['totalDays', '远征天数', 10, 40, 1],
  ['startMoney', '初始资金', 200, 10000, 50],
  ['capacity', '骆驼负重(磅)', 300, 3000, 50],
  ['dayTimer', '每日决策时限(秒,0不限)', 0, 900, 5],
  ['villagePriceMultiplier', '村庄价格倍数', 1, 5, 0.5],
  ['items.water.price', '水 单价', 1, 500, 1],
  ['items.food.price', '食物 单价', 1, 500, 1],
  ['items.tent.price', '帐篷 单价', 0, 5000, 10],
  ['items.tent.uses', '帐篷可用次数', 1, 10, 1],
  ['items.compass.price', '指南针 单价', 0, 5000, 10],
  ['items.compass.uses', '指南针可用次数', 1, 10, 1],
  ['items.gold.value', '每块黄金价值', 100, 10000, 50],
  ['goldPerDay', '每天挖金块数', 1, 5, 1],
  ['miningMultiplier', '挖金消耗倍数', 1, 4, 1],
  ['oldManForecastDays', '老人预报天数', 0, 40, 1],
  ['tombEventChance', '王陵事件概率(0-1)', 0, 1, 0.05],
];
const BOOL_FIELDS = [
  ['showOtherTeams', '显示其他队伍位置'],
  ['dieWhenShort', '物资不足即失败'],
  ['tombHarshEveryOtherDay', '王陵隔天恶劣天气'],
];
// 下拉选项：[path, label, [[value, text], ...]]
const SELECT_FIELDS = [
  ['weatherMode', '天气分布', [['global', '全图统一（经典）'], ['type', '同类地形天气相同'], ['tile', '每个位置各不相同']]],
];
const WEATHER_MODES = SELECT_FIELDS[0][2].map(o => o[0]);

function clone(o) { return JSON.parse(JSON.stringify(o)); }
function getPath(o, p) { return p.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
function setPath(o, p, v) {
  const ks = p.split('.'); let cur = o;
  for (let i = 0; i < ks.length - 1; i++) cur = cur[ks[i]];
  cur[ks[ks.length - 1]] = v;
}

/** 由主持人提交的设置生成一份完整规则（越界值会被裁剪） */
function buildRules(overrides = {}) {
  const r = clone(DEFAULT_RULES);
  for (const [p, , min, max, step] of SETTING_FIELDS) {
    const v = Number(overrides[p]);
    if (overrides[p] === undefined || overrides[p] === '' || !Number.isFinite(v)) continue;
    let x = Math.min(max, Math.max(min, v));
    if (step >= 1) x = Math.round(x);
    setPath(r, p, x);
  }
  for (const [p] of BOOL_FIELDS) if (typeof overrides[p] === 'boolean') setPath(r, p, overrides[p]);
  for (const [p, , opts] of SELECT_FIELDS) if (opts.some(o => o[0] === overrides[p])) setPath(r, p, overrides[p]);
  // 兼容旧设置：regionalWeather: true 视为「每个位置各不相同」
  if (overrides.weatherMode === undefined && overrides.regionalWeather === true) r.weatherMode = 'tile';
  r.regionalWeather = r.weatherMode !== 'global';
  if (typeof overrides.customWeather === 'string') r.customWeather = overrides.customWeather.slice(0, 200);
  return r;
}

/** 把当前规则展开成设置表单可读的扁平键值 */
function flattenSettings(rules) {
  const o = {};
  for (const [p] of SETTING_FIELDS) o[p] = getPath(rules, p);
  for (const [p] of BOOL_FIELDS) o[p] = getPath(rules, p);
  for (const [p] of SELECT_FIELDS) o[p] = getPath(rules, p);
  o.customWeather = rules.customWeather;
  return o;
}

/** 解析自定义天气：晴/热(高温)/暴(沙暴)/高温沙暴记为「炎」或「热暴」 */
function parseCustomWeather(str) {
  const out = [];
  const s = String(str || '').replace(/\s|,|，|、/g, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '热' && s[i + 1] === '暴') { out.push('hotstorm'); i++; continue; }
    if (ch === '晴' || ch === 'S' || ch === 's') out.push('sunny');
    else if (ch === '热' || ch === 'H' || ch === 'h') out.push('hot');
    else if (ch === '暴' || ch === 'T' || ch === 't') out.push('storm');
    else if (ch === '炎' || ch === 'X' || ch === 'x') out.push('hotstorm');
  }
  return out;
}

// 逐格天气编码：每天一串字符，第 r*cols+c 个字符是该格天气，'.' 表示不可通行
const WCODE = { sunny: 'S', hot: 'H', storm: 'T', hotstorm: 'X' };
const WDECODE = { S: 'sunny', H: 'hot', T: 'storm', X: 'hotstorm' };

module.exports = { WCODE, WDECODE, WEATHER, WEATHER_MODES, DEFAULT_RULES, SETTING_FIELDS, BOOL_FIELDS, SELECT_FIELDS, buildRules, flattenSettings, parseCustomWeather };
