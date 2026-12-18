import {
  Node3D,
  Prop,
  resolveSceneTimeRange,
  type SceneTimeRange,
} from 'bebou-motion';

export function formatTime(seconds: number): string {
  const s = Math.max(0, seconds);
  return `${s.toFixed(2)}s`;
}

export function formatRangeSeconds(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0';
  return String(Number(Math.max(0, seconds).toFixed(3)));
}

export type ParsedStudioTimeRange =
  | ({ ok: true } & SceneTimeRange)
  | { ok: false; error: string };

export function parseStudioTimeRange(
  duration: number,
  fromInput: string,
  toInput: string
): ParsedStudioTimeRange {
  const fromTrimmed = fromInput.trim();
  const toTrimmed = toInput.trim();

  const rawFrom = fromTrimmed.length === 0 ? undefined : Number(fromTrimmed);
  if (rawFrom !== undefined && !Number.isFinite(rawFrom)) {
    return { ok: false, error: 'From must be a finite number of seconds.' };
  }

  const rawTo = toTrimmed.length === 0 ? undefined : Number(toTrimmed);
  if (rawTo !== undefined && !Number.isFinite(rawTo)) {
    return { ok: false, error: 'To must be a finite number of seconds.' };
  }

  try {
    return { ok: true, ...resolveSceneTimeRange(duration, rawFrom, rawTo) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid time range.',
    };
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface InspectedNodeHandle {
  kind: 'node';
  key: string;
  node: Node3D;
}

export interface InspectedNumberPropHandle {
  kind: 'numberProp';
  key: string;
  prop: Prop<number>;
}

export type InspectedHandle = InspectedNodeHandle | InspectedNumberPropHandle;

/**
 * Extracts live-mutable `Node3D` and numeric `Prop<number>` handles returned by a v2 scene.
 */
export function extractLiveHandles(handles: Record<string, unknown> | null | undefined): InspectedHandle[] {
  if (!handles || typeof handles !== 'object') return [];
  const result: InspectedHandle[] = [];
  for (const [key, value] of Object.entries(handles)) {
    if (value instanceof Node3D) {
      result.push({ kind: 'node', key, node: value });
    } else if (value instanceof Prop && value.kind === 'number') {
      result.push({ kind: 'numberProp', key, prop: value as Prop<number> });
    }
  }
  return result;
}
