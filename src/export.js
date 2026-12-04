import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js';
import { UserFacingError, userErrorMessage } from './messages.js';

class TransientTransferError extends UserFacingError {}

function safeName(name) {
  const clean = String(name || '附件').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[ .]+$/g, '').trim();
  return clean || '附件';
}

export function planFiles(rows, { start = 1, end = rows.length } = {}) {
  const rowWidth = Math.max(3, String(rows.length).length);
  return rows.slice(start - 1, end).flatMap((row, index) => {
    const position = start + index;
    const number = String(position).padStart(rowWidth, '0');
    const attachments = row.attachments || [];
    const itemWidth = Math.max(2, String(attachments.length).length);
    return attachments.map((attachment, itemIndex) => {
      const name = safeName(attachment.name);
      const item = String(itemIndex + 1).padStart(itemWidth, '0');
      const path = attachments.length > 1
        ? number + '_附件/' + item + '_' + name
        : number + '_' + name;
      return { ...attachment, name, path, row: position, title: row.title };
    });
  });
}

export function zipOutput() {
  const entries = new Map();
  return {
    async receive(file, stream, remainsValid) {
      const blob = await new Response(stream).blob();
      remainsValid();
      entries.set(file.path, blob);
    },
    async finish(files, onProgress) {
      if (!entries.size) return null;
      const archive = await writeArchive(new BlobWriter('application/zip'), files, file => entries.get(file.path), onProgress);
      entries.clear();
      return archive;
    },
  };
}

export async function writeArchive(destination, files, getFile, onProgress) {
  const zip = new ZipWriter(destination, { level: 0, useWebWorkers: false });
  for (const file of files) {
    await zip.add(file.path, new BlobReader(await getFile(file)));
    onProgress();
  }
  return zip.close();
}

export async function writeCheckedFile(handle, stream, remainsValid) {
  const writable = await handle.createWritable();
  try {
    await stream.pipeTo(writable, { preventClose: true });
    remainsValid();
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

export function directoryOutput(directory) {
  return {
    async receive(file, stream, remainsValid) {
      const parts = file.path.split('/');
      const name = parts.pop();
      let target = directory;
      for (const part of parts) target = await target.getDirectoryHandle(part, { create: true });
      const handle = await target.getFileHandle(name, { create: true });
      try {
        await writeCheckedFile(handle, stream, remainsValid);
      } catch (error) {
        await target.removeEntry(name).catch(() => {});
        throw error;
      }
    },
    async finish() {
      return directory.name;
    },
  };
}

function measuredStream(body, onBytes) {
  const reader = body.getReader();
  let cancelled = false;
  return new ReadableStream({
    async pull(controller) {
      let item;
      try {
        item = await reader.read();
      } catch (error) {
        if (cancelled) return;
        reader.releaseLock();
        controller.error(new TransientTransferError('附件响应在传输途中中断，请重试。', { cause: error }));
        return;
      }
      if (cancelled) return;
      if (item.done) {
        reader.releaseLock();
        controller.close();
        return;
      }
      onBytes(item.value.byteLength);
      controller.enqueue(item.value);
    },
    async cancel(reason) {
      cancelled = true;
      try {
        await reader.cancel(reason);
      } finally {
        reader.releaseLock();
      }
    },
  });
}

export async function fetchAttachment(file, { signal } = {}) {
  let url;
  try {
    url = typeof file.url === 'function' ? await file.url() : file.url;
  } catch (error) {
    throw new TransientTransferError('飞书附件链接获取失败，请重试。', { cause: error });
  }
  if (!url) throw new UserFacingError('附件地址不可用');
  try {
    return await fetch(url, { cache: 'no-store', signal });
  } catch (error) {
    throw new TransientTransferError('附件连接失败，请重试。', { cause: error });
  }
}

export function downloadTimeEstimate({ phase, hasByteTotal, totalBytes, loaded, previousLoaded = 0, elapsed, failed }) {
  if (phase !== 'download' || !hasByteTotal || failed || loaded >= totalBytes) return '';
  const transferred = loaded - previousLoaded;
  if (transferred <= 0 || elapsed < 1000) return '正在估算剩余时间…';

  const remainingSeconds = Math.ceil((totalBytes - loaded) * elapsed / transferred / 1000);
  if (remainingSeconds < 60) return '预计还需 ' + remainingSeconds + ' 秒';
  if (remainingSeconds < 3600) {
    const minutes = Math.floor(remainingSeconds / 60);
    const seconds = remainingSeconds % 60;
    return '预计还需 ' + minutes + ' 分' + (seconds ? ' ' + seconds + ' 秒' : '');
  }

  const remainingMinutes = Math.ceil(remainingSeconds / 60);
  const hours = Math.floor(remainingMinutes / 60);
  const minutes = remainingMinutes % 60;
  return '预计还需 ' + hours + ' 小时' + (minutes ? ' ' + minutes + ' 分' : '');
}

export async function runExport(files, output, onProgress, {
  concurrency = 5, readFile = fetchAttachment, received = new Map(),
} = {}) {
  const pending = files.flatMap((file, index) => received.has(file) ? [] : [index]);
  const sizes = files.map(file => received.get(file) ?? (Number(file.size) || 0));
  const bytes = files.map(() => 0);
  const failed = [];
  const started = performance.now();
  const previousLoaded = files.reduce((sum, file) => sum + (received.get(file) ?? 0), 0);
  let next = 0;
  let completed = files.length - pending.length;
  let saved = 0;
  let loaded = previousLoaded;
  let totalBytes = sizes.reduce((sum, size) => sum + size, 0);
  let unknownSizes = pending.filter(index => sizes[index] <= 0).length;
  let lastUpdate = -Infinity;

  function report(phase, force = false) {
    const now = performance.now();
    if (!force && now - lastUpdate < 60) return;
    lastUpdate = now;
    onProgress({
      phase, total: files.length, loaded, totalBytes, hasByteTotal: !unknownSizes,
      completed, saved, failed: failed.length, previousLoaded, elapsed: now - started,
    });
  }

  async function receive(index, file) {
    const response = await readFile(file);
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      const message = '下载请求返回 HTTP ' + response.status;
      if ([408, 500, 502, 503, 504].includes(response.status)) throw new TransientTransferError(message);
      throw new UserFacingError(message);
    }
    if (response.headers.get('content-type')?.includes('text/html')) {
      await response.body.cancel().catch(() => {});
      throw new UserFacingError('飞书返回了网页，可能需要重新登录或刷新附件链接');
    }
    const knownSize = Number(response.headers.get('content-length')) || 0;
    if (!sizes[index] && knownSize) {
      sizes[index] = knownSize;
      totalBytes += knownSize;
      unknownSizes--;
    }
    const stream = measuredStream(response.body, size => {
      bytes[index] += size;
      loaded += size;
      report('download');
    });
    const validateSize = () => {
      if (file.size > 0 && bytes[index] !== Number(file.size)) {
        throw new TransientTransferError('收到的文件大小与附件大小不一致');
      }
    };
    try {
      await output.receive(file, stream, validateSize);
      validateSize();
    } catch (error) {
      await stream.cancel().catch(() => {});
      throw error;
    }
    if (!sizes[index]) {
      sizes[index] = bytes[index];
      totalBytes += bytes[index];
      unknownSizes--;
    }
    received.set(file, bytes[index]);
    completed++;
  }

  async function receiveWithRetry(index) {
    const file = files[index];
    for (let attempt = 0; ; attempt++) {
      try {
        await receive(index, file);
        return;
      } catch (error) {
        loaded -= bytes[index];
        bytes[index] = 0;
        if (!(error instanceof TransientTransferError) || attempt >= 2) {
          failed.push({ file, message: userErrorMessage(error, '附件传输失败，请重试。') });
          return;
        }
        report('download', true);
        await new Promise(resolve => setTimeout(resolve, 300 * 2 ** attempt + Math.random() * 150));
      }
    }
  }

  async function worker() {
    while (next < pending.length) {
      await receiveWithRetry(pending[next++]);
      report('download', true);
    }
  }

  if (pending.length) {
    report('download', true);
    await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));
  }
  let artifact = null;
  let saveFailed = false;
  let saveMessage;
  if (!failed.length && files.length) {
    report('save', true);
    try {
      artifact = await output.finish(files, () => {
        saved++;
        report('save', true);
      });
    } catch (error) {
      saveFailed = true;
      saveMessage = userErrorMessage(error, '');
    }
  }
  failed.sort((left, right) => files.indexOf(left.file) - files.indexOf(right.file));
  return { artifact, completed, failed, saveFailed, saveMessage, loaded, elapsed: performance.now() - started };
}
