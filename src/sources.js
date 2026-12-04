import { UserFacingError } from './messages.js';

const demoAssets = [
  ['photo-01.jpg', 438234], ['photo-02.jpg', 438132], ['photo-03.jpg', 439730],
  ['photo-04.jpg', 439953], ['photo-05.jpg', 438973], ['photo-06.jpg', 439048],
  ['photo-07.jpg', 439436], ['photo-08.jpg', 437371], ['photo-09.jpg', 437249],
  ['video-01.webm', 13034745], ['video-02.webm', 13032733],
  ['video-03.webm', 13031747], ['video-04.webm', 13028063],
];

function demoAsset(index, name) {
  const [asset, size] = demoAssets[index - 1];
  const type = asset.endsWith('.jpg') ? 'image/jpeg' : 'video/webm';
  return { name, size, type, url: new URL('./demo/' + asset, document.baseURI).href };
}

const sampleRows = [
  ['产品首图', [1, '产品封面.jpg']],
  ['上新预告', [10, '上新预告.webm']],
  ['周末拍摄', [2, '拍摄封面.jpg'], [11, '现场片段.webm'], [3, '拍摄细节.jpg']],
  ['待补素材'],
  ['场景图', [4, '使用场景.jpg']],
  ['开箱短片', [12, '开箱短片.webm']],
  ['材质特写', [5, '材质细节.jpg']],
  ['渠道海报', [6, '活动海报.jpg']],
  ['操作演示', [13, '操作演示.webm']],
  ['活动封面', [7, '活动封面.jpg']],
  ['团队合影', [8, '团队合影.jpg']],
  ['收尾配图', [9, '收尾配图.jpg']],
];

export async function getDemo() {
  return {
    context: 'demo', label: '本地演示', name: '素材测试表', view: '素材收集视图', fieldId: 'media',
    fields: [
      { id: 'media', name: '素材附件', attachment: true },
      { id: 'title', name: '作品名称', attachment: false },
    ],
    async getRows() {
      return sampleRows.map(([title, ...assets]) => ({
        title, attachments: assets.map(([index, name]) => demoAsset(index, name)),
      }));
    },
  };
}

export function feishuContext(selection) {
  return selection?.tableId && selection?.viewId ? selection.tableId + '/' + selection.viewId : '';
}

export async function watchFeishuSelection(onChange) {
  const { bitable } = await import('@lark-base-open/js-sdk');
  return bitable.base.onSelectionChange(({ data }) => onChange(data));
}

export async function getFeishu(selection) {
  const { bitable, FieldType } = await import('@lark-base-open/js-sdk');
  selection ??= await bitable.base.getSelection();
  if (!selection.tableId || !selection.viewId) throw new UserFacingError('请切换到数据表视图后重试。');
  const table = await bitable.base.getTableById(selection.tableId);
  const view = await table.getViewById(selection.viewId);
  const [name, viewMeta, fieldMetas] = await Promise.all([
    table.getName(), view.getMeta(), table.getFieldMetaList(),
  ]);
  const fields = fieldMetas.map(field => ({
    id: field.id, name: field.name, attachment: field.type === FieldType.Attachment,
  }));
  return {
    context: feishuContext(selection), label: '飞书多维表格', name, view: viewMeta.name, fieldId: selection.fieldId, fields,
    recordId: selection.recordId,
    getSelectedRecordIds: () => view.getSelectedRecordIdList?.() ?? [],
    async getRows(fieldId) {
      const meta = await view.getMeta();
      const filter = meta.property?.filterInfo ?? undefined;
      const sort = meta.property?.sortInfo ?? undefined;
      let records;
      if (view.getVisibleRecordIdListByPage) {
        records = [];
        let pageToken;
        let page;
        do {
          page = await view.getVisibleRecordIdListByPage({ pageSize: 200, pageToken, filter, sort });
          records.push(...page.recordIds);
          pageToken = page.pageToken;
        } while (page.hasMore);
      } else {
        if (!view.getVisibleRecordIdList) throw new UserFacingError('当前视图无法提供行序，请切换到表格视图。');
        records = await view.getVisibleRecordIdList(filter, sort);
      }
      const rows = [];
      for (let index = 0; index < records.length; index += 12) {
        const batch = records.slice(index, index + 12);
        rows.push(...await Promise.all(batch.map(async recordId => {
          if (!recordId) return { title: '', attachments: [] };
          const value = await table.getCellValue(fieldId, recordId);
          const attachments = (Array.isArray(value) ? value : []).map(attachment => ({
            name: attachment.name, size: attachment.size, type: attachment.type,
            url: () => table.getAttachmentUrl(attachment.token, fieldId, recordId),
          }));
          return { recordId, title: '', attachments };
        })));
      }
      return rows;
    },
  };
}
