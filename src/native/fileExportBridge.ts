import { Capacitor, registerPlugin } from '@capacitor/core';

export interface SavedExportResult {
  filename: string;
  savedPath: string;
  uri?: string;
  mimeType: string;
  isNative: boolean;
}

interface FileExportNativePlugin {
  saveFile(options: {
    filename: string;
    mimeType: string;
    base64Data: string;
  }): Promise<{
    ok: boolean;
    filename: string;
    savedPath: string;
    uri?: string;
    mimeType: string;
  }>;
  openFile(options: { uri: string; mimeType: string }): Promise<void>;
  shareFile(options: { uri: string; mimeType: string; title?: string }): Promise<void>;
}

const FileExportNative = registerPlugin<FileExportNativePlugin>('FileExport');

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function saveExportedFile(
  filename: string,
  mimeType: string,
  base64Data: string
): Promise<SavedExportResult> {
  // 1. Inside Android APK: save directly to real public Downloads/TMS_Ultimate folder!
  if (Capacitor.isNativePlatform()) {
    const res = await FileExportNative.saveFile({
      filename,
      mimeType,
      base64Data,
    });
    return {
      filename: res.filename || filename,
      savedPath: res.savedPath || `Downloads/TMS_Ultimate/${filename}`,
      uri: res.uri,
      mimeType,
      isNative: true,
    };
  }

  // 2. Web browser: standard Blob download
  const blob = base64ToBlob(base64Data, mimeType);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return {
    filename,
    savedPath: `Downloads/${filename}`,
    mimeType,
    isNative: false,
  };
}

export async function openSavedAndroidFile(uri: string, mimeType: string): Promise<void> {
  if (!Capacitor.isNativePlatform() || !uri) return;
  await FileExportNative.openFile({ uri, mimeType });
}

export async function shareSavedAndroidFile(
  uri: string,
  mimeType: string,
  title: string
): Promise<void> {
  if (!Capacitor.isNativePlatform() || !uri) return;
  await FileExportNative.shareFile({ uri, mimeType, title });
}
