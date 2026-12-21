export class ApiError extends Error {
  readonly status: number;
  readonly isNetworkError: boolean;
  readonly isAuthError: boolean;

  constructor(
    message: string,
    options: { status?: number; isNetworkError?: boolean } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.isNetworkError = Boolean(options.isNetworkError);
    this.isAuthError = this.status === 401;
  }
}

export interface AuthResponse {
  token: string;
  kdf_salt: string;
}

export interface RemoteNoteDto {
  id: string;
  ciphertext: string;
  iv: string;
  updated_at: number;
  deleted: boolean;
}

export interface SyncPullResponse {
  notes: RemoteNoteDto[];
  server_time: number;
}

export interface SyncPushPayloadItem {
  id: string;
  ciphertext: string;
  iv: string;
  updated_at: number;
  deleted: 0 | 1;
}

export interface SyncPushResponse {
  ok: boolean;
  server_time: number;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError('Server nie je dostupný (offline režim)', {
      status: 0,
      isNetworkError: true
    });
  }

  const rawText = await response.text();
  let data: unknown = null;
  let parseError = false;
  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText);
    } catch {
      parseError = true;
    }
  }

  if (!response.ok) {
    const serverMsg =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : rawText.trim()
          ? `Chyba servera (HTTP ${response.status}): ${rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)}`
          : `Chyba servera (HTTP ${response.status})`;
    throw new ApiError(serverMsg, { status: response.status });
  }

  if (parseError || data === null || typeof data !== 'object') {
    const snippet = rawText
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
    throw new ApiError(
      snippet
        ? `Server nevrátil platný JSON (HTTP ${response.status}): ${snippet}`
        : `Server vrátil prázdnu odpoveď (HTTP ${response.status}). Skontroluj adresu API alebo PHP logy.`,
      { status: response.status }
    );
  }

  return data as T;
}

export async function apiRegister(
  baseUrl: string,
  params: {
    username: string;
    password: string;
    kdf_salt: string;
    invite_code: string;
  }
): Promise<AuthResponse> {
  const url = `${normalizeBaseUrl(baseUrl)}/register.php`;
  const res = await requestJson<Partial<AuthResponse>>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  if (!res.token || !res.kdf_salt) {
    throw new ApiError('Server nevrátil prihlasovací token ani kdf_salt.');
  }
  return { token: res.token, kdf_salt: res.kdf_salt };
}

export async function apiLogin(
  baseUrl: string,
  params: {
    username: string;
    password: string;
  }
): Promise<AuthResponse> {
  const url = `${normalizeBaseUrl(baseUrl)}/login.php`;
  const res = await requestJson<Partial<AuthResponse>>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  if (!res.token || !res.kdf_salt) {
    throw new ApiError('Server nevrátil prihlasovací token ani kdf_salt.');
  }
  return { token: res.token, kdf_salt: res.kdf_salt };
}

export async function apiSyncPull(
  baseUrl: string,
  token: string,
  sinceMs: number
): Promise<SyncPullResponse> {
  const safeSince = Math.max(0, Math.floor(sinceMs));
  const url = `${normalizeBaseUrl(baseUrl)}/sync.php?since=${safeSince}`;
  const raw = await requestJson<{
    notes?: Array<{
      id: string;
      ciphertext: string;
      iv: string;
      updated_at: number | string;
      deleted: number | string | boolean;
    }>;
    server_time?: number | string;
  }>(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  const notes: RemoteNoteDto[] = (raw.notes ?? []).map((n) => ({
    id: String(n.id),
    ciphertext: String(n.ciphertext),
    iv: String(n.iv),
    updated_at: Number(n.updated_at),
    deleted: Boolean(Number(n.deleted))
  }));

  return {
    notes,
    server_time: Number(raw.server_time ?? Date.now())
  };
}

export async function apiSyncPush(
  baseUrl: string,
  token: string,
  notes: SyncPushPayloadItem[]
): Promise<SyncPushResponse> {
  const url = `${normalizeBaseUrl(baseUrl)}/sync.php`;
  const raw = await requestJson<{ ok?: boolean; server_time?: number | string }>(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ notes })
  });

  return {
    ok: Boolean(raw.ok),
    server_time: Number(raw.server_time ?? Date.now())
  };
}

// ============================================================
// Attachment chunks (blob.php)
// ============================================================

async function requestRaw(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError('Server nie je dostupný (offline režim)', {
      status: 0,
      isNetworkError: true
    });
  }
  if (!response.ok) {
    const rawText = await response.text().catch(() => '');
    let msg = '';
    try {
      const data = JSON.parse(rawText);
      if (data && typeof data.error === 'string') msg = data.error;
    } catch {
      // not JSON
    }
    if (!msg && response.status === 404 && !rawText.includes('{')) {
      msg = 'Server nepozná prílohy (chýba blob.php) – aktualizuj server.';
    }
    throw new ApiError(msg || `Chyba servera pri prílohe (HTTP ${response.status})`, {
      status: response.status
    });
  }
  return response;
}

export async function apiBlobUpload(
  baseUrl: string,
  token: string,
  blobId: string,
  idx: number,
  total: number,
  data: ArrayBuffer
): Promise<void> {
  const url =
    `${normalizeBaseUrl(baseUrl)}/blob.php?id=${encodeURIComponent(blobId)}` +
    `&idx=${idx}&total=${total}`;
  await requestRaw(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      Authorization: `Bearer ${token}`
    },
    body: data
  });
}

export async function apiBlobDownload(
  baseUrl: string,
  token: string,
  blobId: string,
  idx: number
): Promise<ArrayBuffer> {
  const url = `${normalizeBaseUrl(baseUrl)}/blob.php?id=${encodeURIComponent(blobId)}&idx=${idx}`;
  const res = await requestRaw(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
  return res.arrayBuffer();
}

export async function apiBlobDelete(
  baseUrl: string,
  token: string,
  blobIds: string[]
): Promise<void> {
  const url = `${normalizeBaseUrl(baseUrl)}/blob.php?action=delete`;
  await requestJson<{ ok?: boolean }>(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ ids: blobIds })
  });
}
