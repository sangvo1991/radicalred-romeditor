import { readGameFile } from './codec.mjs?v=rom-options';
import { cacheBundledRom, readCachedBundle } from './file-cache.mjs?v=lazy-rom';

export const BUNDLED_ROM_VERSION = 'rom-options';

// The bundled ROM's decoded settings let the workspace open before any ROM bytes are fetched.
export const BUNDLED_ROM = {
  type: 'rom', name: 'Radical Red 4.1.gba', bundled: true,
  items: [{ id: 13, quantity: 1 }],
  flags: { vial: false, time: false, charges: 0 },
  options: { tms: true, berries: true, expShareOff: true }
};

let pendingRom;

function bundleURL(extension) {
  const url = new URL('./data/radical-red-4.1.gba' + extension, import.meta.url);
  url.searchParams.set('v', BUNDLED_ROM_VERSION);
  return url;
}

async function parseRom(data) {
  return readGameFile(new Uint8Array(await data.arrayBuffer()), BUNDLED_ROM.name);
}

async function downloadRom() {
  if (typeof DecompressionStream === 'function') {
    try {
      const response = await fetch(bundleURL('.gz'));
      if (response.ok && response.body) {
        const expanded = new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
        return await parseRom(expanded);
      }
    } catch {
      // Keep the uncompressed URL available when gzip loading is unsupported or fails.
    }
  }

  const response = await fetch(bundleURL('')).catch(() => null);
  if (!response?.ok) throw new Error('The bundled ROM could not download. Try again or open your own file.');
  return parseRom(response);
}

async function prepareBundledRom() {
  const cached = await readCachedBundle(BUNDLED_ROM_VERSION).catch(() => null);
  if (cached) {
    try {
      const rom = await parseRom(cached.data);
      if (cached.legacy) await cacheBundledRom(BUNDLED_ROM_VERSION, rom.bytes).catch(() => {});
      return rom;
    } catch {
      // Recover from a cached file that no longer parses by fetching a fresh copy.
    }
  }

  const rom = await downloadRom();
  await cacheBundledRom(BUNDLED_ROM_VERSION, rom.bytes).catch(() => {});
  return rom;
}

export function loadBundledRom() {
  pendingRom ??= prepareBundledRom().catch(error => {
    pendingRom = undefined;
    throw error;
  });
  return pendingRom;
}
