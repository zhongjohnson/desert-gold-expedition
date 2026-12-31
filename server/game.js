'use strict';
const { WEATHER, WCODE, WDECODE, parseCustomWeather } = require('./rules');
const { getBuiltin } = require('./map');

const SUPPLY_ITEMS = ['water', 'food', 'tent', 'compass'];

const TOMB_EVENTS = [
  { id: 'relic',   w: 30 },
  { id: 'well',    w: 15 },
  { id: 'trap',    w: 20 },
  { id: 'leak',    w: 15 },
  { id: 'lost',    w: 12 },
  { id: 'compass', w: 8 },
];

function pickWeighted(list, rng, key = 'w') {
  const total = list.reduce((s, x) => s + x[key], 0);
  let r = rng() * total;
  for (const x of list) { r -= x[key]; if (r < 0) return x; }
  return list[list.length - 1];
}

class Game {
  /**
   * @param {object} rules  buildRules() 的结果
   * @param {Array<{id,name,color}>} teams
   * @param {() => number} rng
   * @param {import('./map').GameMap} map
   */
  constructor(rules, teams, rng = Math.random, map = getBuiltin()) {
    this.rules = rules;
    this.map = map;
    this.rng = rng;
    this.day = 1;
    this.phase = 'planning';      // planning | ended
    this.publicLog = [];          // { day, text, kind }
    this.lastResults = null;
    this.genWeather();
    this.teams = new Map();
    for (const t of teams) {
      this.teams.set(t.id, {
        id: t.id, name: t.name, color: t.color,
        pos: { ...this.map.base }, trail: [{ ...this.map.base }],
        money: rules.startMoney,
        inv: { water: 0, food: 0, gold: 0, relic: 0 },
        tents: [], compasses: [],
        status: 'active',           // active | finished | dead | stranded
        plan: { action: 'stay', target: null, stormPref: 'compass' },
        locked: false,
        lost: false,
        forecast: {},
        journal: [],                // 私有日志
        endDay: null, reason: null, score: null,
        stats: { goldMined: 0, spent: 0 },
      });
    }
  }

  /* ------------------------------ 天气 ------------------------------ */
  genWeather() {
    const N = this.rules.totalDays;
    const custom = parseCustomWeather(this.rules.customWeather);
    const ww = this.rules.weatherWeights;
    const options = Object.keys(ww).map(k => ({ k, w: ww[k] }));
    const calm = options.filter(o => !WEATHER[o.k].storm);
    // 按权重随机一串天气；custom 中有值的日子按剧本，第 1 天总是晴天，避免连续三天以上沙暴
    const series = () => {
      const out = [null];
      for (let d = 1; d <= N; d++) {
        let w;
        if (custom[d - 1]) w = custom[d - 1];
        else if (d === 1) w = 'sunny';
        else {
          w = pickWeighted(options, this.rng).k;
          const prev2 = out.slice(-2);
          if (WEATHER[w].storm && prev2.length === 2 && prev2.every(x => x && WEATHER[x].storm)) w = pickWeighted(calm, this.rng).k;
        }
        out.push(w);
      }
      return out;
    };
    const harsh = (w, d) => (this.rules.tombHarshEveryOtherDay && d % 2 === 0 && w === 'sunny') ? (this.rng() < 0.5 ? 'hot' : 'storm') : w;
    this.weather = series();
    // 王陵：每隔一天必然出现高温或沙尘暴
    this.tombWeather = [null];
    for (let d = 1; d <= N; d++) this.tombWeather.push(harsh(this.weather[d], d));

    // 各地天气不同（王陵、大本营规则照旧）：
    //   tile —— 每个可通行格子各自一串随机天气
    //   type —— 同一类地形共用一串随机天气（所有沙漠一样、所有村庄一样……）
    this.tileWeather = null;
    this.typeWeather = null;
    if (this.rules.regionalWeather) {
      const M = this.map, cells = Array(M.cols * M.rows).fill('.');
      const byType = this.rules.weatherMode === 'type';
      const finalize = (type, sr) => {
        const out = [null];
        for (let d = 1; d <= N; d++) out.push(type === 'base' && this.rules.baseAlwaysSunny ? 'sunny' : type === 'tomb' ? harsh(sr[d], d) : sr[d]);
        return out;
      };
      if (byType) this.typeWeather = {};
      const perTile = [];
      for (let r = 0; r < M.rows; r++) for (let c = 0; c < M.cols; c++) {
        if (!M.passable(c, r)) continue;
        const type = M.typeAt(c, r);
        let sr;
        if (byType) sr = this.typeWeather[type] = this.typeWeather[type] || finalize(type, series());
        else sr = finalize(type, series());
        perTile.push([r * M.cols + c, d => sr[d]]);
      }
      this.tileWeather = [null];
      for (let d = 1; d <= N; d++) {
        const row = cells.slice();
        for (const [i, f] of perTile) row[i] = WCODE[f(d)];
        this.tileWeather.push(row.join(''));
      }
    }
  }

  /** 同类地形模式下某天各类地形的天气 { desert: 'sunny', village: 'hot', ... } */
  _typesOn(day) {
    if (!this.typeWeather) return null;
    const o = {};
    for (const [k, sr] of Object.entries(this.typeWeather)) o[k] = sr[day];
    return o;
  }

  weatherAt(pos, day) {
    const type = this.map.typeAt(pos.c, pos.r);
    if (type === 'base' && this.rules.baseAlwaysSunny) return 'sunny';
    if (this.tileWeather) return WDECODE[this.tileWeather[day][pos.r * this.map.cols + pos.c]] || this.weather[day];
    if (type === 'tomb') return this.tombWeather[day];
    return this.weather[day];
  }

  /* ------------------------------ 工具 ------------------------------ */
  team(id) { return this.teams.get(id); }
  tileType(t) { return this.map.typeAt(t.pos.c, t.pos.r); }

  weight(t) {
    const it = this.rules.items;
    return t.inv.water * it.water.weight + t.inv.food * it.food.weight +
      t.tents.length * it.tent.weight + t.compasses.length * it.compass.weight +
      t.inv.gold * it.gold.weight + t.inv.relic * it.relic.weight;
  }
  freeCapacity(t) { return this.rules.capacity - this.weight(t); }

  count(t, item) {
    if (item === 'tent') return t.tents.length;
    if (item === 'compass') return t.compasses.length;
    return t.inv[item] || 0;
  }

  /** 当前位置的商品单价；不可购买返回 null */
  priceAt(type, item) {
    const it = this.rules.items[item];
    if (!it || it.price == null) return null;
    if (type === 'base') return it.price;
    if (type === 'village' && it.village) return Math.round(it.price * this.rules.villagePriceMultiplier);
    return null;
  }

  _editable(teamId) {
    const t = this.team(teamId);
    if (!t) return [null, '你还没有加入队伍'];
    if (this.phase !== 'planning') return [null, '游戏已结束'];
    if (t.status !== 'active') return [null, '你的队伍已结束远征'];
    if (t.locked) return [null, '今日计划已锁定，请先取消锁定'];
    return [t, null];
  }

  _add(t, item, n) {
    if (item === 'tent') for (let i = 0; i < n; i++) t.tents.push(this.rules.items.tent.uses);
    else if (item === 'compass') for (let i = 0; i < n; i++) t.compasses.push(this.rules.items.compass.uses);
    else t.inv[item] += n;
  }
  _remove(t, item, n) {
    if (item === 'tent' || item === 'compass') {
      const arr = item === 'tent' ? t.tents : t.compasses;
      arr.sort((a, b) => a - b);          // 优先丢弃剩余次数少的
      arr.splice(0, n);
    } else t.inv[item] -= n;
  }

  /* ------------------------------ 规划期操作 ------------------------------ */
  buy(teamId, item, qty) {
    const [t, err] = this._editable(teamId); if (err) return err;
    qty = Math.floor(Number(qty));
    if (!(qty > 0 && qty <= 500)) return '数量无效';
    if (!SUPPLY_ITEMS.includes(item)) return '该物品无法购买';
    const type = this.tileType(t);
    const price = this.priceAt(type, item);
    if (price == null) return type === 'village' ? '村庄只出售水和食物' : '这里没有商店';
    const cost = price * qty;
    if (cost > t.money) return `资金不足（需要 ${cost}，现有 ${t.money}）`;
    const w = this.rules.items[item].weight * qty;
    if (w > this.freeCapacity(t)) return `超出骆驼负重（还可装 ${this.freeCapacity(t)} 磅）`;
    t.money -= cost; t.stats.spent += cost;
    this._add(t, item, qty);
    return null;
  }

  sell(teamId, item, qty) {
    const [t, err] = this._editable(teamId); if (err) return err;
    if (!(this.rules.sellBackRate > 0)) return '本局规则不回收物资';
    if (this.tileType(t) !== 'base') return '只能在大本营回收物资';
    qty = Math.floor(Number(qty));
    if (!SUPPLY_ITEMS.includes(item) || !(qty > 0) || qty > this.count(t, item)) return '数量无效';
    this._remove(t, item, qty);
    t.money += Math.floor(this.rules.items[item].price * this.rules.sellBackRate * qty);
    return null;
  }

  drop(teamId, item, qty) {
    const [t, err] = this._editable(teamId); if (err) return err;
    qty = Math.floor(Number(qty));
    if (!['water', 'food', 'tent', 'compass', 'gold', 'relic'].includes(item)) return '物品无效';
    if (!(qty > 0) || qty > this.count(t, item)) return '数量无效';
    this._remove(t, item, qty);
    return null;
  }

  takeWater(teamId, qty) {
    const [t, err] = this._editable(teamId); if (err) return err;
    if (this.tileType(t) !== 'oasis') return '只有绿洲可以免费取水';
    qty = Math.floor(Number(qty));
    if (!(qty > 0)) return '数量无效';
    const max = Math.floor(this.freeCapacity(t) / this.rules.items.water.weight);
    if (qty > max) return `骆驼最多还能驮 ${max} 箱水`;
    t.inv.water += qty;
    return null;
  }

  setPlan(teamId, plan) {
    const [t, err] = this._editable(teamId); if (err) return err;
    const type = this.tileType(t);
    const action = plan.action;
    if (action === 'move') {
      const target = plan.target && { c: Math.floor(plan.target.c), r: Math.floor(plan.target.r) };
      if (!target || !this.map.isAdjacent(t.pos, target)) return '只能前往相邻的格子';
      t.plan.action = 'move'; t.plan.target = target;
    } else if (action === 'stay') { t.plan.action = 'stay'; t.plan.target = null; }
    else if (action === 'mine') {
      if (type !== 'mountain') return '只有在大山才能挖金';
      t.plan.action = 'mine'; t.plan.target = null;
    } else if (action === 'oldman') {
      if (type !== 'base') return '神秘老人住在大本营';
      t.plan.action = 'oldman'; t.plan.target = null;
    } else if (action !== undefined) return '未知行动';
    if (plan.stormPref === 'tent' || plan.stormPref === 'compass') t.plan.stormPref = plan.stormPref;
    return null;
  }

  setLocked(teamId, locked) {
    const t = this.team(teamId);
    if (!t || t.status !== 'active' || this.phase !== 'planning') return '无法操作';
    t.locked = !!locked;
    return null;
  }

  finish(teamId) {
    const [t, err] = this._editable(teamId); if (err) return err;
    if (this.tileType(t) !== 'base') return '必须回到大本营才能结束远征';
    this._settle(t, 'finished', this.day - 1, '凯旋而归');
    this.publicLog.push({ day: this.day, kind: 'finish', text: `${t.name} 宣布结束远征，返回大本营清点财富` });
    if (this.activeTeams().length === 0) this.phase = 'ended';
    return null;
  }

  _settle(t, status, day, reason) {
    t.status = status; t.endDay = day; t.reason = reason; t.locked = false;
    const it = this.rules.items;
    t.wealth = t.money + t.inv.gold * it.gold.value + t.inv.relic * it.relic.value;
    t.score = status === 'finished' ? t.wealth : 0;
  }

  activeTeams() { return [...this.teams.values()].filter(t => t.status === 'active'); }
  allLocked() { const a = this.activeTeams(); return a.length > 0 && a.every(t => t.locked); }

  /* ------------------------------ 结算一天 ------------------------------ */
  resolveDay() {
    if (this.phase !== 'planning') return null;
    const R = this.rules, day = this.day;
    const results = {};
    const dayLog = [];

    for (const t of this.activeTeams()) {
      const res = { day, from: { ...t.pos }, notes: [], used: null, gained: {}, lost: {} };
      results[t.id] = res;
      let action = t.plan.action;
      const type = this.tileType(t);
      if (t.lost) { action = 'lost'; res.notes.push('在王陵墓道中迷失方向，原地徘徊了一天'); t.lost = false; }
      if (action === 'move' && !(t.plan.target && this.map.isAdjacent(t.pos, t.plan.target))) action = 'stay';
      if (action === 'mine' && type !== 'mountain') action = 'stay';
      if (action === 'oldman' && type !== 'base') action = 'stay';
      res.planned = action;

      const w = this.weatherAt(t.pos, day);
      const W = WEATHER[w];
      res.weather = w;
      let cons;

      if (W.storm) {
        const hasTent = t.tents.length > 0, hasCompass = t.compasses.length > 0;
        let use = null;
        if (action === 'move') use = (t.plan.stormPref === 'tent' && hasTent) ? 'tent' : hasCompass ? 'compass' : hasTent ? 'tent' : null;
        else use = hasTent ? 'tent' : hasCompass ? 'compass' : null;
        if (!use) {
          this._die(t, res, day, `遭遇${W.name}，既无帐篷也无指南针，全队被黄沙掩埋`);
          dayLog.push({ day, kind: 'death', text: `${t.name} 在${W.name}中失去了联系……` });
          continue;
        }
        if (use === 'tent') {
          t.tents.sort((a, b) => a - b); t.tents[0]--;
          if (t.tents[0] <= 0) { t.tents.shift(); res.notes.push('一顶帐篷已经破损报废'); }
          cons = R.consumption[R.stormTentAs[w]];
          res.used = 'tent';
          res.notes.push(`${W.name}来袭，全队搭起帐篷原地躲避`);
          if (action === 'move' || action === 'mine') action = 'camp';
        } else {
          t.compasses.sort((a, b) => a - b); t.compasses[0]--;
          if (t.compasses[0] <= 0) { t.compasses.shift(); }
          cons = R.stormCompass[w];
          res.used = 'compass';
          res.notes.push(`${W.name}来袭，依靠指南针辨明方向${action === 'move' ? '继续前进' : '坚守原地'}`);
          if (action === 'mine') { action = 'camp'; res.notes.push('沙暴中无法挖金'); }
        }
      } else {
        cons = R.consumption[w];
      }
      cons = { water: cons.water, food: cons.food };
      if (action === 'mine' && R.miningMultiplier > 1) {
        cons.water *= R.miningMultiplier; cons.food *= R.miningMultiplier;
      }
      res.cons = cons;

      // 先消耗
      if (t.inv.water < cons.water || t.inv.food < cons.food) {
        const what = t.inv.water < cons.water && t.inv.food < cons.food ? '水和食物' : t.inv.water < cons.water ? '水' : '食物';
        if (R.dieWhenShort) {
          t.inv.water = Math.max(0, t.inv.water - cons.water);
          t.inv.food = Math.max(0, t.inv.food - cons.food);
          this._die(t, res, day, `${what}耗尽，全队倒在了茫茫沙海之中`);
          dayLog.push({ day, kind: 'death', text: `${t.name} 因${what}耗尽而葬身沙海` });
          continue;
        }
      }
      t.inv.water = Math.max(0, t.inv.water - cons.water);
      t.inv.food = Math.max(0, t.inv.food - cons.food);

      // 再行动
      if (action === 'move') {
        t.pos = { ...t.plan.target };
        t.trail.push({ ...t.pos });
        const nt = this.map.typeAt(t.pos.c, t.pos.r);
        if (nt === 'mountain' && type !== 'mountain') res.notes.push('抵达大山！今天休整，明天起可以挖金');
        if (nt === 'village' && type !== 'village') res.notes.push('抵达村庄，可以补给水和食物');
        if (nt === 'oasis' && type !== 'oasis') res.notes.push('抵达绿洲，可以免费取水');
        if (nt === 'tomb' && type !== 'tomb') res.notes.push('进入王陵，此地天气诡谲，务必小心');
        if (nt === 'base' && type !== 'base') res.notes.push('平安回到大本营');
        if (nt === type || !['mountain', 'village', 'oasis', 'tomb', 'base'].includes(nt)) res.notes.unshift(`驼队跋涉一天，进入${this.map.nameOf(nt)}`);
      } else if (action === 'mine') {
        const canCarry = Math.floor(this.freeCapacity(t) / R.items.gold.weight);
        const n = Math.min(R.goldPerDay, canCarry);
        t.inv.gold += n; t.stats.goldMined += n;
        res.gained.gold = n;
        res.notes.push(n > 0 ? `挥汗如雨，挖到 ${n} 块黄金！` : '骆驼已经满载，挖出的黄金装不下了');
      } else if (action === 'oldman') {
        const days = [];
        for (let d = day + 1; d <= Math.min(R.totalDays, day + R.oldManForecastDays); d++) {
          if (this.tileWeather) { t.forecastMap = t.forecastMap || {}; t.forecastMap[d] = this.tileWeather[d]; }
          else t.forecast[d] = this.weather[d];
          days.push(d);
        }
        res.notes.push(!days.length ? '老人笑而不语' : this.tileWeather
          ? `陪神秘老人聊了一整天，他在沙盘上画出了第 ${days[0]}–${days[days.length - 1]} 天各地的天气（点击天气条查看）`
          : `陪神秘老人聊了一整天，他透露了第 ${days[0]}–${days[days.length - 1]} 天沙漠的天气`);
        res.forecast = true;
      } else if (action === 'stay' && !res.used) res.notes.push('原地休整');

      // 王陵随机事件
      if (this.map.typeAt(t.pos.c, t.pos.r) === 'tomb' && this.rng() < R.tombEventChance) {
        res.event = this._tombEvent(t, res);
      }
      res.to = { ...t.pos };
      res.action = action;
      t.journal.push(res);
    }

    this.lastResults = { day, weather: this.weather[day], tombWeather: this.tombWeather[day], regional: !!this.tileWeather, mode: this.rules.weatherMode, types: this._typesOn(day), results };
    this.publicLog.push(...dayLog);

    // 推进日期
    for (const t of this.teams.values()) t.locked = false;
    this.day++;
    if (this.day > R.totalDays) {
      for (const t of this.activeTeams()) {
        if (this.tileType(t) === 'base') {
          this._settle(t, 'finished', R.totalDays, '在期限内返回大本营');
          this.publicLog.push({ day, kind: 'finish', text: `${t.name} 在最后期限前回到了大本营` });
        } else {
          this._settle(t, 'stranded', R.totalDays, `${R.totalDays} 天期限已到，未能返回大本营`);
          this.publicLog.push({ day, kind: 'death', text: `${t.name} 未能在期限内返回大本营` });
        }
      }
      this.phase = 'ended';
    } else if (this.activeTeams().length === 0) {
      this.phase = 'ended';
    } else {
      // 新的一天默认计划：原地停留（保留沙暴偏好）
      for (const t of this.activeTeams()) { t.plan.action = 'stay'; t.plan.target = null; }
    }
    return this.lastResults;
  }

  _die(t, res, day, reason) {
    res.dead = true; res.notes.push(reason); res.to = { ...t.pos };
    t.journal.push(res);
    this._settle(t, 'dead', day, reason);
  }

  _tombEvent(t, res) {
    const R = this.rules;
    const ev = pickWeighted(TOMB_EVENTS, this.rng);
    const free = this.freeCapacity(t);
    switch (ev.id) {
      case 'relic':
        if (free >= R.items.relic.weight) { t.inv.relic++; res.gained.relic = 1; res.notes.push(`【王陵事件】在坍塌的墓室中发现一件古玉（价值 ${R.items.relic.value}）`); }
        else res.notes.push('【王陵事件】发现一件古玉，可惜骆驼已满载，只得放弃');
        return 'relic';
      case 'well': {
        const n = Math.min(2, Math.floor(free / R.items.water.weight));
        t.inv.water += n; res.gained.water = n;
        res.notes.push(n ? `【王陵事件】找到一口古井，补充了 ${n} 箱水` : '【王陵事件】找到一口古井，但骆驼已满载');
        return 'well';
      }
      case 'trap': {
        const n = Math.min(2, t.inv.food); t.inv.food -= n; res.lost.food = n;
        res.notes.push(`【王陵事件】误触机关，落石砸毁了 ${n} 箱食物`);
        return 'trap';
      }
      case 'leak': {
        const n = Math.min(1, t.inv.water); t.inv.water -= n; res.lost.water = n;
        res.notes.push(`【王陵事件】水囊被墓道里的尖石划破，损失 ${n} 箱水`);
        return 'leak';
      }
      case 'lost':
        t.lost = true;
        res.notes.push('【王陵事件】墓道错综复杂，队伍迷失了方向——明天将无法前进');
        return 'lost';
      case 'compass':
        if (free >= R.items.compass.weight) { t.compasses.push(R.items.compass.uses); res.gained.compass = 1; res.notes.push('【王陵事件】捡到前人遗落的一个指南针'); }
        else res.notes.push('【王陵事件】看到一个遗落的指南针，可惜骆驼已满载');
        return 'compass';
    }
    return null;
  }

  /* ------------------------------ 视图 ------------------------------ */
  privateTeam(t) {
    return {
      id: t.id, name: t.name, color: t.color, pos: t.pos, trail: t.trail,
      money: t.money, inv: t.inv, tents: t.tents, compasses: t.compasses,
      weight: this.weight(t), status: t.status, plan: t.plan, locked: t.locked, lost: t.lost,
      forecast: t.forecast, forecastMap: t.forecastMap || null, journal: t.journal.slice(-40), endDay: t.endDay, reason: t.reason,
      score: t.score, wealth: t.wealth, stats: t.stats, full: true,
    };
  }
  publicTeam(t, showPos) {
    return {
      id: t.id, name: t.name, color: t.color, status: t.status, locked: t.locked,
      pos: showPos ? t.pos : null, endDay: t.endDay,
      reason: t.status === 'dead' || t.status === 'stranded' ? t.reason : null,
    };
  }

  /** @param viewerTeamId 观看者所在队伍；@param omniscient 主持人上帝视角 */
  viewFor(viewerTeamId, omniscient) {
    const ended = this.phase === 'ended';
    const teams = [...this.teams.values()].map(t =>
      (ended || omniscient || t.id === viewerTeamId) ? this.privateTeam(t) : this.publicTeam(t, this.rules.showOtherTeams));
    const past = [];
    const tw = this.tileWeather;
    for (let d = 1; d < this.day && d <= this.rules.totalDays; d++) past.push({ day: d, w: this.weather[d], tomb: this.tombWeather[d], ...(tw ? { map: tw[d] } : {}), ...(this.typeWeather ? { types: this._typesOn(d) } : {}) });
    const view = {
      day: Math.min(this.day, this.rules.totalDays), rawDay: this.day, phase: this.phase,
      regional: !!tw, weatherMode: this.rules.weatherMode, weatherHistory: past, teams, publicLog: this.publicLog.slice(-60),
    };
    if (ended || omniscient) view.fullWeather = { desert: this.weather, tomb: this.tombWeather, ...(tw ? { map: tw } : {}) };
    return view;
  }
}

module.exports = { Game, SUPPLY_ITEMS };
