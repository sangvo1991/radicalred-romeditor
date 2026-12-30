import {
  DEFAULT_ROM_OPTIONS, ITEM_CAPACITY, MAX_QUANTITY, MAX_VIAL_CHARGES,
  exportGameFile, readGameFile, sameFlags, sameRomOptions
} from './codec.mjs?v=rom-options';
import { cacheOpenedFile, clearExpiredFile, readCachedFile } from './file-cache.mjs';
import { bindItemTooltip } from './item-tooltip.mjs';

const BUNDLED_ROM_VERSION = 'rom-options';

const icons = {
  pokeball: '<circle cx="12" cy="12" r="9"/><path d="M3 12h6m6 0h6"/><circle cx="12" cy="12" r="3"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-11 0v11"/>',
  box: '<rect x="3" y="5" width="18" height="4" rx="1"/><path d="M5 9v10h14V9m-9 4h4"/>',
  book: '<path d="M4 19V6a2 2 0 0 1 2-2h13v16H6a2 2 0 0 1 0-4h13M8 8h7m-7 4h7"/>',
  out: '<path d="M13 5h6v6m0-6-9 9m7 0v5H5V7h5"/>',
  file: '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10Zm0 0v7h7M8 15h8m-8 3h5"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4"/>',
  download: '<path d="M12 4v12m-4-4 4 4 4-4M4 17v3h16v-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  undo: '<path d="M4 11a8 8 0 1 1 1.6 6.2M4 5v6h6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 3v7m4-7v7"/>',
  sliders: '<path d="M5 3v6m0 4v8m7-18v10m0 4v4m7-18v3m0 4v11"/><circle cx="5" cy="11" r="2"/><circle cx="12" cy="15" r="2"/><circle cx="19" cy="8" r="2"/>',
  vial: '<path d="m13 4 7 7m-4-8 5 5-2 2-5-5zm1 6L7 19c-1.1 1.1-3 1.1-4 0s-1.1-3 0-4L13 5m-5 6 4 4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  berry: '<path d="M12 9c-1-4 2-6 6-6 0 4-2 6-6 6ZM12 9l-3-4"/><path d="M12 10c-4-3-8 0-8 4 0 4 4 7 8 8 4-1 8-4 8-8 0-4-4-7-8-4Z"/>',
  zap: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 1 1 8 0v4m-4 4v2"/>',
  search: '<circle cx="10" cy="10" r="5"/><path d="m14 14 5 5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>'
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.innerHTML = icons[name];
  return svg;
}

document.querySelectorAll('[data-icon]').forEach(element => element.prepend(icon(element.dataset.icon)));
const byId = id => document.getElementById(id);
const fileInput = byId('file-input');
const fileBar = byId('file-bar');
const fileError = byId('file-error');
const defaultRom = byId('default-rom');
const openFile = byId('open-file');
const exportFile = byId('export-file');
const vialSwitch = byId('flag-vial');
const timeSwitch = byId('flag-time');
const chargeInput = byId('vial-charges');
const romOptionInputs = {
  tms: byId('option-tms'), berries: byId('option-berries'), expShareOff: byId('option-exp-share')
};
const inventoryRows = byId('inventory-rows');
const catalog = byId('catalog');
const catalogList = byId('catalog-list');
const itemSearch = byId('item-search');
const itemCategory = byId('item-category');
const status = byId('status');
const confirmDialog = byId('confirm-dialog');

const demo = {
  items: [
    { id: 68, quantity: 50 }, { id: 2, quantity: 30 }, { id: 55, quantity: 5 },
    { id: 72, quantity: 10 }, { id: 200, quantity: 3 }
  ],
  flags: { vial: true, time: false, charges: 6 }
};
const fallbackItems = [
  [2, 'Ultra Ball', 'Poké Balls'],
  [55, 'Dream Patch', 'Items'], [68, 'Rare Candy', 'Items'], [72, 'Ability Pill', 'Items'],
  [200, 'Leftovers', 'Held items']
];

let game = null;
let lastExport = null;
let defaultRequest = null;
let restoringFile = true;
let fileBusy = false;
let items = copyItems(demo.items);
let flags = { ...demo.flags };
let romOptions = { ...DEFAULT_ROM_OPTIONS };
let itemCatalog = [];
let catalogError = '';
let itemById = new Map(fallbackItems.map(item => [item[0], item]));
let statusTimer;
let cacheExpiryTimer;
const dismissItemTooltip = bindItemTooltip(byId('item-tooltip'), id => itemById.get(id));

function copyItems(list) {
  return list.map(item => ({ ...item }));
}

function inventoryChanged(original = (game ?? demo).items) {
  return items.length !== original.length || items.some(({id, quantity}, index) =>
    id !== original[index].id || quantity !== original[index].quantity);
}

function isDirty(baseline = game ?? demo) {
  return inventoryChanged(baseline.items) || !sameFlags(flags, baseline.flags) ||
    !sameRomOptions(romOptions, baseline.options);
}

function message(text) {
  status.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { status.textContent = ''; }, 4000);
}

function error(text = '') {
  fileError.textContent = text;
  fileError.hidden = !text;
}

function itemLabel(id) {
  return itemById.get(id)?.[1] ?? `Item #${id}`;
}

function itemIdentity(id, name, detail) {
  const wrapper = document.createElement('button');
  wrapper.type = 'button';
  wrapper.className = 'item-identity';
  wrapper.dataset.itemDetails = id;
  wrapper.setAttribute('aria-label', `Details for ${name}`);
  const badge = document.createElement('span');
  badge.className = 'item-sprite';
  badge.setAttribute('aria-hidden', 'true');
  if (itemById.has(id)) {
    const sprite = document.createElement('span');
    sprite.className = 'item-image';
    // The atlas uses each Radical Red item ID as its position in a 32-column grid.
    sprite.style.setProperty('--sprite-x', `${-(id % 32) * 24}px`);
    sprite.style.setProperty('--sprite-y', `${-Math.floor(id / 32) * 24}px`);
    badge.append(sprite);
  }
  const label = document.createElement('span');
  label.style.minWidth = '0';
  const title = document.createElement('strong');
  title.textContent = name;
  const subtitle = document.createElement('small');
  subtitle.textContent = detail;
  label.append(title, subtitle);
  wrapper.append(badge, label, icon('info'));
  return wrapper;
}

function createButton(label, name, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon(name));
  button.addEventListener('click', action);
  return button;
}

function quantityStepper(item, name) {
  const wrapper = document.createElement('div');
  wrapper.className = 'stepper';
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '1';
  input.max = String(MAX_QUANTITY);
  input.step = '1';
  input.inputMode = 'numeric';
  input.value = String(item.quantity);
  input.setAttribute('aria-label', `Quantity for ${name}`);
  const update = quantity => {
    if (Number.isFinite(quantity)) item.quantity = Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(quantity)));
    input.value = String(item.quantity);
    refreshActions();
  };
  input.addEventListener('change', () => update(input.valueAsNumber));
  input.addEventListener('input', () => {
    if (input.validity.valid && Number.isInteger(input.valueAsNumber)) {
      item.quantity = input.valueAsNumber;
      refreshActions();
    }
  });
  wrapper.append(
    createButton(`Decrease ${name} quantity`, 'minus', () => update(item.quantity - 1)),
    input,
    createButton(`Increase ${name} quantity`, 'plus', () => update(item.quantity + 1))
  );
  return wrapper;
}

function renderInventory() {
  dismissItemTooltip(inventoryRows);
  inventoryRows.replaceChildren();
  if (!items.length) {
    const row = inventoryRows.insertRow();
    row.className = 'empty-row';
    const cell = row.insertCell();
    cell.colSpan = 3;
    cell.textContent = 'Your Item Box is empty. Add an item from the catalog.';
  }
  for (const [index, item] of items.entries()) {
    const name = itemLabel(item.id);
    const row = inventoryRows.insertRow();
    row.insertCell().append(itemIdentity(item.id, name, itemById.get(item.id)?.[2] ?? `Item #${item.id}`));
    row.insertCell().append(quantityStepper(item, name));
    const remove = createButton(`Remove ${name}`, 'trash', () => {
      items.splice(index, 1);
      renderInventory();
      (inventoryRows.rows[index]?.querySelector('.icon-button') ??
        inventoryRows.rows[index - 1]?.querySelector('.icon-button') ?? byId('add-item')).focus();
      message(`Removed ${name}.`);
    });
    remove.className = 'icon-button';
    row.insertCell().append(remove);
  }
  byId('slot-count').textContent = `${items.length} / ${ITEM_CAPACITY} slots used`;
  byId('slot-progress').value = items.length;
  refreshActions();
}

function renderFlags() {
  vialSwitch.checked = flags.vial;
  timeSwitch.checked = flags.time;
  chargeInput.disabled = !flags.vial;
  chargeInput.value = String(flags.charges);
  const canEditRom = game?.type === 'rom';
  byId('rom-options-description').textContent = canEditRom
    ? 'Choose what your exported ROM grants.' : 'Open a ROM to change these options.';
  for (const [name, input] of Object.entries(romOptionInputs)) {
    input.checked = romOptions[name];
    input.disabled = !canEditRom;
  }
  refreshActions();
}

function refreshActions() {
  byId('reset-items').disabled = !inventoryChanged();
  byId('reset-workspace').disabled = !isDirty();
  defaultRom.hidden = Boolean(game?.bundled || defaultRequest || restoringFile);
  defaultRom.disabled = fileBusy;
  openFile.disabled = fileBusy;
  exportFile.disabled = !game || fileBusy;
}

function renderFile() {
  const title = byId('file-title');
  const isSave = game?.type === 'save';
  title.textContent = game?.name ?? (restoringFile ? 'Loading workspace…' : defaultRequest ? 'Loading default ROM…' : 'Sample workspace');
  let description = 'You can also open your own Radical Red 4.1 ROM or in-game save.';
  if (game?.bundled) description = 'Bundled Radical Red 4.1 ROM. Edits apply when you start a new game.';
  else if (isSave) description = 'Radical Red 4.1 in-game save. Edits apply to your current run.';
  else if (game) description = 'Radical Red 4.1 ROM. Edits apply when you start a new game.';
  byId('file-description').textContent = description;
  byId('items-description').textContent = isSave
    ? 'Items stored in your current run’s PC.'
    : 'Items stored in your PC when you start a new game.';
  byId('flags-description').textContent = isSave
    ? 'Set which tools are unlocked in this save.'
    : 'Set which tools unlock at the start.';
  exportFile.lastChild.textContent = game ? isSave ? 'Export save' : 'Export ROM' : 'Export file';
  refreshActions();
}

function addItem(id) {
  const existing = items.find(item => item.id === id);
  if (existing) {
    if (existing.quantity >= MAX_QUANTITY) throw new Error(`${itemLabel(id)} would exceed 999 per stack.`);
    existing.quantity += 1;
  } else {
    if (items.length === ITEM_CAPACITY) throw new Error('The Item Box is full.');
    items.push({ id, quantity: 1 });
  }
  renderInventory();
}

const normalize = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
function renderCatalog() {
  dismissItemTooltip(catalogList);
  catalogList.replaceChildren();
  if (!itemCatalog.length) {
    const feedback = document.createElement('p');
    feedback.className = 'catalog-empty';
    feedback.textContent = catalogError || 'Loading item catalog…';
    catalogList.append(feedback);
    return;
  }
  const search = normalize(itemSearch.value.trim());
  const category = itemCategory.value;
  const filtered = itemCatalog.filter(([id, name, type]) =>
    (!category || type === category) &&
    (!search || normalize(name).includes(search) || String(id) === search.replace(/^#0*/, '')));
  if (!filtered.length) {
    const feedback = document.createElement('p');
    feedback.className = 'catalog-empty';
    feedback.textContent = 'No items match your search.';
    catalogList.append(feedback);
    return;
  }
  const list = document.createDocumentFragment();
  for (const [id, name, type] of filtered) {
    const row = document.createElement('div');
    row.className = 'catalog-item';
    const button = createButton(`Add ${name}`, 'plus', () => {
      try {
        addItem(id);
        catalog.close();
        message(`Added ${name} to your Item Box.`);
      } catch (cause) {
        button.textContent = 'Box full';
        button.disabled = true;
        button.title = cause.message;
        button.setAttribute('aria-label', cause.message);
      }
    });
    button.className = 'button catalog-add';
    button.append('Add');
    const existing = items.find(item => item.id === id);
    button.disabled = existing ? existing.quantity >= MAX_QUANTITY : items.length >= ITEM_CAPACITY;
    if (button.disabled) button.title = existing ? 'Stack limit reached' : 'Item Box is full';
    row.append(itemIdentity(id, name, `${type} · #${id}`), button);
    list.append(row);
  }
  catalogList.append(list);
}

function showCatalog() {
  itemSearch.value = '';
  itemCategory.value = '';
  renderCatalog();
  catalog.showModal();
  itemSearch.focus();
}

function confirmAction(title, description, label) {
  byId('confirm-title').textContent = title;
  byId('confirm-description').textContent = description;
  byId('confirm-action').textContent = label;
  confirmDialog.returnValue = 'cancel';
  confirmDialog.showModal();
  return new Promise(resolve => {
    confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'confirm'), { once: true });
  });
}

function scheduleCacheExpiry(expiresAt) {
  clearTimeout(cacheExpiryTimer);
  if (expiresAt) {
    cacheExpiryTimer = setTimeout(() => {
      void clearExpiredFile().catch(() => {});
    }, Math.max(0, expiresAt - Date.now()));
  }
}

async function openGameFile(file, { bundled = false, announce = true, expiresAt } = {}) {
  if (!file || fileBusy || confirmDialog.open) return;
  restoringFile = false;
  if (!bundled && defaultRequest) {
    defaultRequest.abort();
    defaultRequest = null;
    renderFile();
  }
  error();
  fileBusy = true;
  refreshActions();
  try {
    const parsed = readGameFile(new Uint8Array(await file.arrayBuffer()), file.name);
    const baseline = lastExport ?? game;
    if (baseline && isDirty(baseline) && !await confirmAction(
      'Open another file?', 'Your unexported edits will be discarded.', 'Open file'
    )) return;
    const expiry = expiresAt ?? await cacheOpenedFile(file.name, parsed.bytes, bundled ? BUNDLED_ROM_VERSION : null)
      .catch(() => null);
    scheduleCacheExpiry(expiry);
    game = { ...parsed, name: file.name, bundled };
    lastExport = null;
    items = copyItems(game.items);
    flags = { ...game.flags };
    romOptions = { ...(game.options ?? DEFAULT_ROM_OPTIONS) };
    renderInventory();
    renderFlags();
    renderFile();
    if (announce) message(`Opened ${file.name}.`);
  } catch (cause) {
    error(cause.message);
  } finally {
    fileBusy = false;
    renderFile();
  }
}

async function loadDefaultRom(automatic = false) {
  if (defaultRequest || game?.bundled || fileBusy || confirmDialog.open) return;
  const request = new AbortController();
  defaultRequest = request;
  error();
  renderFile();
  try {
    const url = new URL('./data/radical-red-4.1.gba', import.meta.url);
    url.searchParams.set('v', BUNDLED_ROM_VERSION);
    const response = await fetch(url, { signal: request.signal });
    if (!response.ok) throw new Error('Default ROM request failed.');
    const blob = await response.blob();
    if (defaultRequest !== request || (automatic && isDirty())) return;
    await openGameFile(new File([blob], 'Radical Red 4.1.gba'), { bundled: true, announce: !automatic });
  } catch {
    if (defaultRequest === request) error('The default ROM could not load. Try again or open your own file.');
  } finally {
    if (defaultRequest === request) {
      defaultRequest = null;
      renderFile();
    }
  }
}

async function restoreWorkspace() {
  const cached = await readCachedFile(BUNDLED_ROM_VERSION).catch(() => null);
  if (!restoringFile) return;
  restoringFile = false;
  if (isDirty()) {
    renderFile();
    return;
  }
  if (cached) {
    const file = new File([cached.data], cached.name);
    await openGameFile(file, {
      bundled: cached.bundledVersion !== null, announce: false, expiresAt: cached.expiresAt
    });
    if (game) return;
  }
  await loadDefaultRom(true);
}

defaultRom.addEventListener('click', () => { void loadDefaultRom(); });
openFile.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  void openGameFile(file);
});
window.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = catalog.open || byId('guide').open ? 'none' : 'copy';
  if (event.target instanceof Node && fileBar.contains(event.target)) fileBar.classList.add('dragging');
  else fileBar.classList.remove('dragging');
});
fileBar.addEventListener('dragleave', event => {
  if (!fileBar.contains(event.relatedTarget)) fileBar.classList.remove('dragging');
});
window.addEventListener('drop', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  fileBar.classList.remove('dragging');
  if (catalog.open || byId('guide').open) return;
  if (event.dataTransfer.files.length > 1) {
    error('Open one ROM or save file at a time.');
    return;
  }
  void openGameFile(event.dataTransfer.files[0]);
});

exportFile.addEventListener('click', () => {
  if (!game) return;
  error();
  try {
    const bytes = exportGameFile(game, items, flags, romOptions);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = game.name.replace(/\.(gba|sav|srm)$/i, '.workshop.$1');
    document.body.append(link);
    link.click();
    link.remove();
    lastExport = { items: copyItems(items), flags: { ...flags }, options: { ...romOptions } };
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    message(`Exported ${link.download}.`);
  } catch (cause) {
    error(cause.message);
  }
});

vialSwitch.addEventListener('change', () => {
  flags.vial = vialSwitch.checked;
  flags.charges = flags.vial ? MAX_VIAL_CHARGES : 0;
  renderFlags();
});
timeSwitch.addEventListener('change', () => {
  flags.time = timeSwitch.checked;
  renderFlags();
});
chargeInput.addEventListener('change', () => {
  flags.charges = Number(chargeInput.value);
  refreshActions();
});
for (const [name, input] of Object.entries(romOptionInputs)) {
  input.addEventListener('change', () => {
    romOptions[name] = input.checked;
    refreshActions();
  });
}

byId('reset-items').addEventListener('click', () => {
  items = copyItems((game ?? demo).items);
  renderInventory();
  byId('add-item').focus();
  message('Item Box reset.');
});
byId('reset-workspace').addEventListener('click', async () => {
  if (!await confirmAction('Reset workspace?', 'Restore the items and settings from the opened file or sample.', 'Reset workspace')) return;
  items = copyItems((game ?? demo).items);
  flags = { ...(game ?? demo).flags };
  romOptions = { ...(game?.options ?? DEFAULT_ROM_OPTIONS) };
  renderInventory();
  renderFlags();
  byId('add-item').focus();
  message('Workspace reset.');
});

byId('workspace-link').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
byId('catalog-link').addEventListener('click', showCatalog);
byId('add-item').addEventListener('click', showCatalog);
byId('guide-link').addEventListener('click', () => byId('guide').showModal());
document.querySelectorAll('.close-dialog').forEach(button => {
  button.addEventListener('click', () => button.closest('dialog').close());
});
itemSearch.addEventListener('input', renderCatalog);
itemCategory.addEventListener('change', renderCatalog);

renderInventory();
renderFlags();
renderFile();
void restoreWorkspace();

try {
  const response = await fetch(new URL('./items.json?v=item-details', import.meta.url));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  itemCatalog = await response.json();
  itemById = new Map(itemCatalog.map(item => [item[0], item]));
  const popular = new Set(demo.items.map(item => item.id));
  itemCatalog.sort((a, b) => Number(popular.has(b[0])) - Number(popular.has(a[0])) ||
    a[1].localeCompare(b[1], 'en'));
  if (!inventoryRows.contains(document.activeElement)) renderInventory();
  if (catalog.open) renderCatalog();
} catch {
  catalogError = 'The item catalog could not load. Reload the page to try again.';
  if (catalog.open) renderCatalog();
}
