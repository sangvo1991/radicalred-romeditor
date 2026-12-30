export const ITEM_CAPACITY = 30;
export const MAX_QUANTITY = 999;
export const MAX_VIAL_CHARGES = 6;
export const DEFAULT_ROM_OPTIONS = Object.freeze({ tms: false, berries: false, expShareOff: false });

const ROM_SIZE = 0x02000000;
const ROM_BASE = 0x08000000;
const ROM_PC_POINTER = 0x000eb6a8;
const ORIGINAL_PC_TABLE = 0x00402220;
const LEGACY_PC_TABLE = 0x01fc7000;
const WORKSHOP_PC_TABLE = 0x01fca100;
const ROM_STARTUP = 0x000eb6a0;
const FLAG_HOOK = 0x01fca000;
const HOOK_LENGTH = 80;
const HOOK_SETTINGS = FLAG_HOOK + HOOK_LENGTH;
const HOOK_MARKER = [0x52, 0x52, 0x57, 0x31]; // RRW1
const PC_EPILOGUE = [0x70, 0xbc, 0x01, 0xbc, 0x00, 0x47];
const ORIGINAL_STARTUP = [...PC_EPILOGUE, 0, 0];
const KNOWN_STARTUP_HOOKS = [
  { entry: 0x01fc8000, epilogue: 0x01fc8034, bridge: 0x01fc8400 },
  { entry: 0x01fc9000, epilogue: 0x01fc907a, bridge: 0x01fc9400 }
];
const FLAG_VIAL = 0x1047;
const FLAG_TIME = 0x1058;
const VAR_VIAL_CAPACITY = 0x5129;
const VAR_VIAL_CHARGES = 0x512a;

// Mom's one-time starter region setup finishes after the difficulty is selected.
const SUPPLIES_SITE = 0x0104f5dc;
const SUPPLIES_ORIGINAL = [0x16, 0x00, 0x51, 0x01, 0x00]; // setvar 0x5100, 1
const SUPPLIES_STORAGE = 0x01fcb000;
const SUPPLIES_CODE = SUPPLIES_STORAGE + 8;
const SUPPLIES_MARKER = [0x52, 0x52, 0x57, 0x53]; // RRWS
const HARDCORE_FLAG = 0x1034;
const RESTRICTED_FLAG = 0x103c;
const UNOBTAINABLE_TMS = [432, 443]; // TM107 and TM118
const NORMAL_ONLY_TMS = [300, 305, 441]; // TM12, TM17 and TM116
const TM_CASE = 364;
const BERRY_POUCH = 365;

const EXP_SHARE_SITE = 0x0017012e;
const EXP_SHARE_STORAGE = 0x01fc8800;
const EXP_SHARE_ORIGINAL = [0x29, 0x56, 0x02, 0x0f, 0x00, 0x1f, 0xf7, 0x19, 0x08, 0x09, 0x04, 0x6c, 0x02];
const EXP_SHARE_OFF = [...EXP_SHARE_ORIGINAL.slice(0, 3), 0x2a, 0x06, 0x09, ...EXP_SHARE_ORIGINAL.slice(3)];

const SECTOR_SIZE = 0x1000;
const BANK_SIZE = 14 * SECTOR_SIZE;
const FLASH_SIZE = 0x20000;
const SECTOR_SIGNATURE = 0x08012025;
const SECTOR_DATA_SIZES = [
  0xf24, 0xff0, 0xff0, 0xff0, 0xd98, 0xff0, 0xff0,
  0xff0, 0xff0, 0xff0, 0xff0, 0xff0, 0xff0, 0x450
];
const SAVE_PC_ITEMS = 0x0298;
// RR appends extended flags and variables to spare space in the flash sectors.
const SAVE_VIAL_FLAG = 0x0db4; // Section 4, bit 7
const SAVE_TIME_FLAG = 0x0db7; // Section 4, bit 0
const SAVE_VIAL_CAPACITY = 0x057e; // Section 13
const SAVE_VIAL_CHARGES = 0x0580; // Section 13

function matches(bytes, offset, expected) {
  return expected.every((value, index) => bytes[offset + index] === value);
}

function blank(bytes, offset, length) {
  return bytes.subarray(offset, offset + length).every(byte => byte === 0xff);
}

function thumbPointer(offset) {
  return ROM_BASE + offset + 1;
}

function trampoline(offset) {
  const bytes = new Uint8Array(8);
  bytes.set([0x00, 0x4b, 0x18, 0x47]); // ldr r3, [pc]; bx r3
  new DataView(bytes.buffer).setUint32(4, thumbPointer(offset), true);
  return bytes;
}

function branchTo(from, to) {
  return 0xe000 | (((to - from - 4) >> 1) & 0x7ff);
}

function readItems(view, offset, isRom) {
  const items = [];
  for (let slot = 0; slot <= ITEM_CAPACITY; slot++) {
    if (!isRom && slot === ITEM_CAPACITY) break;
    const id = view.getUint16(offset + slot * 4, true);
    const quantity = view.getUint16(offset + slot * 4 + 2, true);
    if (isRom && !id && !quantity) return items;
    if (slot === ITEM_CAPACITY || (isRom && (!id || !quantity || id > 749 || quantity > MAX_QUANTITY))) {
      throw new Error('The ROM has an unsupported starting item table.');
    }
    if (id && quantity) items.push({ id, quantity });
  }
  return items;
}

function writeItems(view, offset, items, slots) {
  if (items.length > ITEM_CAPACITY) throw new Error('The Item Box holds up to 30 stacks.');
  for (let slot = 0; slot < slots; slot++) {
    const item = items[slot];
    if (item && (!Number.isInteger(item.id) || item.id < 1 || item.id > 749 ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY)) {
      throw new Error('Each item stack must use a valid item and a quantity from 1 to 999.');
    }
    view.setUint16(offset + slot * 4, item?.id ?? 0, true);
    view.setUint16(offset + slot * 4 + 2, item?.quantity ?? 0, true);
  }
}

function sameItems(left, right) {
  return left.length === right.length && left.every((item, index) =>
    item.id === right[index].id && item.quantity === right[index].quantity);
}

export function sameFlags(left, right) {
  return left.vial === right.vial && left.time === right.time && left.charges === right.charges;
}

export function sameRomOptions(left = DEFAULT_ROM_OPTIONS, right = DEFAULT_ROM_OPTIONS) {
  return left.tms === right.tms && left.berries === right.berries && left.expShareOff === right.expShareOff;
}

function itemRange(first, last) {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

function scriptJump(offset, conditional = false) {
  const address = ROM_BASE + offset;
  const pointer = [address & 0xff, (address >>> 8) & 0xff, (address >>> 16) & 0xff, address >>> 24];
  return conditional ? [0x06, 0x01, ...pointer] : [0x05, ...pointer]; // goto_if equal / goto
}

function addBagItem(id, quantity) {
  return [0x44, id & 0xff, id >>> 8, quantity, 0x00];
}

function buildSupplies(options) {
  const code = [];
  // TM/HM cases only need a single copy of each item, including on patched ROMs
  // that already grant a starting TM set.
  function addIfMissing(id) {
    const next = SUPPLIES_CODE + code.length + 21;
    code.push(
      0x47, id & 0xff, id >>> 8, 0x01, 0x00, // checkitem id, 1
      0x21, 0x0d, 0x80, 0x01, 0x00, // compare VAR_RESULT, 1
      ...scriptJump(next, true), ...addBagItem(id, 1)
    );
  }

  if (options.tms) {
    addIfMissing(TM_CASE);
    const allMachines = [...itemRange(289, 346), ...itemRange(376, 445)];
    allMachines.filter(id => !UNOBTAINABLE_TMS.includes(id) && !NORMAL_ONLY_TMS.includes(id)).forEach(addIfMissing);

    const afterNormalOnly = SUPPLIES_CODE + code.length + 18 + NORMAL_ONLY_TMS.length * 21;
    code.push(0x2b, HARDCORE_FLAG & 0xff, HARDCORE_FLAG >>> 8, ...scriptJump(afterNormalOnly, true));
    code.push(0x2b, RESTRICTED_FLAG & 0xff, RESTRICTED_FLAG >>> 8, ...scriptJump(afterNormalOnly, true));
    NORMAL_ONLY_TMS.forEach(addIfMissing);
  }
  if (options.berries) {
    addIfMissing(BERRY_POUCH);
    for (const id of [...itemRange(133, 175), ...itemRange(446, 469)]) {
      code.push(...addBagItem(id, 30));
    }
  }

  return Uint8Array.from([
    ...SUPPLIES_MARKER, Number(options.tms), Number(options.berries), 0, 0,
    ...code, ...SUPPLIES_ORIGINAL, ...scriptJump(SUPPLIES_SITE + SUPPLIES_ORIGINAL.length)
  ]);
}

function expShareRedirect() {
  return [...scriptJump(EXP_SHARE_STORAGE), ...Array(EXP_SHARE_ORIGINAL.length - 5).fill(0x02)];
}

function readRomOptions(bytes) {
  const options = { ...DEFAULT_ROM_OPTIONS };
  if (matches(bytes, SUPPLIES_SITE, scriptJump(SUPPLIES_CODE))) {
    const [tms, berries] = bytes.subarray(SUPPLIES_STORAGE + 4, SUPPLIES_STORAGE + 6);
    options.tms = tms === 1;
    options.berries = berries === 1;
    if (!(options.tms || options.berries) || !matches(bytes, SUPPLIES_STORAGE, buildSupplies(options))) {
      throw new Error('The existing Workshop starting supply patch has unexpected data.');
    }
  }
  options.expShareOff = matches(bytes, EXP_SHARE_SITE, expShareRedirect()) &&
    matches(bytes, EXP_SHARE_STORAGE, EXP_SHARE_OFF);
  return options;
}

function writeRomOptions(document, result, options) {
  const { bytes, options: original } = document;
  if (original.tms !== options.tms || original.berries !== options.berries) {
    const installed = original.tms || original.berries;
    const previousLength = installed ? buildSupplies(original).length : 0;
    const supplies = options.tms || options.berries ? buildSupplies(options) : null;
    if (!installed && !matches(bytes, SUPPLIES_SITE, SUPPLIES_ORIGINAL)) {
      throw new Error('This ROM uses an unrecognized starter setup script.');
    }
    if (supplies && supplies.length > previousLength &&
        !blank(bytes, SUPPLIES_STORAGE + previousLength, supplies.length - previousLength)) {
      throw new Error('Another ROM patch already uses the space needed for the starting supplies.');
    }
    result.fill(0xff, SUPPLIES_STORAGE, SUPPLIES_STORAGE + previousLength);
    if (supplies) result.set(supplies, SUPPLIES_STORAGE);
    result.set(supplies ? scriptJump(SUPPLIES_CODE) : SUPPLIES_ORIGINAL, SUPPLIES_SITE);
  }
  if (original.expShareOff !== options.expShareOff) {
    if (options.expShareOff) {
      if (!matches(bytes, EXP_SHARE_SITE, EXP_SHARE_ORIGINAL) ||
          (!blank(bytes, EXP_SHARE_STORAGE, EXP_SHARE_OFF.length) && !matches(bytes, EXP_SHARE_STORAGE, EXP_SHARE_OFF))) {
        throw new Error('This ROM uses an unrecognized EXP Share reward patch.');
      }
      result.set(EXP_SHARE_OFF, EXP_SHARE_STORAGE);
    }
    result.set(options.expShareOff ? expShareRedirect() : EXP_SHARE_ORIGINAL, EXP_SHARE_SITE);
  }
}

// Build a small Thumb-1 routine that calls the game's own FlagSet, FlagClear and
// VarSet functions, then executes the startup routine's original epilogue.
function buildFlagHook(flags) {
  const bytes = new Uint8Array(HOOK_LENGTH);
  const view = new DataView(bytes.buffer);
  const calls = [
    [FLAG_VIAL, 0, flags.vial ? 0x0806e681 : 0x0806e6a9],
    [FLAG_TIME, 0, flags.time ? 0x0806e681 : 0x0806e6a9],
    [VAR_VIAL_CAPACITY, flags.vial ? MAX_VIAL_CHARGES : 0, 0x0806e585],
    [VAR_VIAL_CHARGES, flags.vial ? flags.charges : 0, 0x0806e585]
  ];
  const epilogue = 40;
  const dispatch = epilogue + PC_EPILOGUE.length;
  const literals = dispatch + 2;
  calls.forEach(([argument, value, target], index) => {
    const start = index * 10;
    const pool = literals + index * 8;
    const pc = (start + 4) & ~3;
    const targetPc = (start + 8) & ~3;
    const displacement = (dispatch - (start + 10)) >> 1;
    view.setUint16(start, 0x4800 | ((pool - pc) >> 2), true); // ldr r0, [pc, #imm]
    view.setUint16(start + 2, 0x2100 | value, true); // movs r1, #value
    view.setUint16(start + 4, 0x4b00 | ((pool + 4 - targetPc) >> 2), true); // ldr r3, [pc, #imm]
    view.setUint16(start + 6, 0xf000, true); // bl (upper half, short forward displacement)
    view.setUint16(start + 8, 0xf800 | displacement, true);
    view.setUint32(pool, argument, true);
    view.setUint32(pool + 4, target, true);
  });
  bytes.set(PC_EPILOGUE, epilogue);
  view.setUint16(dispatch, 0x4718, true); // bx r3
  return bytes;
}

function readRom(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const valid = bytes.length === ROM_SIZE &&
    matches(bytes, 0xac, [0x42, 0x50, 0x52, 0x45]) && // BPRE
    matches(bytes, 0x013c09a0, [0xcd, 0xdc, 0xd5, 0xe0, 0xe3]) && // “Dream” in the RR item table
    matches(bytes, ORIGINAL_PC_TABLE, [13, 0, 1, 0, 0, 0, 0, 0]) &&
    matches(bytes, 0x0006e680, [0x10, 0xb5]) &&
    matches(bytes, 0x0006e6a8, [0x10, 0xb5]) &&
    matches(bytes, 0x0006e584, [0x10, 0xb5]);
  if (!valid) throw new Error('This file does not match the supported Radical Red 4.1 ROM layout.');
  if (matches(bytes, 0x00056972, trampoline(LEGACY_PC_TABLE))) {
    throw new Error('This ROM uses an older PC item hook. Open the Radical Red 4.1 ROM from before that patch.');
  }

  const itemTable = view.getUint32(ROM_PC_POINTER, true) - ROM_BASE;
  if (![ORIGINAL_PC_TABLE, LEGACY_PC_TABLE, WORKSHOP_PC_TABLE].includes(itemTable)) {
    throw new Error('This ROM already uses an unsupported PC item patch.');
  }

  const stock = matches(bytes, ROM_STARTUP, ORIGINAL_STARTUP);
  const previous = KNOWN_STARTUP_HOOKS.find(({entry}) => matches(bytes, ROM_STARTUP, trampoline(entry)));
  const workshop = matches(bytes, ROM_STARTUP, trampoline(FLAG_HOOK)) || Boolean(previous &&
    view.getUint16(previous.epilogue, true) === branchTo(previous.epilogue, previous.bridge) &&
    matches(bytes, previous.bridge, trampoline(FLAG_HOOK)));
  if ((!stock && !previous && !workshop) ||
      (previous && !matches(bytes, previous.epilogue + 2, PC_EPILOGUE.slice(2))) ||
      (previous && !workshop && !matches(bytes, previous.epilogue, PC_EPILOGUE))) {
    throw new Error('This ROM uses an unrecognized new-game startup routine.');
  }

  let flags = { vial: Boolean(previous), time: Boolean(previous), charges: previous ? 6 : 0 };
  if (workshop) {
    const offset = HOOK_SETTINGS + HOOK_MARKER.length;
    const [vial, time, charges] = bytes.subarray(offset, offset + 3);
    flags = { vial: Boolean(vial), time: Boolean(time), charges };
    if (!matches(bytes, HOOK_SETTINGS, HOOK_MARKER) || vial > 1 || time > 1 ||
        charges > MAX_VIAL_CHARGES || !matches(bytes, FLAG_HOOK, buildFlagHook(flags))) {
      throw new Error('The existing Workshop startup patch has unexpected data.');
    }
  }
  return { type: 'rom', bytes, items: readItems(view, itemTable, true), flags, options: readRomOptions(bytes), itemTable, previous, workshop };
}

function writeRom(document, items, flags, options) {
  const { bytes, itemTable, previous, workshop } = document;
  const result = bytes.slice();
  const view = new DataView(result.buffer);
  if (!sameItems(document.items, items)) {
    const tableLength = (ITEM_CAPACITY + 1) * 4;
    if (itemTable !== WORKSHOP_PC_TABLE && !blank(bytes, WORKSHOP_PC_TABLE, tableLength)) {
      throw new Error('Another ROM patch already uses the space needed for the new item table.');
    }
    writeItems(view, WORKSHOP_PC_TABLE, items, ITEM_CAPACITY + 1);
    view.setUint32(ROM_PC_POINTER, ROM_BASE + WORKSHOP_PC_TABLE, true);
  }
  if (!sameFlags(document.flags, flags)) {
    if (!workshop && (!blank(bytes, FLAG_HOOK, HOOK_LENGTH + HOOK_MARKER.length + 3) ||
        (previous && !blank(bytes, previous.bridge, 8)))) {
      throw new Error('Another ROM patch already uses the space needed for the new game flags.');
    }
    result.set(buildFlagHook(flags), FLAG_HOOK);
    result.set([...HOOK_MARKER, Number(flags.vial), Number(flags.time), flags.charges], HOOK_SETTINGS);
    if (previous) {
      view.setUint16(previous.epilogue, branchTo(previous.epilogue, previous.bridge), true);
      result.set(trampoline(FLAG_HOOK), previous.bridge);
    } else {
      result.set(trampoline(FLAG_HOOK), ROM_STARTUP);
    }
  }
  writeRomOptions(document, result, options);
  return result;
}

function checksum(view, offset, size) {
  let sum = 0;
  for (let index = 0; index < size; index += 4) {
    sum = (sum + view.getUint32(offset + index, true)) >>> 0;
  }
  return ((sum & 0xffff) + (sum >>> 16)) & 0xffff;
}

function readSaveBank(view, start) {
  const sectors = [];
  const counter = view.getUint32(start + 0xffc, true);
  for (let offset = start; offset < start + BANK_SIZE; offset += SECTOR_SIZE) {
    const section = view.getUint16(offset + 0xff4, true);
    if (section >= SECTOR_DATA_SIZES.length || sectors[section] !== undefined ||
        view.getUint32(offset + 0xff8, true) !== SECTOR_SIGNATURE ||
        view.getUint32(offset + 0xffc, true) !== counter ||
        view.getUint16(offset + 0xff6, true) !== checksum(view, offset, SECTOR_DATA_SIZES[section])) return null;
    sectors[section] = offset;
  }
  return { sectors, counter };
}

function readSave(bytes) {
  if (bytes.length < FLASH_SIZE || bytes.length > FLASH_SIZE + 0x100) {
    throw new Error('Open a 128 KB Radical Red 4.1 in-game save file.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const first = readSaveBank(view, 0);
  const second = readSaveBank(view, BANK_SIZE);
  const newest = !first || (second && ((second.counter - first.counter) | 0) > 0) ? second : first;
  if (!newest) throw new Error('No valid Radical Red 4.1 save was found. Save in-game before opening the file.');
  const { sectors } = newest;
  const vial = Boolean(view.getUint8(sectors[4] + SAVE_VIAL_FLAG) & 0x80);
  const time = Boolean(view.getUint8(sectors[4] + SAVE_TIME_FLAG) & 1);
  const charges = Math.min(MAX_VIAL_CHARGES, view.getUint16(sectors[13] + SAVE_VIAL_CHARGES, true));
  return { type: 'save', bytes, items: readItems(view, sectors[1] + SAVE_PC_ITEMS, false), flags: { vial, time, charges: vial ? charges : 0 }, sectors };
}

function writeSave(document, items, flags) {
  const result = document.bytes.slice();
  const view = new DataView(result.buffer);
  const { sectors } = document;
  if (!sameItems(document.items, items)) {
    writeItems(view, sectors[1] + SAVE_PC_ITEMS, items, ITEM_CAPACITY);
    view.setUint16(sectors[1] + 0xff6, checksum(view, sectors[1], SECTOR_DATA_SIZES[1]), true);
  }
  if (flags.vial !== document.flags.vial) {
    const offset = sectors[4] + SAVE_VIAL_FLAG;
    view.setUint8(offset, (view.getUint8(offset) & 0x7f) | (flags.vial ? 0x80 : 0));
    view.setUint16(sectors[13] + SAVE_VIAL_CAPACITY, flags.vial ? MAX_VIAL_CHARGES : 0, true);
  }
  if (flags.vial !== document.flags.vial || flags.charges !== document.flags.charges) {
    view.setUint16(sectors[13] + SAVE_VIAL_CHARGES, flags.vial ? flags.charges : 0, true);
  }
  if (flags.time !== document.flags.time) {
    const offset = sectors[4] + SAVE_TIME_FLAG;
    view.setUint8(offset, (view.getUint8(offset) & 0xfe) | Number(flags.time));
  }
  return result;
}

export function readGameFile(bytes, fileName) {
  if (/\.gba$/i.test(fileName)) return readRom(bytes);
  if (/\.(sav|srm)$/i.test(fileName)) return readSave(bytes);
  throw new Error('Choose a .gba ROM or a .sav or .srm in-game save.');
}

export function exportGameFile(document, items, flags, options = document.options) {
  if (!Number.isInteger(flags.charges) || flags.charges < 0 || flags.charges > MAX_VIAL_CHARGES ||
      (!flags.vial && flags.charges !== 0)) {
    throw new Error('Choose a valid Poké Vial charge count.');
  }
  return document.type === 'rom' ? writeRom(document, items, flags, options) : writeSave(document, items, flags);
}
