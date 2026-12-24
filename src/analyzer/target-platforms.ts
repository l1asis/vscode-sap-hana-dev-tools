/**
 * The target platform set (docs/specs/diagnostics/sql-intellisense.md §11): the SAP HANA platforms a workspace
 * deploys to, resolved from `hanasql.targetPlatforms`, `hanasql.analyze.targetPlatform` and workspace markers.
 * Pure TypeScript, no VS Code dependency.
 */

/** A platform of the set. `xsa` is read as `hdi`: an XS Advanced database module deploys through HDI (§11.1). */
export type PlatformId = 'xsc' | 'hdi' | 'cloud';

/** A resolved set: non-empty, without duplicates, in the order of `ALL_PLATFORMS`. */
export type TargetPlatforms = readonly PlatformId[];

/** Every platform: the fallback of §11.2 step 4, which behaves like the former `auto`. */
export const ALL_PLATFORMS: TargetPlatforms = ['xsc', 'hdi', 'cloud'];

const SETTING_VALUES: ReadonlyMap<string, PlatformId> = new Map([
  ['xsc', 'xsc'],
  ['xsa', 'hdi'],
  ['hdi', 'hdi'],
  ['cloud', 'cloud'],
]);

const ordered = (ids: Iterable<PlatformId>): PlatformId[] => {
  const seen = new Set(ids);
  return ALL_PLATFORMS.filter((p) => seen.has(p));
};

/** A `hanasql.targetPlatforms` value: the known entries in canonical order; anything else gives `[]`. */
export function readPlatformList(raw: unknown): PlatformId[] {
  if (!Array.isArray(raw)) return [];
  const ids: PlatformId[] = [];
  for (const value of raw) {
    const id = typeof value === 'string' ? SETTING_VALUES.get(value) : undefined;
    if (id) ids.push(id);
  }
  return ordered(ids);
}

/** A `hanasql.analyze.targetPlatform` value: one platform, or `[]` for `auto` and unknown values. */
export function readSinglePlatform(raw: unknown): PlatformId[] {
  const id = typeof raw === 'string' ? SETTING_VALUES.get(raw) : undefined;
  return id ? [id] : [];
}

/** Marker file names and the platforms they stand for (§11.3). */
export const PLATFORM_MARKERS: ReadonlyMap<string, readonly PlatformId[]> = new Map([
  ['.xsapp', ['xsc']],
  ['.xsaccess', ['xsc']],
  ['.hdiconfig', ['hdi', 'cloud']],
  ['mta.yaml', ['hdi', 'cloud']],
]);

/** `vscode.workspace.findFiles` pattern of the markers. */
export const PLATFORM_MARKER_GLOB = `**/{${[...PLATFORM_MARKERS.keys()].join(',')}}`;

/** Folders the marker search skips, and the most marker files it reads. */
export const PLATFORM_MARKER_EXCLUDE = '**/node_modules/**';
export const PLATFORM_MARKER_LIMIT = 200;

const markerPlatforms = (path: string): readonly PlatformId[] | undefined =>
  PLATFORM_MARKERS.get(path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1));

/** Platforms of the marker files among `paths` (paths or base names); `[]` when none is a marker. */
export function detectPlatforms(paths: readonly string[]): PlatformId[] {
  return ordered(paths.flatMap((path) => markerPlatforms(path) ?? []));
}

/** Whether the file at `path` is a marker by its name. */
export const isPlatformMarker = (path: string): boolean => markerPlatforms(path) !== undefined;

/** Whether the search of the markers skips `path`. */
export const isOutsideMarkerSearch = (path: string): boolean => path.includes('/node_modules/') || path.endsWith('/node_modules');

/** Whether one of `markers` is `path` or lies below it (`/` separated paths): VS Code reports a deleted folder alone (§11.3). */
export const hasMarkerAt = (markers: readonly string[], path: string): boolean => markers.some((m) => m === path || m.startsWith(`${path}/`));

export interface PlatformInputs {
  /** `hanasql.targetPlatforms`. */
  readonly list?: unknown;
  /** `hanasql.analyze.targetPlatform`. */
  readonly single?: unknown;
  /** Marker files found in the workspace (§11.3). */
  readonly markers?: readonly string[];
}

/** Whether the settings leave the set to the workspace markers (§11.2 steps 1 and 2 give nothing). */
export function needsMarkers(inputs: PlatformInputs): boolean {
  return readPlatformList(inputs.list).length === 0 && readSinglePlatform(inputs.single).length === 0;
}

/** §11.2: list, then single value, then markers, then every platform. */
export function resolveTargetPlatforms(inputs: PlatformInputs): TargetPlatforms {
  for (const step of [
    () => readPlatformList(inputs.list),
    () => readSinglePlatform(inputs.single),
    () => detectPlatforms(inputs.markers ?? []),
  ]) {
    const ids = step();
    if (ids.length > 0) return ids;
  }
  return ALL_PLATFORMS;
}

/** A set from options: a missing or empty set counts as every platform (§11.6). */
export function platformSet(platforms: TargetPlatforms | undefined): TargetPlatforms {
  return platforms && platforms.length > 0 ? platforms : ALL_PLATFORMS;
}

export function samePlatforms(a: TargetPlatforms, b: TargetPlatforms): boolean {
  return a.length === b.length && a.every((p, i) => p === b[i]);
}

// ---------------------------------------------------------------------------
// predicates (§11.4)
// ---------------------------------------------------------------------------

/** The set is exactly `platform`. */
export const onlyPlatform = (platforms: TargetPlatforms | undefined, platform: PlatformId): boolean => {
  const set = platformSet(platforms);
  return set.length === 1 && set[0] === platform;
};

/** `platform` is in the set. */
export const targetsPlatform = (platforms: TargetPlatforms | undefined, platform: PlatformId): boolean =>
  platformSet(platforms).includes(platform);

/** `xsc` or `hdi` is in the set. */
export const targetsOnPremise = (platforms: TargetPlatforms | undefined): boolean =>
  targetsPlatform(platforms, 'xsc') || targetsPlatform(platforms, 'hdi');

const CATALOG_TAGS: ReadonlyMap<string, PlatformId> = new Map([
  ['XSC', 'xsc'],
  ['XSA', 'hdi'],
  ['HDI', 'hdi'],
  ['CLOUD', 'cloud'],
]);

/** A catalog entry tagged `tags` (`XSC`, `XSA`, `HDI`, `CLOUD`) is documented for at least one platform of the set. */
export function availableOn(tags: readonly string[], platforms: TargetPlatforms | undefined): boolean {
  const set = platformSet(platforms);
  return tags.some((t) => {
    const id = CATALOG_TAGS.get(t);
    return id !== undefined && set.includes(id);
  });
}

/** `` `[XSC]` `[HDI]` `` for the set. */
export function platformSetBadges(platforms: TargetPlatforms | undefined): string {
  return platformSet(platforms)
    .map((p) => `\`[${p.toUpperCase()}]\``)
    .join(' ');
}

/** The hover / signature line of an entry outside the set (§11.5), or `undefined` when the entry is available. */
export function unavailableNote(tags: readonly string[], platforms: TargetPlatforms | undefined): string | undefined {
  return availableOn(tags, platforms) ? undefined : `_Not documented for the target platforms_ ${platformSetBadges(platforms)}`;
}
