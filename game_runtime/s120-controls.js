const modelEditor = element('model-editor');
const strategyAnchor = document.querySelector('p#strategy-availability, p#ai-settings');
const strategySlot = element('strategy-slot');
const strategyNav = document.querySelector('nav[aria-label="V7 プレイテスト"]');
const compactStrategy = Boolean(strategyNav && strategyAnchor);
let parameterPage = 0;
if (strategyAnchor) {
  strategyAnchor.removeAttribute('id');
  if (!compactStrategy) strategySlot.id = 'ai-settings';
  strategySlot.append(strategyAnchor);
  strategyAnchor.textContent = 'キャラを登録・切替すると、作戦を変更できます。';
  document.querySelector('.hero h1').textContent = '作戦';
  const practiceTitle = element('practice-title');
  practiceTitle.textContent = '翌朝の売買練習 · 12日間';
  const practiceIntro = document.querySelectorAll('.hero p');
  practiceTitle.parentElement.after(...practiceIntro);
}
strategySlot.append(modelEditor);
const journeyGuide = element('journey-guide');
if (journeyGuide) journeyGuide.before(strategySlot);

function renderStrategyArt(id) {
  const portrait = element('strategy-art');
  if (portrait.dataset.character === id) return;
  portrait.dataset.character = id;
  portrait.hidden = true;
  element('strategy-art-status').hidden = true;
  function layer(part) {
    const image = new Image();
    image.src = '/api/character-demos/' + encodeURIComponent(id) + '/' + part + '.png';
    return image.decode().then(() => image);
  }
  void Promise.all([layer('body'), layer('ready')]).then(images => {
    if (portrait.dataset.character !== id) return;
    const ctx = portrait.getContext('2d');
    ctx.clearRect(0, 0, portrait.width, portrait.height);
    for (const image of images) {
      ctx.drawImage(image, 0, 0, portrait.width, portrait.height, 0, 0, portrait.width, portrait.height);
    }
    portrait.hidden = false;
  }).catch(() => {
    if (portrait.dataset.character === id) element('strategy-art-status').hidden = false;
  });
}

function renderStrategyDraft() {
  const baseline = selection.baseline;
  const changes = [];
  const fields = [...element('parameters').querySelectorAll('input')];
  const selectedField = fields[parameterPage];
  for (const field of fields) {
    const [key, indicator] = field.name.split('.');
    const saved = indicator ? baseline[key][indicator] : baseline[key];
    if (compactStrategy && field === selectedField) {
      setText('strategy-saved', key === 'fast_window' || key === 'slow_window'
        ? '移動平均 ' + baseline.fast_window + '日 / ' + baseline.slow_window + '日'
        : field.dataset.label + ' ' + saved);
    }
    if (field.valueAsNumber === saved) continue;
    const label = field.dataset.label;
    const title = indicator ? (key === 'plugin_weights' ? '重み ' : '感度 ') + label : label;
    const value = field.value === '' ? '未入力' : field.value;
    changes.push(title + ' ' + saved + ' → ' + value);
  }
  const summary = changes.length ? '未保存 · ' + changes.join(' ／ ') : '変更なし';
  if (compactStrategy) {
    const [key, indicator] = selectedField.name.split('.');
    const current = indicator ? baseline[key][indicator] : baseline[key];
    const suffix = key.endsWith('_window') ? '日' : '';
    setText('strategy-draft', selectedField.valueAsNumber === current ? '変更なし' :
      current + suffix + ' → ' + (selectedField.value ? selectedField.value + suffix : '未入力'));
    setText('strategy-draft-label', changes.length ? '変更案 · 未保存 ' + changes.length + '件' : '変更案');
    setText('strategyFullDraft', summary);
    const weights = fields.filter(field => field.name.startsWith('plugin_weights.'));
    const sum = weights.reduce((total, field) => total + field.valueAsNumber, 0);
    setText('strategyWeightTotal', '変更案の重み合計 ' + (Number.isFinite(sum) ? sum : '—'));
  } else setText('strategy-draft', summary);
}

function renderCharacterModel(selection) {
  const record = selection?.character_model;
  modelEditor.hidden = !record;
  if (strategyAnchor) strategyAnchor.hidden = Boolean(record);
  if (!record) return;
  setText('strategy-name', selection.character.name);
  setText('strategy-id', record.character_id);
  renderStrategyArt(record.character_id);
  setText('strategy-saved-label', record.revision ? '適用中 · 保存済み' : '適用中 · 基本設定');
  const model = selection.baseline;
  const strengths = Object.entries(indicators)
    .filter(([key]) => model.plugin_strengths[key] !== 100)
    .map(([key, label]) => label + ' ' + model.plugin_strengths[key]);
  const summary = modelSummary(model) + ' · 感度 ' + (strengths.join(' / ') || '100');
  if (compactStrategy) {
    setText('strategyFullSaved', summary);
    setText('strategyFullSavedLabel', element('strategy-saved-label').textContent);
  } else setText('strategy-saved', summary);
  setText('strategy-draft', '変更なし');
  setText('strategy-feedback', '');
  setText('strategy-error', '');
  const area = element('parameters');
  area.replaceChildren();
  function input(parent, key, title, value, min, max, step) {
    const label = document.createElement('label');
    const field = document.createElement('input');
    field.type = 'number';
    Object.assign(field, {name:key, value, min, max, step, required:true});
    field.dataset.label = title;
    if (compactStrategy) field.setAttribute('aria-label', key.includes('.') ?
      (key.startsWith('plugin_weights.') ? '重み ' : '感度 ') + title : title);
    if (compactStrategy) {
      const caption = document.createElement('span');
      caption.className = 'parameter-label';
      caption.textContent = title;
      label.append(caption, field);
    } else label.append(title, field);
    parent.append(label);
  }
  input(area, 'fast_window', '短期（日）', model.fast_window, 2, 19, 1);
  input(area, 'slow_window', '長期（日）', model.slow_window, 3, 20, 1);
  input(area, 'risk_fraction', '目標保有比率（0.05〜1）', model.risk_fraction, 0.05, 1, 'any');
  for (const [group, title, min, max] of [
    ['plugin_weights', '分析の重み（合計100）', 0, 100],
    ['plugin_strengths', '分析の感度（50〜150）', 50, 150],
  ]) {
    const fields = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = title;
    fields.append(legend);
    for (const [key, name] of Object.entries(indicators)) {
      input(fields, group + '.' + key, name, model[group][key], min, max, 1);
    }
    area.append(fields);
  }
  if (compactStrategy) showParameterPage(parameterPage);
}

element('parameters').addEventListener('input', () => {
  setText('strategy-feedback', '');
  renderStrategyDraft();
});
element('reload-model').addEventListener('click', () => perform(async () => {
  await loadSelection();
  setText('strategy-feedback', '最新の設定を読み込みました。');
}));
element('save-model').addEventListener('click', async () => {
  if (busy || !selection?.character_model) return;
  const {character_id, active_revision, revision} = selection.character_model;
  const parameters = structuredClone(selection.baseline);
  for (const field of element('parameters').querySelectorAll('input')) {
    if (!field.validity.valid) {
      if (compactStrategy) showParameterPage([...element('parameters').querySelectorAll('input')].indexOf(field));
      else element('strategy-parameters').open = true;
      field.reportValidity();
      return;
    }
    const [key, indicator] = field.name.split('.');
    if (indicator) parameters[key][indicator] = field.valueAsNumber;
    else parameters[key] = field.valueAsNumber;
  }
  setText('strategy-feedback', '保存しています…');
  setText('strategy-error', '');
  await perform(async () => {
    try {
      await post(API + '/character-model', {character_id, active_revision,
        expected_revision:revision, parameters});
    } catch (error) {
      setText('strategy-feedback', '');
      setText('strategy-error', '保存できませんでした。' + error.message);
      return;
    }
    await loadSelection();
    setText('strategy-feedback', '作戦を保存して適用しました。');
  });
  if (document.activeElement === document.body && !modelEditor.hidden) element('save-model').focus({preventScroll:true});
});

element('compare-runs').addEventListener('click', () => perform(async () => {
  const response = await fetch(API + '/comparison');
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  const area = element('comparison');
  area.replaceChildren();
  for (const group of result.groups.filter(group => group.scenario === element('scenario').value)) {
    const title = document.createElement('p');
    title.textContent = group.scenario + ' · 相場 ' + group.market_id + ' · 初期資産 ' +
      asCoins(group.initial_cash) + ' · 初期保有 0';
    const table = document.createElement('table');
    table.setAttribute('aria-label', title.textContent);
    const head = table.createTHead().insertRow();
    for (const label of ['キャラ', 'AI情報', 'シナリオ', '最終資産', '損益', '最大ドローダウン']) {
      const cell = document.createElement('th');
      cell.textContent = label;
      head.append(cell);
    }
    const body = table.createTBody();
    for (const run of group.runs) {
      const row = body.insertRow();
      row.insertCell().textContent = run.character.name;
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '詳細';
      const ids = document.createElement('p');
      ids.textContent = [run.character.id, 'SHA-256 ' + run.model_id].filter(Boolean).join(' ／ ');
      details.append(summary, ids);
      row.insertCell().append(details);
      for (const value of [group.scenario, asCoins(run.equity), asCoins(run.profit), asPercent(run.drawdown)]) {
        row.insertCell().textContent = value;
      }
    }
    area.append(title, table);
  }
  if (!area.childElementCount) area.textContent = 'このシナリオの完走記録はありません。';
}));

element('scenario').addEventListener('change', () => element('comparison').replaceChildren());

function showParameterPage(index) {
  const area = element('parameters');
  const fields = [...area.querySelectorAll('input')];
  parameterPage = (index + fields.length) % fields.length;
  const field = fields[parameterPage];
  for (const item of fields) item.parentElement.hidden = item !== field;
  for (const group of area.querySelectorAll('fieldset')) group.hidden = !group.contains(field);
  const group = field.closest('fieldset:not(#model-editor)');
  const title = (group ? (field.name.startsWith('plugin_weights.') ? '重み · ' : '感度 · ') : '') + field.dataset.label;
  setText('parameterPage', title + '　' + (parameterPage + 1) + ' / ' + fields.length);
  renderStrategyDraft();
}

function mountStrategyScreen() {
  const main = strategySlot.closest('main');
  main.classList.add('strategy-screen');
  const brand = document.querySelector('.hero .brand');
  const wordmark = document.createElement('p');
  wordmark.className = 'strategy-brand';
  wordmark.textContent = 'Creature Lab';
  brand.hidden = true;
  strategyNav.querySelector('[aria-current=page]').textContent = '作戦';
  main.prepend(wordmark, strategyNav);
  const practicePanel = element('practice-title').closest('.panel');
  const resultPanel = element('result-title').closest('.panel');
  const parameters = element('parameters');
  const template = element('strategyScreenTemplate');
  strategySlot.after(template.content.cloneNode(true));
  element('strategy-draft').previousElementSibling.id = 'strategy-draft-label';
  element('strategy-parameters').hidden = true;
  const stepper = element('strategyStepper');
  const versions = modelEditor.querySelector('.strategy-versions');
  stepper.insertBefore(parameters, element('parameterIncrease'));
  const details = element('strategyDetails');
  const practice = element('strategyPractice');
  details.append(element('character-setting'), element('reload-model'));
  practice.append(practicePanel, resultPanel, element('history'), journeyGuide);
  const actions = modelEditor.querySelector('.strategy-actions');
  actions.append(element('openStrategyDetails'));
  const tools = document.createElement('div');
  tools.className = 'strategy-tools';
  versions.before(tools);
  const feedback = document.createElement('div');
  feedback.className = 'strategy-messages';
  feedback.append(element('strategy-feedback'), element('strategy-error'));
  tools.append(versions, element('strategyPager'), stepper, actions, feedback);

  for (const [dialog, open, close] of [
    [details, 'openStrategyDetails', 'closeStrategyDetails'],
    [practice, 'openStrategyPractice', 'closeStrategyPractice'],
  ]) {
    element(open).addEventListener('click', () => dialog.showModal());
    element(close).addEventListener('click', () => dialog.close());
  }
  for (const [id, direction] of [['parameterPrev', -1], ['parameterNext', 1]]) {
    element(id).addEventListener('click', () => showParameterPage(parameterPage + direction));
  }
  for (const [id, direction] of [['parameterDecrease', -1], ['parameterIncrease', 1]]) {
    element(id).addEventListener('click', () => {
      const field = parameters.querySelector('label:not([hidden]) input');
      const step = field.step === 'any' ? 0.05 : Number(field.step);
      const current = Number.isFinite(field.valueAsNumber) ? field.valueAsNumber : Number(field.min);
      field.valueAsNumber = Math.min(Number(field.max), Math.max(Number(field.min), Number((current + step * direction).toFixed(10))));
      field.dispatchEvent(new Event('input', {bubbles:true}));
    });
  }

  // Deep links still open the related practice or guide content.
  function revealPracticeLink() {
    const target = document.getElementById(location.hash.slice(1));
    if (target && practice.contains(target)) {
      if (!practice.open) practice.showModal();
      target.scrollIntoView({block:'nearest'});
    }
    if (location.hash === '#ai-settings' && practice.open) practice.close();
  }
  window.addEventListener('hashchange', revealPracticeLink);
  revealPracticeLink();
}

if (compactStrategy) mountStrategyScreen();
