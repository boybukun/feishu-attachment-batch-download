import { writeArchive, writeCheckedFile, zipOutput } from './export.js';
import { UserFacingError } from './messages.js';

const cacheName = 'feishu-attachment-zip-cache';

function storageError(error, message) {
  if (error instanceof UserFacingError) return error;
  if (error.name === 'QuotaExceededError') {
    return new UserFacingError('浏览器临时空间不足，请释放空间或缩小下载范围。', { cause: error });
  }
  return new UserFacingError(message, { cause: error });
}

async function clearUnusedJobs(root, locks) {
  if (!locks) return;
  for await (const [name, handle] of root.entries()) {
    if (handle.kind !== 'directory' || !/^job-[0-9a-f-]{36}$/.test(name)) continue;
    await locks.request(cacheName + ':' + name, { ifAvailable: true }, async lock => {
      if (lock) await root.removeEntry(name, { recursive: true }).catch(() => {});
    });
  }
}

async function createWorkspace(root, locks) {
  const name = 'job-' + crypto.randomUUID();
  const create = () => root.getDirectoryHandle(name, { create: true });
  let release = () => {};
  const directory = locks ? await new Promise((resolve, reject) => {
    const lifetime = new Promise(done => { release = done; });
    locks.request(cacheName + ':' + name, async () => {
      resolve(await create());
      await lifetime;
    }).catch(reject);
  }) : await create();
  return {
    directory,
    async dispose() {
      try {
        await root.removeEntry(name, { recursive: true }).catch(() => {});
      } finally {
        release();
      }
    },
  };
}

export async function createZipOutput() {
  const storage = globalThis.navigator?.storage;
  if (!storage?.getDirectory || !globalThis.FileSystemFileHandle?.prototype.createWritable) return zipOutput();
  let root;
  try {
    root = await storage.getDirectory();
  } catch (error) {
    if (['NotAllowedError', 'SecurityError', 'NotSupportedError'].includes(error.name)) return zipOutput();
    throw storageError(error, '无法打开浏览器临时存储，请检查本地空间后重试。');
  }

  const locks = globalThis.navigator.locks;
  let workspace;
  try {
    const cache = await root.getDirectoryHandle(cacheName, { create: true });
    await clearUnusedJobs(cache, locks);
    workspace = await createWorkspace(cache, locks);
    const parts = await workspace.directory.getDirectoryHandle('parts', { create: true });
    return streamZipOutput(workspace, parts);
  } catch (error) {
    await workspace?.dispose();
    throw storageError(error, '无法创建 ZIP 临时文件，请检查本地空间后重试。');
  }
}

function streamZipOutput(workspace, parts) {
  const entries = new Map();
  let nextPart = 0;
  return {
    dispose: workspace.dispose,
    async receive(file, stream, remainsValid) {
      const name = String(nextPart++);
      try {
        const handle = await parts.getFileHandle(name, { create: true });
        await writeCheckedFile(handle, stream, remainsValid);
        entries.set(file.path, handle);
      } catch (error) {
        await parts.removeEntry(name).catch(() => {});
        throw storageError(error, '附件临时文件写入失败，请检查本地空间后重试。');
      }
    },
    async finish(files, onProgress) {
      const { directory } = workspace;
      let writable;
      try {
        const handle = await directory.getFileHandle('archive.zip', { create: true });
        writable = await handle.createWritable();
        await writeArchive(writable, files, file => entries.get(file.path).getFile(), onProgress);
        const archive = await handle.getFile();
        entries.clear();
        await directory.removeEntry('parts', { recursive: true }).catch(() => {});
        return archive;
      } catch (error) {
        await writable?.abort().catch(() => {});
        await directory.removeEntry('archive.zip').catch(() => {});
        throw storageError(error, '压缩包临时文件写入失败，请检查本地空间后重试。');
      }
    },
  };
}
