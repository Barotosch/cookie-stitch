// Storage preparation only. Neither the workspace nor ProjectStore calls this codec.
import {Progress} from './progress.mjs?v=0.5.1';
import {validateAchievements} from './achievements.mjs?v=0.5.1';
import {AppError} from './i18n.mjs?v=0.5.1';

// CSP, storage revision, uint32 big-endian metadata length, UTF-8 metadata,
// one byte per cell in row order, then SHA-256 binding the payload to the chart.
const signature = [0x43, 0x53, 0x50, 1];
const headerBytes = 8, digestBytes = 32;
// Covers the maximum 10,000 backstitch IDs even with fractional endpoints.
const maxMetadataBytes = 2 * 1024 * 1024;
const stateKeys = [null, 'planned', 'done', 'parked', 'review'];
const invalid = () => new AppError('invalidProgress');

function checkDimensions({width, height, cells}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width * height > 1_000_000 || width * height !== cells.length) throw invalid();
}

// Bind addresses to their actual colours and line geometry, even if a chart
// was re-extracted from the same PDF. Names and image encodings may change.
// The caller supplies the validated installed pattern, just as for Progress.
async function checksum(payload, progress) {
  const {cells, palette} = progress.pattern;
  const chart = new TextEncoder().encode(JSON.stringify([
    palette.map(colour => colour.dmc),
    [...progress.segmentIndices.keys()].sort()
  ]));
  const input = new Uint8Array(payload.length + cells.length + chart.length);
  input.set(payload);
  for (let i = 0; i < cells.length; i++) input[payload.length + i] = cells[i] ?? 255;
  input.set(chart, payload.length + cells.length);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
}

// Preserve the source backup version. In particular, omitted outlines in v1–4
// leave an existing project's work untouched, unlike explicit empty v5 lists.
function metadata(pattern, backup, {incoming, view}) {
  const {version, patternId, sourceHash, savedAt} = backup;
  const data = {app: 'stichzeit', version, patternId, sourceHash};
  if (typeof savedAt === 'string' && savedAt.length <= 40) data.savedAt = savedAt;
  if (typeof backup.localProject === 'boolean') data.localProject = backup.localProject;
  if (version >= 3) data.achievements = incoming;
  if (version === 5) {
    // IDs and colour numbers remain stable if the template reorders its lines.
    data.backstitchDone = backup.backstitchDone;
    data.backstitchStrands = backup.backstitchStrands;
  }
  data.view = view;
  return JSON.stringify({width: pattern.width, height: pattern.height, data});
}

// The JSON reader tolerates fields introduced after a file's stated version.
// A migration may never report success after silently discarding that work.
function checkLegacyFields(backup) {
  const absentOrEmpty = list => list === undefined || (Array.isArray(list) && list.length === 0);
  if (backup.version < 2 && !absentOrEmpty(backup.parked)) throw invalid();
  if (backup.version < 3 && backup.achievements !== undefined) {
    const a = validateAchievements(backup.achievements);
    if (a.unlocked.length || a.parkEvents || a.seenColors.length || a.discovered) throw invalid();
  }
  if (backup.version < 4 && !absentOrEmpty(backup.review)) throw invalid();
  if (backup.version < 5 && (!absentOrEmpty(backup.backstitchDone) ||
      !absentOrEmpty(backup.backstitchStrands))) throw invalid();
}

export async function packProgress(pattern, backup) {
  checkDimensions(pattern);
  const progress = new Progress(pattern);
  const decoded = progress.decode(backup);
  checkLegacyFields(backup);
  const meta = new TextEncoder().encode(metadata(pattern, backup, decoded));
  if (meta.length > maxMetadataBytes) throw invalid();
  const start = headerBytes + meta.length;
  const end = start + pattern.cells.length;
  const bytes = new Uint8Array(end + digestBytes);
  bytes.set(signature);
  new DataView(bytes.buffer).setUint32(4, meta.length);
  bytes.set(meta, headerBytes);
  bytes.set(decoded.next.subarray(0, pattern.cells.length), start);
  bytes.set(await checksum(bytes.subarray(0, end), progress), end);
  return bytes;
}

export async function unpackProgress(pattern, record) {
  checkDimensions(pattern);
  const fixedBytes = headerBytes + pattern.cells.length + digestBytes;
  if (!(record instanceof Uint8Array) || record.length <= fixedBytes ||
      record.length > fixedBytes + maxMetadataBytes) throw invalid();

  // Own the exact range throughout asynchronous verification, even for a view
  // into a larger buffer. A checksum detects accidental damage, not authorship.
  const bytes = new Uint8Array(record);
  const length = new DataView(bytes.buffer).getUint32(4);
  if (signature.some((byte, i) => bytes[i] !== byte) || length !== bytes.length - fixedBytes) throw invalid();
  const end = bytes.length - digestBytes;
  const progress = new Progress(pattern);
  const digest = await checksum(bytes.subarray(0, end), progress);
  if (digest.some((byte, i) => bytes[end + i] !== byte)) throw invalid();

  const start = headerBytes + length;
  let json, header;
  try {
    json = new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(headerBytes, start));
    header = JSON.parse(json);
  } catch { throw invalid(); }
  if (header?.width !== pattern.width || header.height !== pattern.height ||
      header.data?.app !== 'stichzeit') throw invalid();

  const backup = header.data;
  backup.planned = [];
  backup.done = [];
  if (backup.version >= 2) backup.parked = [];
  if (backup.version >= 4) backup.review = [];
  for (let i = 0; i < pattern.cells.length; i++) {
    const value = bytes[start + i];
    if (value === 0) continue;
    const field = stateKeys[value];
    if (!field || !Array.isArray(backup[field])) throw invalid();
    backup[field].push(i);
  }
  // Apply the same identity, fabric, achievement and outline checks as JSON
  // imports. Reject unexpected or noncanonical internal metadata.
  const decoded = progress.decode(backup);
  if (metadata(pattern, backup, decoded) !== json) throw invalid();
  return backup;
}
