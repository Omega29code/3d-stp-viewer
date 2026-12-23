import type {
  FaceMeasureResponse,
  FaceNormalResponse,
  FaceRef,
  LocalFileInfo,
  ModelLoadResponse,
  PartOverride,
  PartTransform,
} from '../types/cad';

export function b64ToUint8(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const binStr = atob(b64);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

export function b64ToFloat32(b64: string): Float32Array {
  if (!b64) return new Float32Array(0);
  const bytes = b64ToUint8(b64);
  return new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
}

export function b64ToUint32(b64: string): Uint32Array {
  if (!b64) return new Uint8Array(0) as unknown as Uint32Array;
  const bytes = b64ToUint8(b64);
  return new Uint32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
}

export function b64ToInt32(b64: string): Int32Array {
  if (!b64) return new Int32Array(0);
  const bytes = b64ToUint8(b64);
  return new Int32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
}

async function handleError(res: Response, fallback: string): Promise<never> {
  let msg = fallback;
  try {
    const data = await res.json();
    if (data && (data.detail || data.message || data.error)) {
      msg = String(data.detail || data.message || data.error);
    }
  } catch {
    try {
      const txt = await res.text();
      if (txt) msg = txt;
    } catch {
      // ignore
    }
  }
  throw new Error(msg);
}

export async function checkHealth(): Promise<boolean> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return false;
    const data = await res.json();
    return data?.status === 'ok';
  } catch {
    return false;
  }
}

export async function listLocalFiles(): Promise<LocalFileInfo[]> {
  const res = await fetch('/api/models/local-files');
  if (!res.ok) await handleError(res, '無法讀取本地模型清單');
  const data = await res.json();
  return Array.isArray(data?.files) ? data.files : [];
}

export async function loadSampleModel(filename?: string): Promise<ModelLoadResponse> {
  const qs = filename ? `?filename=${encodeURIComponent(filename)}` : '';
  const res = await fetch(`/api/models/load-sample${qs}`, { method: 'POST' });
  if (!res.ok) await handleError(res, '載入範本模型失敗');
  return res.json();
}

export async function uploadModelFile(file: File): Promise<ModelLoadResponse> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/models/upload', { method: 'POST', body: form });
  if (!res.ok) await handleError(res, '上傳 STEP 模型失敗');
  return res.json();
}

export async function measureFaces(
  modelId: string,
  faceA: FaceRef,
  faceB: FaceRef
): Promise<FaceMeasureResponse> {
  const res = await fetch(`/api/models/${encodeURIComponent(modelId)}/measure/faces`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ face_a: faceA, face_b: faceB }),
  });
  if (!res.ok) await handleError(res, '面到面距離計算失敗');
  return res.json();
}

export async function fetchFaceNormal(
  modelId: string,
  partId: string,
  faceId: number,
  transform: PartTransform
): Promise<FaceNormalResponse> {
  const res = await fetch(`/api/models/${encodeURIComponent(modelId)}/face-normal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ part_id: partId, face_id: faceId, transform }),
  });
  if (!res.ok) await handleError(res, '無法取得選定面法向量');
  return res.json();
}

export async function exportBomExcel(
  modelId: string,
  overrides: PartOverride[]
): Promise<Blob> {
  const res = await fetch(`/api/models/${encodeURIComponent(modelId)}/export/bom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ overrides }),
  });
  if (!res.ok) await handleError(res, '匯出 BOM Excel 失敗');
  return res.blob();
}

export async function exportModifiedStep(
  modelId: string,
  overrides: PartOverride[],
  includeHidden: boolean
): Promise<Blob> {
  const res = await fetch(`/api/models/${encodeURIComponent(modelId)}/export/step`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ overrides, include_hidden: includeHidden }),
  });
  if (!res.ok) await handleError(res, '匯出修改後 STP 失敗');
  return res.blob();
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const pywebviewApi = (
    window as unknown as {
      pywebview?: {
        api?: {
          save_base64_file?: (name: string, dataB64: string) => Promise<{ saved?: boolean; path?: string }>;
        };
      };
    }
  ).pywebview?.api;

  if (pywebviewApi && typeof pywebviewApi.save_base64_file === 'function') {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const b64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      void pywebviewApi.save_base64_file?.(filename, b64);
    };
    reader.readAsDataURL(blob);
    return;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
