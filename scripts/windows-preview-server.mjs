/** Windows viewing copy of Linux-developed Creature Lab. Loopback only. */
import {realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createGameServer} from '../game_runtime/server.mjs';
import {createWindowsAdvancedSnapshot,createWindowsQuickPracticePlan,createWindowsQuickPracticeSnapshot} from './windows-quick-practice-demo.mjs';

// Linux's protected active-character store requires procfs/POSIX ownership.
// The Windows viewer deliberately uses an unsaved, default visual selection.
// This does not touch Linux state, and it cannot silently save a selected ID.
const previewCharacterStore={
  async read() {return {schema:1,revision:0,active_demo_id:null};},
  async save() {throw Object.assign(Error('Windows viewer does not save active avatars'),{status:403});},
};

export function createWindowsPreviewServer(options={}) {
  return createGameServer({
    ...options,
    activeCharacterStore:previewCharacterStore,
    characterCreator:null,
    userPngImporter:null,
    quickPracticeSnapshot:options.quickPracticeSnapshot ?? createWindowsQuickPracticeSnapshot,
    quickPracticePredict:options.quickPracticePredict ?? createWindowsQuickPracticePlan,
    advancedSynthetic:options.advancedSynthetic ?? {
      snapshot:createWindowsAdvancedSnapshot,
      predict:createWindowsQuickPracticePlan,
    },
  });
}

function isDirectEntry() {
  if (!process.argv[1]) return false;
  try {
    const self=realpathSync.native(fileURLToPath(import.meta.url));
    const entry=realpathSync.native(resolve(process.argv[1]));
    return process.platform==='win32' ? self.toLowerCase()===entry.toLowerCase() : self===entry;
  } catch {
    return false;
  }
}

if (isDirectEntry() && process.platform==='win32' && process.argv.length > 2) {
  const {startWindowsLocalProfile,windowsProfileOptions}=await import('./windows-local-profile.mjs');
  const game=await startWindowsLocalProfile(windowsProfileOptions(process.argv.slice(2)));
  const stop=()=>game.close().catch(()=>{process.exitCode=1;});
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  console.log('Creature Lab Windows: '+game.origin+'/game');
  console.log('Creature Lab V7 room: '+game.origin+'/v7');
} else if (isDirectEntry()) {
  if(process.argv.length!==2)throw Error('Usage: node scripts/windows-preview-server.mjs');
  const server=createWindowsPreviewServer();
  server.listen(8891,'127.0.0.1',()=>{
    process.stdout.write('Creature Lab Windows preview: http://127.0.0.1:8891/game\n');
  });
}
