// Importing and managing project assets.
import { call, assetURL } from '/shared/rpc.js';
import { h } from '/shared/dom.js';
import { openWindow, fileDialog, errorBox, confirmBox } from '/shared/dialogs.js';
import { S, refreshAssets, status } from './store.js';

export const FILTERS = {
  Images: 'Images (PNG, JPG, BMP, GIF)|*.png;*.jpg;*.jpeg;*.bmp;*.gif',
  Icons: 'Icons and images|*.ico;*.png;*.jpg;*.jpeg;*.bmp;*.gif',
  Fonts: 'Fonts|*.ttf;*.otf;*.woff;*.woff2',
  Media: 'Video and audio|*.mp4;*.webm;*.ogv;*.mp3;*.wav;*.ogg',
};

export const browse = (path) => call('fs.browse', { path });
export const mkdir = (path) => call('fs.mkdir', { path });
export const pickPath = (options) => fileDialog({ browse, mkdir, start: S.info.home, ...options });

/** Lets the user choose a file anywhere and copies it into the project's Assets folder. */
export async function importAsset(kind) {
  const source = await pickPath({ kind: 'open', title: `Import ${kind}`, filter: FILTERS[kind] });
  if (!source) return '';
  try {
    const rel = await call('assets.import', { path: source, kind });
    await refreshAssets();
    status(`Imported ${rel}`);
    return rel;
  } catch (e) {
    await errorBox('Import failed', e);
    return '';
  }
}

/** Imports a File object dropped onto the editor. */
export async function uploadFile(file) {
  const ext = (file.name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
  const kind = Object.keys(FILTERS).find((k) => k !== 'Icons' && FILTERS[k].split('|')[1].split(';').includes('*' + ext)) || (ext === '.ico' ? 'Icons' : '');
  if (!kind) throw new Error(`${file.name} is not a supported asset type.`);
  if (file.size > 100 << 20) throw new Error('Drag and drop is limited to 100 MB. Use Import for larger files.');
  const data = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const rel = await call('assets.upload', { name: file.name, kind, data });
  await refreshAssets();
  return rel;
}

export function assetManager() {
  let kind = 'Images', chosen = '';
  const tabs = h('div', { class: 'seg' });
  const list = h('div', { class: 'r-field asset-list' });
  const preview = h('div', { class: 'sunken asset-preview' });
  const draw = () => {
    tabs.replaceChildren(...Object.keys(FILTERS).map((k) => h('button', { type: 'button', class: 'r-btn' + (k === kind ? ' down' : ''), onclick: () => { kind = k; chosen = ''; draw(); } }, k)));
    const items = S.assets.filter((a) => a.startsWith(`Assets/${kind}/`));
    list.replaceChildren(...items.map((a) => h('div', { class: 'r-file' + (a === chosen ? ' sel' : ''), onclick: () => { chosen = a; draw(); } }, a.split('/').pop())));
    if (!items.length) list.append(h('div', { class: 'empty' }, `No ${kind.toLowerCase()} yet.`));
    preview.replaceChildren(chosen && /\.(png|jpe?g|bmp|gif|ico)$/i.test(chosen) ? h('img', { src: assetURL(chosen) }) : h('span', {}, chosen || 'Select an asset'));
  };
  draw();
  openWindow({ title: 'Asset Manager', width: 560, height: 400, body: h('div', { class: 'asset-mgr' }, tabs, h('div', { class: 'asset-split' }, list, preview)), buttons: [
    { label: 'Import...', action: async () => { const rel = await importAsset(kind); if (rel) { chosen = rel; draw(); } return false; } },
    { label: 'Delete', action: async () => {
      if (!chosen) return false;
      const used = JSON.stringify([S.project.elements, S.project.graphs, S.project.settings, S.project.variables]).includes(JSON.stringify(chosen));
      if (await confirmBox('Delete Asset', `Delete ${chosen}?${used ? '\n\nThe project still uses this file.' : ''}\nThis cannot be undone.`)) {
        try { await call('assets.delete', { path: chosen }); } catch (e) { await errorBox('Delete failed', e); }
        chosen = '';
        await refreshAssets();
        draw();
      }
      return false;
    } },
    { label: 'Close', primary: true },
  ] });
}
