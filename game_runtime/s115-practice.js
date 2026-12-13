"use strict";

const element = (id) => document.getElementById(id);
const setText = (id, text) => { element(id).textContent = text; };
const coins = new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const units = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 4 });
const asCoins = (value) => value === null ? "未確定" : coins.format(value) + " コイン";
const asPercent = (value) => value === null ? "未確定" : value.toFixed(2) + "%";
let run = null;
let completed = 0;
let total = 12;
let busy = false;
let scenario = "";
let selection = null;
let selectionRefreshQueued = false;
let initialCash = 0;
let modelId = null;
const API = "/api/next-open-practice";
const indicators = { trend: "トレンド", momentum: "モメンタム", volatility: "変動性", reversion: "平均回帰" };

function modelSummary(model) {
  const weights = Object.entries(indicators).map(([key, label]) => label + " " + model.plugin_weights[key] + "%");
  return [
    "移動平均 " + model.fast_window + "日 / " + model.slow_window + "日",
    "目標保有比率 " + units.format(model.risk_fraction * 100) + "%",
    weights.join(" / "),
  ].join(" · ");
}

function showSelection() {
  if (!selection) return;
  const accessory = element("accessory").checked ? selection.accessory : null;
  setText("selection", "表示キャラ " + selection.character.name + " · " +
    modelSummary(accessory?.model ?? selection.baseline));
  setText("accessory-note", selection.accessory_error ?? "");
  element("accessory-note").hidden = !selection.accessory_error;
}

async function loadSelection(keepDraft = false) {
  try {
    const response = await fetch(API + "/setup", {cache: "no-store"});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    if (keepDraft && selection?.setup_id === result.setup_id) return;
    selection = result;
    element("accessory").checked = false;
    if (element("model-editor")) renderCharacterModel(result);
    showSelection();
  } catch (error) {
    selection = null;
    if (element("model-editor")) renderCharacterModel(null);
    element("accessory").checked = false;
    element("accessory-note").hidden = true;
    setText("selection", "表示キャラとモデルを確認できません。");
    throw error;
  }
}

function refreshSelection() {
  return perform(loadSelection);
}

function refreshOnReturn() {
  if (busy) {
    selectionRefreshQueued = true;
    return;
  }
  return perform(() => loadSelection(true));
}

async function post(path, payload) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function progress() {
  element("progress").max = total;
  element("progress").value = completed;
  setText("progress-label", completed + " / " + total + " 日");
}

function drawdown(result) {
  setText("drawdown", asPercent(result.max_drawdown_pct));
  setText("reference", asPercent(result.known_only_reference_pct));
}

function setDate(value) {
  const time = element("current-date");
  time.dateTime = value;
  time.textContent = value || "—";
}

async function perform(operation) {
  if (busy) return;
  busy = true;
  const compareRuns = element("compare-runs");
  const reloadModel = element("reload-model");
  element("next").disabled = true;
  element("start").disabled = true;
  element("scenario").disabled = true;
  element("accessory").disabled = true;
  element("refresh").disabled = true;
  if (compareRuns) compareRuns.disabled = true;
  if (reloadModel) reloadModel.disabled = true;
  if (element("model-editor")) element("model-editor").disabled = true;
  element("error").hidden = true;
  try {
    await operation();
  } catch (error) {
    setText("error", "操作を完了できませんでした。もう一度お試しください。 " + error.message);
    element("error").hidden = false;
  } finally {
    busy = false;
    element("start").disabled = !selection;
    element("accessory").disabled = !selection?.accessory;
    element("refresh").disabled = false;
    if (compareRuns) compareRuns.disabled = false;
    if (reloadModel) reloadModel.disabled = false;
    if (element("model-editor")) element("model-editor").disabled = false;
    element("scenario").disabled = false;
    element("next").disabled = !run || completed >= total;
    if (element("journey-state")) showJourneyAction();
    if (selectionRefreshQueued) {
      selectionRefreshQueued = false;
      await refreshOnReturn();
    }
  }
}

function displayRun(data) {
  run = data.run;
  if (element("journey-state")) {
    pinnedCharacter = data.character;
    restoredRun = false;
  }
  initialCash = data.initial_cash ?? data.cash;
  modelId = data.model_id;
  setText("pinned-model", data.character.name + " · " +
    (data.applied.length ? "装備分析あり" : "自分のAI") + " · " + modelSummary(data.model));
  setText("model-id", modelId);
  element("model-pin").hidden = false;
  element("accessory").checked = false;
  showSelection();
  const choice = element("scenario");
  choice.value = data.scenario;
  scenario = choice.selectedOptions[0].textContent;
  completed = 0;
  total = data.total;
  progress();
  setText("status", "実行中のシナリオ：" + scenario);
  setText("start", "新しい練習を開始");
  setDate("");
  setText("prediction", "—");
  setText("action", "—");
  setText("cash", asCoins(initialCash));
  setText("shares", "0");
  setText("equity", asCoins(initialCash));
  setText("profit", asCoins(0));
  drawdown(data.drawdown);
  element("mark-note").hidden = true;
  element("days").replaceChildren();
  element("history").hidden = true;
}

function displayDay(step, receipt, mark, risk) {
  if (receipt.model_id !== modelId) throw new Error("練習開始時のモデルと一致しません。");
  const probabilities = receipt.probabilities;
  const prediction = probabilities
    ? ["UP", "FLAT", "DOWN"].map((direction) =>
        direction + " " + (probabilities[direction] * 100).toFixed(1) + "%").join(" / ")
    : "未確定";
  const action = { BUY: "買い", SELL: "売り", NONE: "見送り（保有維持）" }[receipt.side];
  const cash = asCoins(mark.cash);
  const shares = units.format(mark.shares);
  const equity = asCoins(mark.equity);
  const notes = [];
  if (mark.reason === "missing_close") {
    notes.push("保有中に終値が欠けたため、この日の資産は未確定です。");
  }
  if (receipt.hold_reasons.includes("missing_history")) {
    notes.push("予測に必要な過去の終値がそろわず、保有数量を維持しました。");
  }
  if (risk.reasons.length && mark.reason !== "missing_close") {
    const dates = risk.reasons.flatMap((reason) => reason.dates).join("、");
    notes.push(dates + " の終値時点の資産が欠けているため、最大ドローダウンは未確定です。");
  }

  setDate(mark.date);
  setText("prediction", prediction);
  setText("action", action);
  setText("cash", cash);
  setText("shares", shares);
  setText("equity", equity);
  setText("profit", asCoins(mark.equity === null ? null : mark.equity - initialCash));
  setText("mark-note", notes.join(" "));
  element("mark-note").hidden = notes.length === 0;
  drawdown(risk);

  const row = element("days").insertRow();
  const date = document.createElement("th");
  date.scope = "row";
  date.textContent = mark.date;
  row.append(date);
  for (const value of [prediction, action, asCoins(receipt.opening_price),
    asCoins(mark.closing_price), cash, shares, equity]) {
    row.insertCell().textContent = value;
  }
  element("history").hidden = false;
  completed = step;
  progress();
  setText("status", completed === total ? scenario + "の練習が完了しました。"
    : scenario + " · " + completed + "日目まで公開しました。");
}

element("setup").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!selection) return;
  perform(async () => {
    const choice = element("scenario");
    const useAccessory = element("accessory").checked;
    const data = await post(API + "/start", {
      scenario: choice.value, setup_id: selection.setup_id, accessory: useAccessory,
    });
    displayRun({...data, scenario: choice.value});
  });
});

element("next").addEventListener("click", () => {
  perform(async () => {
    const { step, receipt, mark, drawdown: risk } = await post(API + "/step", {
      run,
      step: completed + 1,
    });
    displayDay(step, receipt, mark, risk);
    if (element("journey-state")) restoredRun = false;
  });
});

element("refresh").addEventListener("click", refreshSelection);
element("accessory").addEventListener("change", showSelection);
async function initialize() {
  await perform(async () => {
    const response = await fetch(API + "/status");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (data.run) {
      displayRun(data);
      if (element("journey-state")) restoredRun = true;
      for (const [index, row] of data.rows.entries()) {
        displayDay(index + 1, row.receipt, row.mark, data.drawdown);
      }
    }
  });
  if (element("error").hidden) await refreshSelection();
}
initialize().then(() => {
  window.addEventListener("focus", refreshOnReturn);
  window.addEventListener("pageshow", event => { if (event.persisted) refreshOnReturn(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshOnReturn();
  });
});
