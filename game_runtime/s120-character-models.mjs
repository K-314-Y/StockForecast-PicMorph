import {constants} from 'node:fs';
import {open, rename, rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {basename, join} from 'node:path';
import {validateLabModel} from './model-lab.mjs';

const validId = id => typeof id === 'string' && /^cp_[0-9a-f]{32}$/.test(id) && id.length === 35;
const revision = value => Number.isSafeInteger(value) && value >= 0;
const fail = (message, status) => Object.assign(Error(message), {status});

export function createCharacterModelStore(directory,{profileRecords}={}) {
  let pending = Promise.resolve();
  // Active-character switches, model saves and run starts share this profile's queue.
  function exclusive(action) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }
  function filename(id) {
    if (!validId(id)) throw fail('登録キャラを選んでください。', 400);
    return join(directory, 'ai-' + id + '.json');
  }
  async function read(id) {
    const path=filename(id);
    if(profileRecords) {
      const record=await profileRecords.read(basename(path),4096);
      return record===null ? {character_id:id, revision:0, parameters:null} : checkedRecord(record,id);
    }
    let handle;
    try {
      handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
      if (error.code === 'ENOENT') return {character_id:id, revision:0, parameters:null};
      throw error;
    }
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096) throw Error('Invalid character model file');
      return checkedRecord(JSON.parse(await handle.readFile('utf8')),id);
    } finally { await handle.close(); }
  }
  function checkedRecord(record,id) {
    if (record.character_id !== id || !revision(record.revision) || !record.revision) throw Error('Invalid character model');
    return {...record, parameters:validateLabModel(record.parameters)};
  }
  async function save(payload, active, isRegistered) {
    if (!payload || Object.keys(payload).sort().join('|') !== 'active_revision|character_id|expected_revision|parameters' ||
        !validId(payload.character_id) || !revision(payload.active_revision) || !revision(payload.expected_revision)) {
      throw fail('キャラIDと読み込み時の版数が必要です。', 400);
    }
    const id = active.active_demo_id;
    if (id !== payload.character_id || active.revision !== payload.active_revision || !(await isRegistered(id))) {
      throw fail('登録キャラが変更されました。設定を読み直してください。', 409);
    }
    const previous = await read(id);
    if (previous.revision !== payload.expected_revision || !revision(previous.revision + 1)) {
      throw fail('設定が更新されました。設定を読み直してください。', 409);
    }
    const record = {character_id:id, revision:previous.revision + 1, parameters:validateLabModel(payload.parameters)};
    await writeRecord(filename(id), record);
    return record;
  }
  async function writeRecord(path, record) {
    if(profileRecords)return profileRecords.write(basename(path),record);
    const temp = join(directory, '.ai-' + randomUUID());
    const handle = await open(temp, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify(record) + '\n');
        await handle.sync();
      } finally { await handle.close(); }
      await rename(temp, path);
    } finally { await rm(temp, {force:true}); }
  }
  const targetFile = join(directory, 'comparison-target.json');
  async function readTarget() {
    if(profileRecords) {
      const target=await profileRecords.read(basename(targetFile),128);
      if(target!==null && typeof target!=='string')throw Error('Invalid comparison preference');
      return target ?? '';
    }
    let handle;
    try {
      handle = await open(targetFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128) throw Error('Invalid comparison preference');
      const target = JSON.parse(await handle.readFile('utf8'));
      if (typeof target !== 'string') throw Error('Invalid comparison preference');
      return target;
    } catch (error) {
      if (error.code === 'ENOENT') return '';
      throw error;
    } finally { await handle?.close(); }
  }
  return {exclusive, read, save, readTarget, saveTarget: id => writeRecord(targetFile,id)};
}
