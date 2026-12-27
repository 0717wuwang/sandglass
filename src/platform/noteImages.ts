import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../data/repository';

export async function saveNoteImage(file: File) {
  if (!isTauriRuntime()) throw 'desktop';
  if (file.size > 16 * 1024 * 1024) throw 'tooLarge';
  return invoke<string>('save_note_image', await file.arrayBuffer());
}

export async function readNoteImage(hash: string) {
  if (!isTauriRuntime()) throw 'desktop';
  const bytes = await invoke<ArrayBuffer>('read_note_image', { hash });
  const first = new Uint8Array(bytes)[0];
  const type = first === 0x89 ? 'image/png' : first === 0xff ? 'image/jpeg' : 'image/webp';
  return new Blob([bytes], { type });
}
