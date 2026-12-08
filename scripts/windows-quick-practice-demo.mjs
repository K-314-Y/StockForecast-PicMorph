/** Windows preview fixtures and simplified synthetic predictor.
 * Not Linux Python engine parity, not a real market forecast, and no disk or network I/O.
 */
import {createHash} from 'node:crypto';

const SLOTS = ['mine', 'owl', 'turtle'];
const PLUGIN_IDS = ['trend', 'momentum', 'volatility', 'reversion'];
const INITIAL_PRICE = 109;
const DEFAULT_FUTURE = [107, 106, 104, 101, 100, 104, 108, 112, 110, 114, 113, 117];
const DEMO_SEED_PRICES = Object.freeze([
  100, 101, 100, 102, 103, 102, 104, 103,
  105, 104, 106, 105, 104, 105, 107, 106,
  108, 107, 106, 107, 108, 107, 108, INITIAL_PRICE,
]);

const DEFAULT_MODEL = Object.freeze({
  fast_window: 3,
  slow_window: 9,
  risk_fraction: 0.35,
  plugin_weights: Object.freeze({trend: 100, momentum: 0, volatility: 0, reversion: 0}),
  plugin_strengths: Object.freeze({trend: 100, momentum: 100, volatility: 100, reversion: 100}),
});

function cloneModel(model) {
  return {
    fast_window: model.fast_window,
    slow_window: model.slow_window,
    risk_fraction: model.risk_fraction,
    plugin_weights: Object.fromEntries(PLUGIN_IDS.map(key => [key, model.plugin_weights[key]])),
    plugin_strengths: Object.fromEntries(PLUGIN_IDS.map(key => [key, model.plugin_strengths[key]])),
  };
}

export async function createWindowsQuickPracticeSnapshot() {
  const revision = 2;
  return {
    state: {revision, model: cloneModel(DEFAULT_MODEL)},
    lineup: {revision: 1, slots: ['owl', 'turtle'].map(slot => ({slot, model: cloneModel(DEFAULT_MODEL)}))},
    growth: {revision: 0, slots: SLOTS.map(slot => ({slot, gear: 'none'}))},
    source_revision: revision,
    lineup_revision: 1,
    growth_revision: 0,
  };
}

export async function createWindowsAdvancedSnapshot(store) {
  const snapshot = await createWindowsQuickPracticeSnapshot();
  const growth = await store.public();
  // Match game.py PRESETS and engine.py EYES, without consulting saved lineups.
  snapshot.lineup.slots = [
    {slot: 'owl', model: {...cloneModel(DEFAULT_MODEL), fast_window: 5, slow_window: 12, risk_fraction: 0.5}},
    {slot: 'turtle', model: {...cloneModel(DEFAULT_MODEL), fast_window: 8, slow_window: 20, risk_fraction: 0.25}},
  ];
  return {...snapshot, growth, growth_revision: growth.revision};
}

function validateModel(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('invalid_model_structure');
  }
  const keys = Object.keys(data);
  if (keys.length !== 5 || !['fast_window', 'slow_window', 'risk_fraction', 'plugin_weights', 'plugin_strengths'].every(k => Object.hasOwn(data, k))) {
    throw new Error('invalid_model_structure');
  }
  if (!Number.isSafeInteger(data.fast_window) || data.fast_window < 1 ||
      !Number.isSafeInteger(data.slow_window) || data.slow_window <= data.fast_window ||
      typeof data.risk_fraction !== 'number' || !Number.isFinite(data.risk_fraction) ||
      data.risk_fraction <= 0 || data.risk_fraction > 1) {
    throw new Error('invalid_model_values');
  }
  const {plugin_weights: weights, plugin_strengths: strengths} = data;
  if (!weights || typeof weights !== 'object' || Array.isArray(weights) ||
      !strengths || typeof strengths !== 'object' || Array.isArray(strengths) ||
      Object.keys(weights).length !== PLUGIN_IDS.length ||
      Object.keys(strengths).length !== PLUGIN_IDS.length) {
    throw new Error('invalid_model_plugins');
  }
  for (const key of PLUGIN_IDS) {
    if (!Object.hasOwn(weights, key) || !Object.hasOwn(strengths, key) ||
        typeof weights[key] !== 'number' || !Number.isFinite(weights[key]) || weights[key] < 0 ||
        typeof strengths[key] !== 'number' || !Number.isFinite(strengths[key]) || strengths[key] < 0) {
      throw new Error('invalid_model_plugins');
    }
  }
  return cloneModel(data);
}

export function scenarioPrices(token) {
  if (typeof token !== 'string' || !/^v1_[0-9a-f]{16}$/.test(token)) {
    throw new Error('invalid_scenario_token');
  }
  let cents = 10900;
  const prices = [];
  for (let index = 0; index < 12; index++) {
    const hex = createHash('sha256').update(`${token}:${index}`, 'ascii').digest('hex');
    const bps = Number(BigInt('0x' + hex) % 701n) - 350;
    cents = Math.floor((cents * (10000 + bps) + 5000) / 10000);
    prices.push(cents / 100);
  }
  return prices;
}

function average(values) {
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

function demoDecision(model, priorPrices) {
  const n = priorPrices.length;
  const last = priorPrices[n - 1];
  const fast = Math.max(1, Math.min(model.fast_window, n));
  const slow = Math.max(fast, Math.min(model.slow_window, n));
  const fastAvg = average(priorPrices.slice(-fast));
  const slowAvg = average(priorPrices.slice(-slow));
  const anchor = priorPrices[Math.max(0, n - 1 - fast)];

  const trend = Math.tanh(((fastAvg - slowAvg) / slowAvg) * 40);
  const momentum = Math.tanh(((last - anchor) / anchor) * 30);
  const reversion = Math.tanh(((slowAvg - last) / slowAvg) * 35);

  const windowPrices = priorPrices.slice(-slow);
  let absReturnSum = 0;
  let returnCount = 0;
  for (let i = 1; i < windowPrices.length; i++) {
    absReturnSum += Math.abs(windowPrices[i] - windowPrices[i - 1]) / windowPrices[i - 1];
    returnCount++;
  }
  const avgAbsReturn = returnCount > 0 ? absReturnSum / returnCount : 0;
  const volatility = Math.tanh((0.015 - avgAbsReturn) * 80);

  const scores = {trend, momentum, volatility, reversion};
  let weightedSum = 0;
  let weightTotal = 0;
  for (const key of PLUGIN_IDS) {
    const weight = model.plugin_weights[key];
    const strength = model.plugin_strengths[key] / 100;
    weightedSum += weight * strength * scores[key];
    weightTotal += weight;
  }
  const score = weightTotal > 0 ? weightedSum / weightTotal : 0;
  return score > 0.05 ? 'LONG' : 'CASH';
}

function modelSha256(model) {
  const canonical = JSON.stringify({
    demo_engine: 'windows_quick_practice_demo_v1',
    fast_window: model.fast_window,
    slow_window: model.slow_window,
    risk_fraction: model.risk_fraction,
    plugin_weights: Object.fromEntries(PLUGIN_IDS.map(key => [key, model.plugin_weights[key]])),
    plugin_strengths: Object.fromEntries(PLUGIN_IDS.map(key => [key, model.plugin_strengths[key]])),
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export async function createWindowsQuickPracticePlan(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('invalid_prediction_request');
  }
  const keys = Object.keys(data).sort().join('|');
  if (keys !== 'base_model|models' && keys !== 'base_model|models|scenario_token') {
    throw new Error('invalid_prediction_request');
  }
  if (!data.models || typeof data.models !== 'object' || Array.isArray(data.models) ||
      Object.keys(data.models).length !== SLOTS.length ||
      !SLOTS.every(slot => Object.hasOwn(data.models, slot))) {
    throw new Error('invalid_prediction_request');
  }
  const baseModel = validateModel(data.base_model);
  const models = Object.fromEntries(SLOTS.map(slot => [slot, validateModel(data.models[slot])]));
  const futurePrices = Object.hasOwn(data, 'scenario_token') ?
    scenarioPrices(data.scenario_token) : [...DEFAULT_FUTURE];

  const history = [...DEMO_SEED_PRICES];
  const signals = [];
  for (const nextPrice of futurePrices) {
    const step = {};
    for (const slot of SLOTS) {
      step[slot] = demoDecision(models[slot], history);
    }
    signals.push(step);
    history.push(nextPrice);
  }

  return {
    mode: 'PRACTICE_SYNTHETIC_ONLY',
    initial_coins: 10000,
    fee_rate: 0.001,
    initial_price: INITIAL_PRICE,
    future_prices: futurePrices,
    signals,
    models: Object.fromEntries(SLOTS.map(slot => [slot, {
      risk_fraction: models[slot].risk_fraction,
      plugin_weights: Object.fromEntries(PLUGIN_IDS.map(key => [key, models[slot].plugin_weights[key]])),
      plugin_strengths: Object.fromEntries(PLUGIN_IDS.map(key => [key, models[slot].plugin_strengths[key]])),
      effective_sha256: modelSha256(models[slot]),
    }])),
    model_sha256: modelSha256(baseModel),
  };
}
