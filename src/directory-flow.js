export function canChooseDirectory() {
  if (typeof window.showDirectoryPicker !== 'function') return false;
  try {
    return window.top.location.origin === window.location.origin;
  } catch {
    return false;
  }
}

export function chooseDirectory() {
  return window.showDirectoryPicker({ mode: 'readwrite' });
}

export function createExportDirectory(parent) {
  return parent.getDirectoryHandle('附件导出-' + crypto.randomUUID().slice(0, 8), { create: true });
}
