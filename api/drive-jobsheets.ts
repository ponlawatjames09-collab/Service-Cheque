import crypto from 'crypto';

export const DEFAULT_JOBSHEET_DRIVE_FOLDER_ID = '1zxQDhrN2qLTKenqCUDVWXOsBWXOToUll';

interface VercelReq {
  method?: string;
  query?: Record<string, unknown>;
}

interface VercelRes {
  setHeader?: (name: string, value: string) => void;
  status: (code: number) => { json: (body: unknown) => void };
}

export interface DriveJobSheetFileRaw {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  viewUrl: string;
  previewUrl: string;
}

function validateFolderId(raw: unknown): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return DEFAULT_JOBSHEET_DRIVE_FOLDER_ID;
  if (!/^[a-zA-Z0-9_-]{10,80}$/.test(val)) {
    throw new Error('รหัส Google Drive Folder ID ไม่ถูกต้อง');
  }
  return val;
}

function isValidDriveId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{10,120}$/.test(id);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec) =>
      String.fromCodePoint(Number.parseInt(dec, 10))
    );
}

function toSafeDriveFile(
  id: string,
  name: string,
  modifiedTime?: string,
  size?: string
): DriveJobSheetFileRaw | null {
  const cleanId = id.trim();
  const cleanName = decodeHtmlEntities(name).trim();
  if (!isValidDriveId(cleanId) || !cleanName) return null;
  if (!cleanName.toLowerCase().endsWith('.pdf')) return null;
  return {
    id: cleanId,
    name: cleanName,
    ...(modifiedTime ? { modifiedTime } : {}),
    ...(size ? { size } : {}),
    viewUrl: `https://drive.google.com/file/d/${cleanId}/view`,
    previewUrl: `https://drive.google.com/file/d/${cleanId}/preview`,
  };
}

async function getDriveServiceAccountToken(): Promise<string | null> {
  const rawJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawJson) return null;

  let creds: { client_email?: string; private_key?: string };
  try {
    creds = JSON.parse(rawJson) as { client_email?: string; private_key?: string };
  } catch {
    return null;
  }
  if (!creds.client_email || !creds.private_key) return null;

  const now = Math.floor(Date.now() / 1000);
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimB64 = Buffer.from(
    JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/drive.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  ).toString('base64url');

  const signInput = `${headerB64}.${claimB64}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(signInput)
    .sign(creds.private_key, 'base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${signInput}.${signature}`,
    }),
    signal: AbortSignal.timeout(10000),
  });

  const data = (await res.json().catch(() => null)) as { access_token?: string } | null;
  if (!res.ok || !data?.access_token) return null;
  return data.access_token;
}

async function listViaDriveApi(
  folderId: string,
  auth: { bearerToken?: string; apiKey?: string }
): Promise<DriveJobSheetFileRaw[]> {
  const results = new Map<string, DriveJobSheetFileRaw>();
  const visitedFolders = new Set<string>();
  const folderQueue: Array<{ id: string; depth: number }> = [{ id: folderId, depth: 0 }];

  while (folderQueue.length > 0 && visitedFolders.size < 15) {
    const current = folderQueue.shift();
    if (!current || visitedFolders.has(current.id)) continue;
    visitedFolders.add(current.id);

    let pageToken = '';
    for (let page = 0; page < 10; page++) {
      const params = new URLSearchParams({
        q: `'${current.id}' in parents and trashed = false`,
        fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,size)',
        pageSize: '1000',
        includeItemsFromAllDrives: 'true',
        supportsAllDrives: 'true',
      });
      if (pageToken) params.set('pageToken', pageToken);
      if (auth.apiKey) params.set('key', auth.apiKey);

      const headers: Record<string, string> = {};
      if (auth.bearerToken) headers.Authorization = `Bearer ${auth.bearerToken}`;

      const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) {
        throw new Error(`Google Drive API error (${res.status})`);
      }

      const data = (await res.json()) as {
        nextPageToken?: string;
        files?: Array<{
          id?: string;
          name?: string;
          mimeType?: string;
          modifiedTime?: string;
          size?: string;
        }>;
      };

      for (const item of data.files ?? []) {
        if (!item.id || !item.name) continue;
        if (
          item.mimeType === 'application/vnd.google-apps.folder' &&
          current.depth < 2 &&
          isValidDriveId(item.id)
        ) {
          folderQueue.push({ id: item.id, depth: current.depth + 1 });
          continue;
        }
        if (
          item.mimeType === 'application/pdf' ||
          item.name.toLowerCase().endsWith('.pdf')
        ) {
          const safe = toSafeDriveFile(item.id, item.name, item.modifiedTime, item.size);
          if (safe) results.set(safe.id, safe);
        }
      }

      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
  }

  return Array.from(results.values());
}

async function listViaPublicEmbeddedFolder(folderId: string): Promise<DriveJobSheetFileRaw[]> {
  const results = new Map<string, DriveJobSheetFileRaw>();
  const visitedFolders = new Set<string>();
  const folderQueue: Array<{ id: string; depth: number }> = [{ id: folderId, depth: 0 }];

  while (folderQueue.length > 0 && visitedFolders.size < 12) {
    const current = folderQueue.shift();
    if (!current || visitedFolders.has(current.id)) continue;
    visitedFolders.add(current.id);

    const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(current.id)}#list`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ServiceBillingApp/1.0)',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      if (current.depth === 0) {
        throw new Error(`ไม่สามารถเปิดรายการไฟล์ Google Drive ได้ (HTTP ${res.status})`);
      }
      continue;
    }

    const html = await res.text();
    const entryRegex =
      /id="entry-([a-zA-Z0-9_-]+)"([\s\S]*?)<div class="flip-entry-title">([^<]+)<\/div>/g;

    let match: RegExpExecArray | null;
    while ((match = entryRegex.exec(html)) !== null) {
      const entryId = match[1];
      const entryChunk = match[2] ?? '';
      const rawTitle = match[3] ?? '';
      const title = decodeHtmlEntities(rawTitle).trim();

      if (
        current.depth < 2 &&
        isValidDriveId(entryId) &&
        (/drive\/folders\//i.test(entryChunk) || /embeddedfolderview\?id=/i.test(entryChunk)) &&
        !title.toLowerCase().endsWith('.pdf')
      ) {
        folderQueue.push({ id: entryId, depth: current.depth + 1 });
        continue;
      }

      const safe = toSafeDriveFile(entryId, title);
      if (safe) {
        results.set(safe.id, safe);
      }
    }
  }

  return Array.from(results.values());
}

export default async function handler(req: VercelReq, res: VercelRes) {
  res.setHeader?.('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, message: 'Method not allowed' });
  }

  let folderId = DEFAULT_JOBSHEET_DRIVE_FOLDER_ID;
  try {
    folderId = validateFolderId(req.query?.folderId);
  } catch (err) {
    return res.status(400).json({
      ok: false,
      message: err instanceof Error ? err.message : 'Folder ID ไม่ถูกต้อง',
    });
  }

  try {
    const serviceToken = await getDriveServiceAccountToken().catch(() => null);
    if (serviceToken) {
      const files = await listViaDriveApi(folderId, { bearerToken: serviceToken });
      return res.status(200).json({
        ok: true,
        source: 'drive_api_service_account',
        folderId,
        fetchedAt: new Date().toISOString(),
        count: files.length,
        files,
      });
    }

    const apiKey = process.env.GOOGLE_DRIVE_API_KEY?.trim();
    if (apiKey) {
      try {
        const files = await listViaDriveApi(folderId, { apiKey });
        return res.status(200).json({
          ok: true,
          source: 'drive_api_key',
          folderId,
          fetchedAt: new Date().toISOString(),
          count: files.length,
          files,
        });
      } catch {
        // Fall back to public embedded folder listing below
      }
    }

    const files = await listViaPublicEmbeddedFolder(folderId);
    return res.status(200).json({
      ok: true,
      source: 'public_drive_folder',
      folderId,
      fetchedAt: new Date().toISOString(),
      count: files.length,
      files,
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      folderId,
      fetchedAt: new Date().toISOString(),
      files: [],
      message:
        err instanceof Error
          ? err.message
          : 'ไม่สามารถซิงค์รายการไฟล์ PDF จาก Google Drive ได้',
    });
  }
}
