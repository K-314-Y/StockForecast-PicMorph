import {spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const NEXT_OPEN_PAGE = '/next-open-practice';
const BRIDGE = fileURLToPath(new URL('../s115_practice.py', import.meta.url));
const ASSETS = new Map([
  [NEXT_OPEN_PAGE, ['s115-practice.html', 'text/html']],
  [NEXT_OPEN_PAGE + '/style.css', ['s115-practice.css', 'text/css']],
  [NEXT_OPEN_PAGE + '/game.js', ['s115-practice.js', 'text/javascript']],
]);
const SCENARIOS = ['normal', 'missing-close'];
const HEX = /^[a-f0-9]+$/;
const validHex = (value, length) => typeof value === 'string' && value.length === length && HEX.test(value);
const fail = (status, message) => Object.assign(new Error(message), {status});

export async function serveNextOpenAsset(res, path, characterModels = false, journeyGuide = false, navigation = '', settingsOnly = false) {
  const asset = ASSETS.get(path);
  if (!asset) return false;
  const [file, type] = asset;
  let body = await readFile(new URL(file, import.meta.url));
  if (characterModels && path === NEXT_OPEN_PAGE) {
    const controls = await readFile(new URL('s120-controls.html', import.meta.url), 'utf8');
    body = Buffer.from(body.toString().replace('<form id="setup">', controls + '<form id="setup">'));
  }
  if (characterModels && path === NEXT_OPEN_PAGE + '/game.js') {
    body = Buffer.concat([body, await readFile(new URL('s120-controls.js', import.meta.url))]);
  }
  if (journeyGuide && path === NEXT_OPEN_PAGE) {
    const {journeyNav} = await import('./s121-guide.mjs');
    const availabilityId = navigation ? 'strategy-availability' : 'ai-settings';
    let html = body.toString().replace('</header>', '</header>' + navigation + journeyNav(true))
      .replace('<fieldset id="model-editor"', `<p id="${availabilityId}">キャラ専用AIは登録・切替後に編集できます。</p><fieldset id="model-editor"`)
      .replace('寄付の売買', '寄り付きの売買');
    // The V7 fragment targets the top before the editor script or network loads.
    if (navigation) html = html.replace('<body>', '<body id="ai-settings">');
    body = Buffer.from(html);
  }
  if (journeyGuide && path.endsWith('/game.js')) {
    body = Buffer.concat([body, await readFile(new URL('s121-practice.js', import.meta.url))]);
  }
  if (journeyGuide && path.endsWith('/style.css')) {
    const {journeyStyle} = await import('./s121-guide.mjs');
    body = Buffer.concat([body, Buffer.from(journeyStyle)]);
  }
  if(settingsOnly && path===NEXT_OPEN_PAGE) {
    body=Buffer.from(body.toString()
      .replace('<body>','<body class="character-settings-only">')
      .replace('<title>翌朝の売買練習','<title>キャラのAI設定')
      .replace('<h1>翌朝の売買練習</h1>','<h1 id="ai-settings">キャラのAI設定</h1>')
      .replace(/<p>架空の相場を1日ずつ進め[\s\S]*?<\/p>\s*<p>練習用の仮想コインで遊べます。[\s\S]*?<\/p>/,
        '<p>登録キャラを切り替えて、部屋の読みくらべに使うAIを保存できます。</p>')
      .replace('</header>','</header>'+navigation));
  }
  if(settingsOnly && path.endsWith('/style.css')) {
    body=Buffer.concat([body,Buffer.from(`
.character-settings-only .section-heading,
.character-settings-only progress, .character-settings-only #setup, .character-settings-only section details,
.character-settings-only .controls, .character-settings-only [aria-labelledby="result-title"] {display:none}
`)]);
  }
  res.writeHead(200, {
    'Content-Type': type + '; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  });
  res.end(body);
  return true;
}

function python(operation, filename, payload) {
  const args = operation === 'comparison'
    ? [fileURLToPath(new URL('../s120_comparison.py', import.meta.url)), filename]
    : [BRIDGE, operation, filename];
  return new Promise((resolve, reject) => {
    const child = spawn('python3', ['-B', '-E', ...args], {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: {PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C.UTF-8'},
      timeout: 15000,
      killSignal: 'SIGKILL',
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', code => {
      if (code !== 0) return reject(Error('Next-open practice bridge failed'));
      try {
        const result = JSON.parse(output);
        if (result.error) return reject(fail(result.status, result.error));
        resolve(result);
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

export function nextOpenSetupView(selection) {
  const {character, baseline, accessory, accessory_error} = selection;
  const setup_id = createHash('sha256').update(JSON.stringify(selection)).digest('hex');
  return {character, baseline, accessory, accessory_error, setup_id,
    ...(selection.character_model && {character_model:selection.character_model})};
}

export async function createNextOpenPractice({directory: savedDirectory} = {}) {
  const directory = savedDirectory ? resolve(savedDirectory) : await mkdtemp(join(tmpdir(), 'creature-s115-'));
  if (savedDirectory) await mkdir(directory, {recursive: true, mode: 0o700});
  const current = join(directory, 'current');
  let starts = 0;
  const filename = run => join(directory, run + '.sqlite3');
  return {
    async start(payload, readSelection) {
      if (!payload || Object.keys(payload).sort().join('|') !== 'accessory|scenario|setup_id' ||
          !SCENARIOS.includes(payload.scenario) || typeof payload.accessory !== 'boolean' ||
          !validHex(payload.setup_id, 64)) {
        throw fail(400, 'シナリオと確認済みの設定を指定してください。');
      }
      const source = await readSelection();
      const selection = nextOpenSetupView(source);
      if (payload.setup_id !== selection.setup_id) {
        throw fail(409, '表示キャラ・モデル・装備設定が更新されました。設定を読み直してください。');
      }
      if (payload.accessory && !selection.accessory) throw fail(422, selection.accessory_error);
      if (starts >= 128) throw fail(429, 'このプレビューの練習回数の上限に達しました。');
      const model = payload.accessory ? selection.accessory.model : selection.baseline;
      const run = randomBytes(16).toString('hex');
      starts++;
      try {
        const metadata = {character: selection.character, setup_id: selection.setup_id,
          applied: payload.accessory ? selection.accessory.applied : [],
          ...(source.character_model && {character_model:source.character_model}),
          gear: source.gear ?? null, context: source.context ?? null};
        const result = await python('start', filename(run), {scenario: payload.scenario, model,
          ...(savedDirectory && {metadata})});
        if (savedDirectory) {
          const pending = join(directory, run + '.current');
          await writeFile(pending, run, {flag: 'wx', mode: 0o600});
          await rename(pending, current);
        }
        return {run, ...result, character: metadata.character, model, applied: metadata.applied};
      } catch (error) {
        starts--;
        throw error;
      }
    },

    comparison() {
      if (!savedDirectory) throw fail(404, '保存先がありません。');
      return python('comparison', directory, {});
    },

    async status() {
      if (!savedDirectory) return {run: null};
      let run;
      try {
        run = await readFile(current, 'utf8');
      } catch (error) {
        if (error.code === 'ENOENT') return {run: null};
        throw error;
      }
      if (!validHex(run, 32)) throw Error('Invalid saved practice ID');
      return {run, ...await python('status', filename(run), {})};
    },

    step(payload) {
      if (!payload || Object.keys(payload).sort().join('|') !== 'run|step' || !validHex(payload.run, 32)) {
        throw fail(400, '練習IDと日数を指定してください。');
      }
      return python('step', filename(payload.run), {step: payload.step});
    },

    close() {
      if (!savedDirectory) return rm(directory, {force: true, recursive: true});
    },
  };
}
