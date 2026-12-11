import type { LanguageCode } from './types';

/** 收藏句库：把常用的原文/译文对留在本机，方便复用与导出 */

export interface SavedEntry {
  id: string;
  sourceText: string;
  targetText: string;
  source: LanguageCode;
  target: LanguageCode;
  createdAt: number;
}

const STORAGE_KEY = 'utiny:translate-saved:v1';
const LIMIT = 200;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSaved(): SavedEntry[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedEntry[]).slice(0, LIMIT) : [];
  } catch {
    return [];
  }
}

export function persistSaved(entries: SavedEntry[]): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, LIMIT)));
  } catch {
    // 容量满时忽略
  }
}

export function isSaved(entries: SavedEntry[], sourceText: string, targetText: string): boolean {
  return entries.some((entry) => entry.sourceText === sourceText && entry.targetText === targetText);
}

export function removeSaved(entries: SavedEntry[], id: string): SavedEntry[] {
  return entries.filter((entry) => entry.id !== id);
}

export function toggleSaved(
  entries: SavedEntry[],
  draft: Omit<SavedEntry, 'id' | 'createdAt'>,
): SavedEntry[] {
  if (isSaved(entries, draft.sourceText, draft.targetText)) {
    return entries.filter(
      (entry) => !(entry.sourceText === draft.sourceText && entry.targetText === draft.targetText),
    );
  }
  const entry: SavedEntry = {
    ...draft,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
  };
  return [entry, ...entries].slice(0, LIMIT);
}
