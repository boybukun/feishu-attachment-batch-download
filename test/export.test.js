import assert from 'node:assert/strict';
import test from 'node:test';
import { BlobReader, ZipReader } from '@zip.js/zip.js';
import { downloadTimeEstimate, planFiles, runExport, zipOutput } from '../src/export.js';

const attachment = name => ({ name, size: 4, url: 'data:application/octet-stream,1234' });
const rows = [
  { title: '首行', attachments: [attachment('封面.jpg')] },
  { title: '空行', attachments: [] },
  { title: '混合', attachments: [attachment('片段.mp4'), attachment('片段.mp4')] },
];

test('preserves view row positions and cell attachment order', () => {
  assert.deepEqual(planFiles(rows).map(file => file.path), [
    '001_封面.jpg', '003_附件/01_片段.mp4', '003_附件/02_片段.mp4',
  ]);
});

test('preserves Chinese paths and exact bytes in a stored ZIP', async () => {
  const states = [];
  const result = await runExport(planFiles(rows), zipOutput(), state => states.push(state));
  const zip = new ZipReader(new BlobReader(result.artifact));
  const files = await zip.getEntries();
  assert.deepEqual(files.map(file => file.filename), planFiles(rows).map(file => file.path));
  assert.ok(files.every(file => file.uncompressedSize === 4 && file.compressedSize === 4));
  assert.equal(result.completed, 3);
  assert.ok(states.some(state => state.phase === 'download' && state.loaded > 0));
  assert.ok(states.some(state => state.phase === 'save'));
  await zip.close();
});

test('keeps failures associated with their original path', async () => {
  const files = planFiles(rows);
  files[1].url = 'http://127.0.0.1:1/offline';
  const result = await runExport(files, zipOutput(), () => {});
  assert.equal(result.completed, 2);
  assert.equal(result.failed[0].file.path, '003_附件/01_片段.mp4');
  assert.equal(result.failed[0].message, '附件连接失败，请重试。');
});

test('resumes a partial ZIP using completed files and retries packaging without reading them again', async () => {
  const files = planFiles(rows);
  const output = zipOutput();
  const received = new Map();
  const reads = [];
  const readFile = async file => {
    reads.push(file.path);
    if (reads.length === 2) throw new Error('Network disconnected');
    return new Response('1234');
  };
  const options = { received, readFile, concurrency: 1 };

  const partial = await runExport(files, output, () => {}, options);
  assert.equal(partial.completed, 2);
  assert.equal(partial.artifact, null);
  assert.deepEqual([...received.keys()], [files[0], files[2]]);

  const failingOutput = {
    ...output,
    finish(done) {
      return output.finish(done, () => { throw new Error('ZIP write interrupted'); });
    },
  };
  const interrupted = await runExport(files, failingOutput, () => {}, options);
  assert.equal(interrupted.completed, 3);
  assert.equal(interrupted.saveFailed, true);

  reads.length = 0;
  const retried = await runExport(files, output, () => {}, options);
  assert.deepEqual(reads, []);
  assert.equal(retried.saveFailed, false);
  const zip = new ZipReader(new BlobReader(retried.artifact));
  assert.deepEqual((await zip.getEntries()).map(entry => entry.filename), files.map(file => file.path));
  await zip.close();
});

test('automatically retries an interrupted response stream without counting incomplete bytes', async () => {
  const [file] = planFiles(rows.slice(0, 1));
  let requests = 0;
  const result = await runExport([file], zipOutput(), () => {}, {
    readFile: async () => {
      if (++requests > 1) return new Response('1234');
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([49, 50]));
          setTimeout(() => controller.error(new TypeError('Connection closed')), 10);
        },
      }));
    },
  });
  assert.equal(requests, 2);
  assert.equal(result.completed, 1);
  assert.equal(result.loaded, 4);
  assert.equal(result.failed.length, 0);
});

test('exports a response stream supplied by the sidebar over a message port', async () => {
  const files = planFiles(rows.slice(0, 1));
  delete files[0].url;
  const channel = new MessageChannel();
  try {
    const transferred = new Promise(resolve => {
      channel.port1.onmessage = event => resolve(event.data);
    });
    const source = new Response('1234').body;
    channel.port2.postMessage(source, [source]);
    const result = await runExport(files, zipOutput(), () => {}, {
      readFile: async () => new Response(await transferred, { headers: { 'content-length': '4' } }),
    });
    assert.equal(result.completed, 1);
    assert.equal(result.failed.length, 0);
  } finally {
    channel.port1.close();
    channel.port2.close();
  }
});

test('exports an inclusive row range without renumbering its files', () => {
  const records = [...rows, { attachments: [attachment('范围外.jpg')] }];
  assert.deepEqual(planFiles(records, { start: 2, end: 3 }).map(file => [file.row, file.path]), [
    [3, '003_附件/01_片段.mp4'], [3, '003_附件/02_片段.mp4'],
  ]);
  assert.deepEqual(planFiles(records, { start: 2, end: 2 }), []);
});

test('estimates the remaining transfer time from bytes and elapsed time', () => {
  const state = { phase: 'download', hasByteTotal: true, totalBytes: 1000, loaded: 200, elapsed: 3000, failed: 0 };
  assert.equal(downloadTimeEstimate(state), '预计还需 12 秒');
  assert.equal(downloadTimeEstimate({ ...state, elapsed: 16000 }), '预计还需 1 分 4 秒');
  assert.equal(downloadTimeEstimate({ ...state, elapsed: 901000 }), '预计还需 1 小时 1 分');
});

test('hides the estimate without a reliable transfer total or after transfer', () => {
  const state = { phase: 'download', hasByteTotal: true, totalBytes: 1000, loaded: 200, elapsed: 1000, failed: 0 };
  assert.equal(downloadTimeEstimate({ ...state, elapsed: 900 }), '正在估算剩余时间…');
  assert.equal(downloadTimeEstimate({ ...state, loaded: 0 }), '正在估算剩余时间…');
  assert.equal(downloadTimeEstimate({ ...state, hasByteTotal: false }), '');
  assert.equal(downloadTimeEstimate({ ...state, phase: 'save' }), '');
  assert.equal(downloadTimeEstimate({ ...state, loaded: 1000 }), '');
  assert.equal(downloadTimeEstimate({ ...state, failed: 1 }), '');
});
