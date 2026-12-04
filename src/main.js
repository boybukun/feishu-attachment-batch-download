import './style.css';
import { directoryOutput, downloadTimeEstimate, planFiles, runExport } from './export.js';
import { createZipOutput } from './zip-cache.js';
import { feishuContext, getDemo, getFeishu, watchFeishuSelection } from './sources.js';
import { icon, pluginIcon } from './icons.js';
import { canChooseDirectory, chooseDirectory, createExportDirectory } from './directory-flow.js';
import { UserFacingError, userErrorMessage } from './messages.js';
import { playDownloadCelebration, stopDownloadCelebration } from './celebration.js';

const topLevel = window.parent === window;
const query = new URLSearchParams(location.search);
const demo = import.meta.env.MODE !== 'marketplace' &&
  (topLevel && query.get('source') !== 'feishu' || query.get('demo') === '1');
const embedded = !topLevel && !demo;
const canSaveToFolder = canChooseDirectory();
const supportId = 'LMC811118';
const app = document.querySelector('#app');
app.innerHTML = `
  <div class="shell download-shell${embedded ? ' is-embedded' : ''}">
    <header class="app-header">
      <div class="brand">
        <div class="brand-icon">${pluginIcon}</div>
        <h1>附件下载</h1>
      </div>
      <span class="environment"><span></span><span id="environment">${demo ? '本地演示' : '连接飞书'}</span></span>
    </header>
    <main class="workspace">
      <section class="setup" aria-label="下载设置">
        <div class="view">
          <div class="view-icon">${embedded ? pluginIcon : icon('table')}</div>
          <div class="view-copy">
            <strong id="table-name">正在读取表格…</strong>
            <span id="view-name">当前视图</span>
          </div>
          <button type="button" id="open-support" class="support-trigger" aria-haspopup="dialog">售后咨询</button>
          <button type="button" id="refresh" class="icon-button" aria-label="刷新视图" title="刷新视图">${icon('refresh')}</button>
        </div>
        <div class="settings-body">
          <div class="setting-row">
            <label for="field" class="setting-label">附件字段</label>
            <select id="field" disabled><option>正在读取字段…</option></select>
            <p id="field-message" role="status" class="field-message"></p>
          </div>
          <fieldset id="row-range" class="setting-group" aria-label="下载行范围" disabled>
            <div id="range-fields">
              <span class="setting-label">下载行范围</span>
              <div class="range-inputs">
                <label for="range-start"><span>起始行</span><input id="range-start" type="number" min="1" step="1" inputmode="numeric"></label>
                <span class="range-dash" aria-hidden="true">–</span>
                <label for="range-end"><span>结束行</span><input id="range-end" type="number" min="1" step="1" inputmode="numeric"></label>
              </div>
              ${demo ? '' : '<p class="field-message">点击表格里的单元格，可从该行下载到末尾。</p>'}
              <button type="button" id="single-row" class="single-row-action" disabled>仅下载起始行</button>
            </div>
            <div id="single-row-summary" class="single-row-summary" hidden>
              <strong id="single-row-label" role="status"></strong>
              <button type="button" id="select-range" class="range-return">选择区间</button>
            </div>
            <p id="range-message" class="field-message" role="status"></p>
          </fieldset>
          <fieldset id="modes" class="setting-group save-row" ${canSaveToFolder ? '' : 'hidden'}>
            <legend>保存方式</legend>
            <div class="save-options">
              <label class="mode">
                <input type="radio" name="save-mode" value="zip" checked>
                ${icon('archive')}<span>ZIP</span>
              </label>
              <label class="mode">
                <input type="radio" name="save-mode" value="directory">
                ${icon('folder')}<span>本地文件夹</span>
              </label>
            </div>
          </fieldset>
        </div>
      </section>
      <div class="preview-panel">
        <section class="download-controls" aria-label="下载操作和进度">
          <div id="zip-destination" class="save-summary">
            <strong>${icon('archive')}ZIP 压缩包</strong>
            <span>使用浏览器下载位置</span>
          </div>
          <div id="directory-settings" class="directory-settings" hidden>
            <button id="select-directory" class="text-action" type="button">选择保存位置</button>
            <p id="directory-status" class="field-message" role="status"></p>
          </div>
          <button id="download" type="button" class="primary-button" disabled>${icon('download')}<span>开始下载</span></button>
          <div class="download-status">
            <span id="phase" role="status">等待下载</span>
            <span id="files-completed">0 个已完成</span>
            <span class="progress-number" id="percentage">0%</span>
          </div>
          <progress id="progress" value="0" max="100" aria-label="附件下载进度"></progress>
          <p id="download-eta" class="download-eta" hidden></p>
          <div class="progress-note" id="progress-note" hidden></div>
          <div id="progress-actions" class="progress-actions" hidden></div>
          <ul id="failures" class="failures" hidden></ul>
        </section>
        <section class="preview" aria-labelledby="preview-title">
          <div class="preview-heading">
            <div>
              <h2 id="preview-title">导出预览</h2>
              <div class="summary" aria-label="导出统计">
                <span><strong id="row-count">—</strong> 行</span>
                <span id="byte-count">—</span>
              </div>
            </div>
            <span class="attachment-count"><strong id="file-count">—</strong> 个附件</span>
          </div>
          <div id="preview-list" class="preview-list" tabindex="0" aria-label="附件列表">正在读取附件…</div>
        </section>
      </div>

    </main>
    <dialog id="support-dialog" class="support-dialog" aria-labelledby="support-title">
      <div class="support-heading">
        <h2 id="support-title">售后咨询</h2>
        <button type="button" id="close-support" class="text-action">关闭</button>
      </div>
      <input id="support-contact" class="support-contact" aria-label="售后联系方式" value="${supportId}（🌏地球）" readonly>
      <button type="button" id="copy-contact" class="primary-button" autofocus>复制</button>
      <p id="copy-status" class="field-message" role="status"></p>
    </dialog>
  </div>`;

const $ = id => document.getElementById(id);
const fieldSelect = $('field');
const startButton = $('download');
const startLabel = startButton.querySelector('span');
const modes = $('modes');
const directoryMode = modes.querySelector('input[value="directory"]');
const zipDestination = $('zip-destination');
const directorySettings = $('directory-settings');
const directoryButton = $('select-directory');
const directoryStatus = $('directory-status');
const rangeControls = $('row-range');
const rangeFields = $('range-fields');
const rangeStart = $('range-start');
const rangeEnd = $('range-end');
const singleRowButton = $('single-row');
const singleRowSummary = $('single-row-summary');
const singleRowLabel = $('single-row-label');
const selectRangeButton = $('select-range');
const rangeMessage = $('range-message');
const progress = $('progress');
const eta = $('download-eta');
const actions = $('progress-actions');
const failures = $('failures');
const supportDialog = $('support-dialog');
const contactField = $('support-contact');
const copyContactButton = $('copy-contact');
const copyStatus = $('copy-status');
let source;
let sourceContext = '';
let requestedContext;
let rows = [];
let files = [];
let rowRange;
let selectedRecordIds = [];
let manualRange = false;
let singleRowMode = false;
let selectionId = 0;
let latestSelection;
let running = false;
let downloadSelectionChanged = false;
let loading = false;
let loadId = 0;
let archiveUrl;
let archiveOutput;
let pendingDownload;
let directoryParent;
let directoryError = '';
let choosingDirectory = false;

const unit = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
function sizeLabel(size) {
  if (size >= 1048576) return unit.format(size / 1048576) + ' MB';
  if (size >= 1024) return unit.format(size / 1024) + ' KB';
  return unit.format(size) + ' B';
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function setMessage(text, warning = false) {
  $('field-message').textContent = text;
  $('field-message').classList.toggle('warning', warning);
  fieldSelect.toggleAttribute('aria-invalid', warning);
}
function setBusy() {
  const useDirectory = canSaveToFolder && directoryMode.checked;
  startButton.disabled = running || loading || !files.length || (useDirectory && (!directoryParent || choosingDirectory));
  if (!running) startLabel.textContent = downloadButtonLabel(pendingDownload);
  zipDestination.hidden = useDirectory;
  directorySettings.hidden = !useDirectory;
  directoryButton.disabled = running || choosingDirectory;
  directoryButton.textContent = directoryParent ? '更改保存位置' : '选择保存位置';
  directoryStatus.classList.toggle('warning', Boolean(directoryError));
  directoryStatus.textContent = choosingDirectory ? '请选择文件夹…'
    : directoryError || (directoryParent ? '已选择「' + directoryParent.name + '」' : '下载前请选择保存位置。');
  fieldSelect.disabled = running || loading || !source?.fields.length;
  rangeControls.disabled = running || loading || (!singleRowMode && !rows.length);
  rangeFields.hidden = singleRowMode;
  singleRowSummary.hidden = !singleRowMode;
  const start = rangeStart.valueAsNumber;
  const hasStart = validRange(start, start, rows.length);
  singleRowButton.disabled = !hasStart;
  if (singleRowMode) {
    const label = hasStart ? '仅下载第 ' + start + ' 行' : '未找到起始行';
    if (singleRowLabel.textContent !== label) singleRowLabel.textContent = label;
  }
  modes.disabled = running || choosingDirectory;
  $('refresh').disabled = running || loading;
}

function validRange(start, end, total) {
  return Number.isInteger(start) && Number.isInteger(end) && start >= 1 && start <= end && end <= total;
}

function updateRange(resetToSelection = false) {
  const count = rows.length;
  if (resetToSelection) {
    rangeStart.max = rangeEnd.max = count || '';
    if (!manualRange || !count) {
      const pickedIndex = rows.findIndex(row => selectedRecordIds.includes(row.recordId));
      rangeStart.value = count ? Math.max(1, pickedIndex + 1) : '';
      rangeEnd.value = count || '';
    }
  }
  const start = rangeStart.valueAsNumber;
  const end = singleRowMode ? start : rangeEnd.valueAsNumber;
  const previousRange = rowRange;
  rowRange = validRange(start, end, count) ? { start, end } : undefined;
  files = rowRange ? planFiles(rows, rowRange) : [];
  if (previousRange?.start !== rowRange?.start || previousRange?.end !== rowRange?.end) invalidateDownloadStatus();
  const invalid = count > 0 && !rowRange;
  rangeMessage.classList.toggle('warning', invalid);
  rangeMessage.textContent = invalid
    ? singleRowMode ? '请点击「选择区间」，重新设置起始行。' : '请输入 1 到 ' + count + ' 之间的整数，起始行不能大于结束行。'
    : rowRange && !files.length ? '所选行范围内没有附件。' : '';
  renderRows(count ? '请先设置有效的下载行范围。' : '当前视图没有记录。');
  setBusy();
}

async function trackSelectedRow(recordId) {
  const activeSource = source;
  if (!activeSource?.getSelectedRecordIds) return;
  const request = ++selectionId;
  let ids;
  try {
    ids = recordId ? [recordId] : await activeSource.getSelectedRecordIds();
  } catch {
    return;
  }
  if (request !== selectionId || activeSource !== source || requestedContext !== activeSource.context
      || !ids?.length || (ids.length === selectedRecordIds.length && ids.every(id => selectedRecordIds.includes(id)))) return;
  if (rows.length && !rows.some(row => ids.includes(row.recordId))) return;
  selectedRecordIds = ids;
  manualRange = false;
  if (!loading) updateRange(true);
}

function renderRows(placeholder) {
  const list = $('preview-list');
  list.replaceChildren();
  $('row-count').textContent = rows.length && rowRange ? rowRange.end - rowRange.start + 1 : '—';
  $('file-count').textContent = files.length || '—';
  $('byte-count').textContent = files.length ? sizeLabel(files.reduce((sum, file) => sum + (Number(file.size) || 0), 0)) : '—';
  if (!rows.length || !rowRange) {
    list.append(element('div', 'empty-list', placeholder));
    return;
  }
  const head = element('div', 'list-header');
  for (const label of ['行号', '本地文件或文件夹', '大小']) head.append(element('span', '', label));
  list.append(head);
  const fragment = document.createDocumentFragment();
  const width = Math.max(3, String(rows.length).length);
  const filesByRow = Map.groupBy(files, file => file.row);
  for (let position = rowRange.start; position <= rowRange.end; position++) {
    const number = String(position).padStart(width, '0');
    const rowFiles = filesByRow.get(position) || [];
    const rowNode = element('div', 'preview-row');
    rowNode.append(element('span', 'row-number', number));
    const info = element('div', 'row-info');
    rowNode.append(info);
    const heading = element('div', 'file-line');
    info.append(heading);
    if (rowFiles.length) {
      const isFolder = rowFiles.length > 1;
      const fileIcon = element('span', 'file-icon ' + (isFolder ? 'is-folder' : rowFiles[0].type?.startsWith('video') ? 'is-video' : 'is-image'));
      fileIcon.innerHTML = icon(isFolder ? 'folder' : rowFiles[0].type?.startsWith('video') ? 'video' : 'image');
      heading.append(fileIcon);
      heading.append(element('strong', 'file-name', isFolder ? rowFiles[0].path.split('/')[0] + '/' : rowFiles[0].path));
      if (isFolder) heading.append(element('span', 'file-pill', rowFiles.length + ' 个文件'));
      if (isFolder) {
        const details = element('ul', 'folder-items');
        for (const item of rowFiles) details.append(element('li', '', item.path.split('/').at(-1)));
        info.append(details);
      }
      const total = rowFiles.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
      rowNode.append(element('span', 'row-size', total ? sizeLabel(total) : '—'));
    } else {
      rowNode.classList.add('empty-row');
      heading.append(element('span', 'file-name', '空行 · 跳过'));
      rowNode.append(element('span', 'row-size', '—'));
    }
    fragment.append(rowNode);
  }
  list.append(fragment);
}

async function loadRows() {
  const request = ++loadId;
  rows = [];
  files = [];
  rowRange = undefined;
  invalidateDownloadStatus();
  const field = source?.fields.find(item => item.id === fieldSelect.value);
  if (!field?.attachment) {
    setMessage(field ? '「' + field.name + '」不是附件字段，请切换到附件字段。' : '当前表格没有可用的附件字段。', true);
    updateRange(true);
    renderRows('选择附件字段后查看导出内容。');
    loading = false;
    setBusy();
    return;
  }
  loading = true;
  setMessage('');
  setBusy();
  renderRows('正在读取附件…');
  try {
    const loaded = await source.getRows(field.id);
    if (request !== loadId) return;
    rows = loaded;
    updateRange(true);
    if (!rows.some(row => row.attachments?.length)) setMessage('当前视图的这个字段没有附件。');
  } catch {
    if (request !== loadId) return;
    setMessage('附件读取失败，请刷新视图后重试。', true);
    renderRows('没有可预览的附件。');
  } finally {
    if (request === loadId) {
      loading = false;
      setBusy();
    }
  }
}

async function loadSource(selection) {
  const request = ++loadId;
  const previousContext = sourceContext;
  const previousField = fieldSelect.value;
  requestedContext = selection ? feishuContext(selection) : undefined;
  loading = true;
  rows = [];
  files = [];
  rowRange = undefined;
  invalidateDownloadStatus();
  if (selection && requestedContext !== previousContext) {
    $('table-name').textContent = '正在读取当前视图…';
    $('view-name').textContent = '';
    fieldSelect.replaceChildren(new Option('正在读取字段…', ''));
    setMessage('');
    rangeStart.value = rangeEnd.value = '';
    rangeMessage.textContent = '';
  }
  renderRows('正在读取当前视图…');
  setBusy();
  try {
    const nextSource = await (demo ? getDemo() : getFeishu(selection));
    if (request !== loadId) return;
    const previous = nextSource.context === previousContext ? previousField : '';
    source = { ...nextSource, fields: nextSource.fields.filter(field => field.attachment) };
    sourceContext = requestedContext = nextSource.context;
    if (previousContext !== nextSource.context) {
      manualRange = false;
      singleRowMode = false;
      selectedRecordIds = [];
    }
    $('environment').textContent = source.label;
    $('table-name').textContent = source.name;
    $('view-name').textContent = source.view;
    fieldSelect.replaceChildren();
    for (const field of source.fields) {
      fieldSelect.add(new Option(field.name + '（附件）', field.id));
    }
    const preferred = source.fields.find(item => item.id === previous)
      || source.fields.find(item => item.id === source.fieldId)
      || source.fields[0];
    if (preferred) {
      fieldSelect.value = preferred.id;
    } else {
      const empty = new Option('暂无附件字段', '', true, true);
      empty.disabled = true;
      fieldSelect.add(empty);
    }
    const currentRecord = feishuContext(latestSelection) === nextSource.context
      ? latestSelection.recordId : nextSource.recordId;
    trackSelectedRow(currentRecord);
    await loadRows();
  } catch (error) {
    if (request !== loadId) return;
    loading = false;
    source = undefined;
    sourceContext = '';
    $('table-name').textContent = '无法读取表格';
    $('view-name').textContent = '';
    fieldSelect.replaceChildren(new Option('暂无附件字段', ''));
    setMessage(userErrorMessage(error, '表格读取失败，请刷新视图后重试。'), true);
    renderRows('没有可预览的附件。');
    setBusy();
  }
}

function updateProgress(state, mode) {
  const fraction = state.hasByteTotal && state.totalBytes
    ? state.loaded / state.totalBytes : state.completed / state.total;
  const percent = Math.min(99, Math.floor(100 * fraction));
  progress.value = percent;
  $('percentage').textContent = percent + '%';
  const phase = state.phase === 'save'
    ? mode === 'zip' ? '正在生成压缩包' : '正在完成写入'
    : '正在下载' + (state.loaded ? ' · ' + sizeLabel(state.loaded) : '');
  startLabel.textContent = state.phase === 'save'
    ? mode === 'zip' ? '正在打包…' : '正在保存…'
    : state.previousLoaded ? '正在继续下载…' : '正在下载…';
  $('phase').textContent = downloadSelectionChanged ? '上一批 · ' + phase : phase;
  $('files-completed').textContent = state.completed + ' / ' + state.total + ' 个' + (mode === 'zip' ? '已读取' : '已保存');
  const estimate = downloadTimeEstimate(state);
  if (eta.textContent !== estimate) eta.textContent = estimate;
  eta.hidden = !estimate;
}

function resetProgress(fileCount = files.length, keepProgress = false) {
  stopDownloadCelebration();
  progress.removeAttribute('data-interrupted');
  $('progress-note').hidden = true;
  eta.hidden = true;
  actions.replaceChildren();
  actions.hidden = true;
  failures.replaceChildren();
  failures.hidden = true;
  $('phase').textContent = running ? '正在准备附件…' : '等待下载';
  if (!keepProgress) {
    progress.value = 0;
    $('percentage').textContent = '0%';
    $('files-completed').textContent = fileCount ? '0 / ' + fileCount + ' 个已完成' : '0 个已完成';
  }
}

function invalidateDownloadStatus() {
  if (running) {
    downloadSelectionChanged = true;
    $('phase').textContent = '上一批下载仍在进行';
  } else {
    void pendingDownload?.output.dispose?.();
    pendingDownload = undefined;
    resetProgress();
  }
}

function downloadButtonLabel(job) {
  if (!job) return '开始下载';
  if (job.received.size === job.files.length) return job.mode === 'zip' ? '重新打包' : '重试保存';
  return job.received.size ? '继续下载' : '重试下载';
}

function showInterruptedDownload(result, job) {
  const { completed, failed, saveFailed, saveMessage } = result;
  const total = job.files.length;
  const zip = job.mode === 'zip';
  const button = '点击「' + downloadButtonLabel(job) + '」';
  const note = $('progress-note');
  progress.setAttribute('data-interrupted', '');
  $('files-completed').textContent = completed + ' / ' + total + (zip ? ' 个已读取' : ' 个已保存');
  if (saveFailed) {
    $('phase').textContent = zip ? '压缩包生成失败' : '保存未完成';
    note.textContent = zip
      ? '已读取全部 ' + total + ' 个附件。' + button + '即可，附件会从本页直接打包。'
      : '文件已写入原文件夹。' + button + '完成保存。';
    if (saveMessage) note.textContent = saveMessage + note.textContent;
  } else if (!completed) {
    $('phase').textContent = '附件下载失败';
    note.textContent = button + '重新尝试本批 ' + total + ' 个附件。';
  } else {
    $('phase').textContent = '部分附件未下载';
    const saved = zip ? '已读取 ' + completed + ' 个附件，完整 ZIP 尚未生成。'
      : '已保存 ' + completed + ' 个附件，文件保留在原文件夹。';
    note.textContent = saved + button + '只补剩余 ' + (total - completed) + ' 个。';
  }
  if (zip && completed) note.textContent += '请保持侧栏打开，并保留当前下载设置。';
  note.hidden = false;
  for (const item of failed) failures.append(element('li', '', item.file.path + ' · ' + item.message));
  failures.hidden = !failed.length;
}

function showResult(result, job) {
  const { mode } = job;
  progress.value = 100;
  $('percentage').textContent = '100%';
  $('phase').textContent = mode === 'zip' ? '压缩包已生成' : '已保存到本地';
  $('files-completed').textContent = result.completed + ' / ' + job.files.length + ' 个已完成';
  const seconds = Math.max(0.001, job.elapsed / 1000);
  const note = $('progress-note');
  note.textContent = (mode === 'directory' && result.artifact ? result.artifact + ' · ' : '')
    + sizeLabel(result.loaded) + ' · 耗时 ' + seconds.toFixed(2) + ' 秒 · ' + sizeLabel(result.loaded / seconds) + '/秒';
  note.hidden = false;
  if (mode === 'zip' && result.artifact) {
    archiveUrl = URL.createObjectURL(result.artifact);
    archiveOutput = job.output;
    const link = element('a', 'text-action', '重新下载压缩包');
    link.href = archiveUrl;
    link.download = (job.sourceName || '附件').replace(/[<>:"/\\|?*]/g, '_') + '-附件.zip';
    actions.append(link);
    actions.hidden = false;
    link.click();
  }
}

async function selectDirectory() {
  if (!canSaveToFolder || running || choosingDirectory) return;
  choosingDirectory = true;
  directoryError = '';
  setBusy();

  try {
    directoryParent = await chooseDirectory();
    invalidateDownloadStatus();
  } catch (error) {
    if (error.name === 'AbortError') {
      directoryError = directoryParent ? '' : '已取消选择保存位置。';
    } else {
      directoryError = '无法选择文件夹，请重新选择或使用 ZIP 下载。';
    }
  } finally {
    choosingDirectory = false;
    setBusy();
  }
}

async function startDownload() {
  const useDirectory = canSaveToFolder && directoryMode.checked;
  if (running || loading || !files.length || (useDirectory && (!directoryParent || choosingDirectory))) return;
  const mode = useDirectory ? 'directory' : 'zip';
  const jobSource = source;
  const fieldId = fieldSelect.value;
  const chosenRange = rowRange;
  const downloadSingleRow = singleRowMode;
  const followSelection = !manualRange;
  const firstRecord = followSelection ? rows[chosenRange.start - 1]?.recordId : undefined;
  let job = pendingDownload;
  pendingDownload = undefined;
  if (archiveUrl) URL.revokeObjectURL(archiveUrl);
  archiveUrl = undefined;
  const previousOutput = archiveOutput;
  archiveOutput = undefined;
  downloadSelectionChanged = false;
  running = true;
  resetProgress(job?.files.length ?? files.length, Boolean(job));
  startLabel.textContent = '正在准备…';
  setBusy();
  try {
    await previousOutput?.dispose?.();
    if (!job) {
      let batch = files;
      if (!demo) {
        const fresh = await getFeishu();
        const field = fresh.fields.find(item => item.id === fieldId);
        if (fresh.context !== jobSource.context || !field?.attachment) throw new UserFacingError('视图或字段已变化，请刷新视图后重新选择。');
        const freshRows = await fresh.getRows(field.id);
        const start = firstRecord ? freshRows.findIndex(row => row.recordId === firstRecord) + 1 : chosenRange.start;
        const end = downloadSingleRow ? start : followSelection ? freshRows.length : chosenRange.end;
        if (!validRange(start, end, freshRows.length)) throw new UserFacingError('视图行号已变化，请刷新预览并重新选择行范围。');
        batch = planFiles(freshRows, { start, end });
        if (!batch.length) throw new UserFacingError('所选行范围没有附件。');
      }
      const output = useDirectory ? directoryOutput(await createExportDirectory(directoryParent)) : await createZipOutput();
      job = { files: batch, mode, output, sourceName: jobSource.name, received: new Map(), elapsed: 0 };
    }
    const concurrency = job.files.some(file => file.size >= 32 * 1024 * 1024) ? 3 : 5;
    const result = await runExport(job.files, job.output, state => updateProgress(state, job.mode), {
      concurrency, received: job.received,
    });
    job.elapsed += result.elapsed;
    if (result.failed.length || result.saveFailed) {
      if (!downloadSelectionChanged) pendingDownload = job;
      showInterruptedDownload(result, job);
    } else {
      showResult(result, job);
      if (result.artifact && !downloadSelectionChanged) {
        playDownloadCelebration(progress, progress.closest('.preview-panel'));
      }
    }
  } catch (error) {
    $('phase').textContent = '下载未完成';
    const fallback = useDirectory ? '无法完成保存，请检查保存位置后重试。' : '无法完成下载，请刷新视图后重试。';
    $('progress-note').textContent = userErrorMessage(error, fallback);
    $('progress-note').hidden = false;
  } finally {
    if (job !== pendingDownload && job?.output !== archiveOutput) void job?.output.dispose?.();
    eta.hidden = true;
    running = false;
    if (downloadSelectionChanged) resetProgress();
    setBusy();
  }
}

fieldSelect.addEventListener('change', loadRows);
rangeControls.addEventListener('input', () => {
  manualRange = true;
  updateRange();
});
singleRowButton.addEventListener('click', () => {
  singleRowMode = true;
  updateRange();
  selectRangeButton.focus();
});
selectRangeButton.addEventListener('click', () => {
  singleRowMode = false;
  updateRange();
  rangeStart.focus();
});
$('refresh').addEventListener('click', () => loadSource());
modes.addEventListener('change', () => {
  invalidateDownloadStatus();
  setBusy();
});
directoryButton.addEventListener('click', selectDirectory);
startButton.addEventListener('click', () => startDownload());
$('open-support').addEventListener('click', () => {
  copyStatus.textContent = '';
  supportDialog.showModal();
});
$('close-support').addEventListener('click', () => supportDialog.close());
copyContactButton.addEventListener('click', async () => {
  let copied = true;
  try {
    await navigator.clipboard.writeText(supportId);
  } catch {
    if (!supportDialog.open) return;
    contactField.focus();
    contactField.setSelectionRange(0, supportId.length);
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    if (copied) copyContactButton.focus();
  }
  if (supportDialog.open) {
    copyStatus.textContent = copied ? '已复制' : '无法自动复制，请手动复制。';
  }
});
if (!demo) {
  watchFeishuSelection(selection => {
    latestSelection = selection;
    const context = feishuContext(selection);
    if (!selection || context !== requestedContext) loadSource(selection);
    else if (source?.context === context) trackSelectedRow(selection.recordId);
  }).then(stop => window.addEventListener('pagehide', stop, { once: true }))
    .catch(error => console.warn('无法监听飞书视图切换', error));
}
loadSource();
