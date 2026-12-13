import {createLocalPartCatalog} from '../game_runtime/local-profile-assets.mjs';
import {createNextOpenPractice} from '../game_runtime/s115-practice.mjs';
// Normal Linux V7 entry point. Profiles are isolated from other game saves.
import {execFile, spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {lstat, mkdir, open, readFile, readdir, realpath, writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createGameServer} from '../game_runtime/server.mjs';
import {createCharacterModelStore} from '../game_runtime/s120-character-models.mjs';
import {createImportedCharacterStore} from '../game_runtime/imported-characters.mjs';
import {createGrowthStore} from '../game_runtime/growth.mjs';
import {createCompanionStore} from '../game_runtime/companion.mjs';
import {createModelShopStore} from '../game_runtime/model-shop.mjs';
import {createLookStore} from '../game_runtime/looks.mjs';
import {createArtworkStore} from '../game_runtime/artwork.mjs';
import {createArtworkExpressionStore} from '../game_runtime/artwork-expressions.mjs';
import {createActiveCharacterStore} from '../game_runtime/active-character.mjs';
import {createWindowsAdvancedSnapshot} from './windows-quick-practice-demo.mjs';

import {createUserPngImporter} from '../game_runtime/user-png-import.mjs';
import {createIndependentPartReader} from '../game_runtime/independent-part-reader.mjs';
import {createCharacterEquipmentStore} from '../game_runtime/character-equipment.mjs';
import {createAccessoryAnalysisStore} from '../game_runtime/accessory-analysis-store.mjs';

const helperNames = ['import_png_character', 'character_parts', 'independent_parts',
  'independent_parts_catalog', 'character_equipment', 'accessory_analysis_store'];

async function assertPrivateEntry(path) {
  const st = await lstat(path);
  if (st.uid !== process.getuid() || (st.mode & 0o022) ||
      !(st.isDirectory() || (st.isFile() && st.nlink === 1))) {
    throw Error('Unsafe V7 save entry: ' + path);
  }
  return st;
}

async function checkTree(directory) {
  for (const name of await readdir(directory)) {
    const path = join(directory, name);
    if ((await assertPrivateEntry(path)).isDirectory()) await checkTree(path);
  }
}

async function newDirectory(path) {
  try {
    await mkdir(path, {mode: 0o700});
    return true;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    if (!(await assertPrivateEntry(path)).isDirectory()) throw Error('Expected directory: ' + path);
    return false;
  }
}

async function marker(directory, role, fresh, version) {
  const path = join(directory, `.s${version}-owner`);
  const expected = JSON.stringify({application: 'creature-lab-dev', version, role}) + '\n';
  if (fresh) return writeFile(path, expected, {flag: 'wx', mode: 0o600});
  await assertPrivateEntry(path);
  if (await readFile(path, 'utf8') !== expected) throw Error('Foreign V7 save: ' + directory);
}

async function profileRoot(testRoot, version) {
  let parent = fileURLToPath(new URL('../',import.meta.url));
  if (testRoot !== undefined) {
    if (typeof testRoot !== 'string' || !/^\/tmp\/creature-s7-test-[A-Za-z0-9]{6}$/.test(testRoot) ||
        await realpath(testRoot) !== testRoot) throw Error('Expected a dedicated /tmp V7 test directory');
    const st = await assertPrivateEntry(testRoot);
    if (!st.isDirectory() || (st.mode & 0o077)) throw Error('Expected private test directory');
    parent = testRoot;
  }
  const root = join(parent, `s${version}-profiles`);
  const fresh = await newDirectory(root);
  await marker(root, 'profiles', fresh, version);
  return root;
}

async function lockProfile(directory) {
  const handle = await open(directory, constants.O_DIRECTORY | constants.O_NOFOLLOW);
  // flock locks the shared open file description until our descriptor closes.
  const result = spawnSync('flock', ['-n', '-E', '75', '3'], {
    stdio: ['ignore', 'ignore', 'inherit', handle.fd],
  });
  if (result.status === 0) return handle;
  await handle.close();
  if (result.status === 75) throw Error('V7 profile already open');
  throw result.error ?? Error('Could not lock V7 profile');
}

async function prepareLab(root, fresh) {
  const names = helperNames;
  const helpers = join(root, 'mcp');
  if (fresh) await mkdir(helpers, {mode: 0o700});
  if (!fresh) {
    const allowed = new Set(names.map(name => name + '.py'));
    if ((await readdir(helpers)).some(name => !allowed.has(name))) throw Error('Foreign V7 helper');
  }
  const script = name => join(helpers, name + '.py');
  for (const name of names) {
    const source = new URL('../mcp/' + name + '.py', import.meta.url);
    if (fresh) await writeFile(script(name), await readFile(source), {flag: 'wx', mode: 0o600});
    else if (!(await readFile(source)).equals(await readFile(script(name)))) {
      throw Error('Unexpected V7 helper: ' + name);
    }
  }
  if (fresh) {
    await mkdir(join(root,'local_state'), {mode:0o700});
    await mkdir(join(root,'local_state','character_parts'), {mode:0o700});
    await mkdir(join(root,'local_state','independent_parts'), {mode:0o700});
  }
  return {
    catalogRoot: join(root, 'local_state', 'character_parts'),
    userPngImporter: createUserPngImporter({script: script('import_png_character')}),
    independentPartReader: createIndependentPartReader({script: script('independent_parts_catalog')}),
    equipmentStore: createCharacterEquipmentStore({script: script('character_equipment')}),
    accessoryAnalysisStore: createAccessoryAnalysisStore({script: script('accessory_analysis_store')}),
  };
}

function unavailable() {
  throw Object.assign(Error('ローカル練習用のテストセーブでは利用できません。'), {status: 403});
}

async function startLocalGame(testRoot) {
  const version = 7;
  const profile = 'playtest';
  if (process.platform !== 'linux') throw Error('V7 local practice requires Linux');
  const directory = join(await profileRoot(testRoot, version), profile);
  const fresh = await newDirectory(directory);
  const lock = await lockProfile(directory);
  const file = name => join(directory, name);
  let practice, server, closing;
  async function shutdown() {
    try {
      if (server?.listening) {
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      }
      await practice?.close();
    } finally {
      await lock.close();
    }
  }
  const close = () => closing ??= shutdown();
  try {
    if (!fresh) {
      await marker(directory, `profile/${profile}`, false, version);
      await checkTree(directory);
    }
    const lab = await prepareLab(directory, fresh);
    const catalog = createLocalPartCatalog(file('local_state'),'python3');
    const store = createGrowthStore({file: file('growth.json'), legacyFile: file('legacy-growth.json')});
    const companionStore = createCompanionStore({file: file('companion.json')});
    const activeCharacterStore = createActiveCharacterStore({file:file('active-character.json')});
    if (fresh) {
      const initial = await companionStore.read();
      await companionStore.save({expected_revision: 0,
        companion: {...initial.companion, name: `S${version} 練習相棒`}});
      await marker(directory, `profile/${profile}`, true, version);
    }
    const bridge = fileURLToPath(new URL('../game_runtime/v7/next_update.py',import.meta.url));
    await promisify(execFile)('python3',['-B',bridge,'--init',file('v7-room.sqlite')],{timeout:5000});
    practice = await createNextOpenPractice({directory:file('next-open')});
    server = createGameServer({
      nextOpenPractice:practice,
      unifiedPreview: file('v7-room.sqlite'),
      registeredRoom: true,
      characterModelStore: createCharacterModelStore(directory),
      loadSnapshot: () => createWindowsAdvancedSnapshot(store),
      store, companionStore,
      importedCharacterStore: createImportedCharacterStore({root:file('imported-characters')}),
      modelShopStore: createModelShopStore({file: file('shop.json')}),
      lookStore: createLookStore({file: file('look.json')}),
      artworkStore: createArtworkStore({file: file('artwork.json')}),
      artworkExpressionStore: createArtworkExpressionStore({file: file('expressions.json')}),
      activeCharacterStore,
      ...lab, registerLocalPart:catalog.register,
      appearanceCatalog: async () => ({drafts: []}),
      appearanceImage: unavailable,
      trainedVersions: async () => ({versions: []}),
      trainedVersion: unavailable,
      historicalPredict: unavailable,
      historicalBatchPredict: unavailable,
      adjustedSplitPredict: unavailable,
      accessoryRegistrationStore: null,
      accessoryEvaluationReadiness: null,
      characterCreator: null,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    return {origin: 'http://127.0.0.1:' + server.address().port, directory, close};
  } catch (error) {
    await close();
    throw error;
  }
}

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--test-root' || !args[1]))
  throw Error('Usage: node scripts/v7-local-game.mjs [--test-root DIR]');
const game = await startLocalGame(args[1]);
process.once('SIGINT', game.close);
process.once('SIGTERM', game.close);
console.log('V7 playtest save', game.directory);
console.log(game.origin + '/game');
