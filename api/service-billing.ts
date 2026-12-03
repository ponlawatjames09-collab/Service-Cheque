import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DEFAULT_SERVICE_BILLING_SHEET_ID = '1s2VkerbQ7y0BeHBcdtzkXtsxzn-VR6ZMw2l0p9NCiP8';

// Salted scrypt hash for the system admin PIN when SERVICE_BILLING_ADMIN_PIN env is unset
const FALLBACK_PIN_SALT = '5df32287c9430dae10d5eb0aeb184275';
const FALLBACK_PIN_HASH =
  '944992b1f2d24315f76ef88d1a2e29c4ad59f76aae5b66fc5650170f1f9a2ccb5c818da0e4ff586c973ec0bdc5bd8bdd2697fc40411fbff99590dcc9fd452bbb';

const ADMIN_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const PIN_WINDOW_MS = 5 * 60 * 1000;
const PIN_MAX_ATTEMPTS = 8;

const runtimeSigningKey = crypto.randomBytes(32);
const pinFailures = new Map<string, { count: number; resetAt: number }>();

interface BillingContactOverride {
  contractNo: string;
  billingOfficer: string;
  phone: string;
  syncedToSheet: boolean;
  updatedAt: string;
}

const memoryOverrides = new Map<string, BillingContactOverride>();

const FALLBACK_MONTHLY_TABS: Array<{ name: string; gid: string }> = [
  { name: 'JAN2026', gid: '1849802068' },
  { name: 'FEB2026', gid: '94721365' },
  { name: 'MAR2026', gid: '1451920120' },
  { name: 'APR2026', gid: '1573805226' },
  { name: 'MAY2026', gid: '1297121460' },
  { name: 'JUN2026', gid: '415736045' },
  { name: 'JUL2026', gid: '1809917791' },
  { name: 'AUG2026', gid: '1345706173' },
  { name: 'SEP2026', gid: '886960971' },
  { name: 'OCT2026', gid: '1514520564' },
  { name: 'NOV2026', gid: '1460732511' },
  { name: 'DEC2026', gid: '772693289' },
];

const MONTH_INDEX: Record<string, { num: number; th: string }> = {
  JAN: { num: 1, th: 'ม.ค.' },
  FEB: { num: 2, th: 'ก.พ.' },
  MAR: { num: 3, th: 'มี.ค.' },
  APR: { num: 4, th: 'เม.ย.' },
  MAY: { num: 5, th: 'พ.ค.' },
  JUN: { num: 6, th: 'มิ.ย.' },
  JUL: { num: 7, th: 'ก.ค.' },
  AUG: { num: 8, th: 'ส.ค.' },
  SEP: { num: 9, th: 'ก.ย.' },
  OCT: { num: 10, th: 'ต.ค.' },
  NOV: { num: 11, th: 'พ.ย.' },
  DEC: { num: 12, th: 'ธ.ค.' },
};

interface VercelReq {
  method?: string;
  query?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
}

interface VercelRes {
  status: (code: number) => { json: (body: unknown) => void };
}

function getSigningKey(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return runtimeSigningKey;
}

function getClientIp(req: VercelReq): string {
  const xff = req.headers?.['x-forwarded-for'];
  const first = Array.isArray(xff) ? xff[0] : xff;
  if (typeof first === 'string' && first.trim()) {
    return first.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = pinFailures.get(ip);
  if (!entry) return false;
  if (now > entry.resetAt) {
    pinFailures.delete(ip);
    return false;
  }
  return entry.count >= PIN_MAX_ATTEMPTS;
}

function recordPinFailure(ip: string) {
  const now = Date.now();
  const entry = pinFailures.get(ip);
  if (!entry || now > entry.resetAt) {
    pinFailures.set(ip, { count: 1, resetAt: now + PIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function verifyAdminPin(candidate: string): boolean {
  const cleaned = candidate.trim();
  if (!cleaned || cleaned.length > 64) return false;

  const envPin = process.env.SERVICE_BILLING_ADMIN_PIN?.trim();
  if (envPin) {
    const a = crypto.createHash('sha256').update(cleaned).digest();
    const b = crypto.createHash('sha256').update(envPin).digest();
    return crypto.timingSafeEqual(a, b);
  }

  const derived = crypto.scryptSync(cleaned, FALLBACK_PIN_SALT, 64);
  const expected = Buffer.from(FALLBACK_PIN_HASH, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function issueAdminToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + ADMIN_TOKEN_TTL_MS;
  const payloadB64 = Buffer.from(
    JSON.stringify({ role: 'service_billing_admin', exp: expiresAt })
  ).toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64)
    .digest('base64url');
  return { token: `${payloadB64}.${sigB64}`, expiresAt };
}

function verifyAdminToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64)
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return false;
  }
  if (actualSig.length !== expectedSig.length) return false;
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return false;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return (
      payload.role === 'service_billing_admin' &&
      typeof payload.exp === 'number' &&
      payload.exp > Date.now()
    );
  } catch {
    return false;
  }
}

function getOverrideFilePath(): string {
  const baseDir = path.resolve(process.cwd(), '.data');
  const resolved = path.resolve(baseDir, 'service-billing-overrides.json');
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid override storage path');
  }
  return resolved;
}

function loadOverrides(): Map<string, BillingContactOverride> {
  const merged = new Map<string, BillingContactOverride>();
  try {
    const filePath = getOverrideFilePath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, BillingContactOverride>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === 'object') {
            merged.set(k, v);
          }
        }
      }
    }
  } catch {
    // Ignore read errors in read-only environments
  }
  for (const [k, v] of memoryOverrides.entries()) {
    merged.set(k, v);
  }
  return merged;
}

function saveOverride(key: string, value: BillingContactOverride) {
  memoryOverrides.set(key, value);
  try {
    const baseDir = path.resolve(process.cwd(), '.data');
    const filePath = getOverrideFilePath();
    if (!fs.existsSync(baseDir)) {
      fs.mkdirSync(baseDir, { recursive: true });
    }
    const current = loadOverrides();
    current.set(key, value);
    fs.writeFileSync(filePath, JSON.stringify(Object.fromEntries(current), null, 2), 'utf8');
  } catch {
    // In-memory map still preserves overrides if disk is read-only
  }
}

function getValidatedWebhookUrl(): string | null {
  const raw = process.env.SERVICE_BILLING_WEBHOOK_URL?.trim().replace(/^["']|["']$/g, '');
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'script.google.com' ||
        parsed.hostname === 'script.googleusercontent.com')
    ) {
      return parsed.toString();
    }
  } catch {
    // Invalid URL
  }
  return null;
}

async function getServiceAccountAccessToken(): Promise<string | null> {
  const rawJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawJson) return null;
  let creds: { client_email?: string; private_key?: string };
  try {
    creds = JSON.parse(rawJson) as { client_email?: string; private_key?: string };
  } catch {
    throw new Error('รูปแบบ GOOGLE_SERVICE_ACCOUNT_JSON ไม่ถูกต้อง');
  }
  if (!creds.client_email || !creds.private_key) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON ขาด client_email หรือ private_key');
  }

  const now = Math.floor(Date.now() / 1000);
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimB64 = Buffer.from(
    JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  ).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${claimB64}`);
  const sigB64 = signer.sign(creds.private_key.replace(/\\n/g, '\n'), 'base64url');
  const assertion = `${headerB64}.${claimB64}.${sigB64}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(8000),
  });
  const tokenJson = (await tokenRes.json().catch(() => null)) as {
    access_token?: string;
    error_description?: string;
  } | null;
  if (!tokenRes.ok || !tokenJson?.access_token) {
    throw new Error(tokenJson?.error_description || 'ไม่สามารถขอสิทธิ์ Google Service Account ได้');
  }
  return tokenJson.access_token;
}

function getValidatedSheetId(rawParam?: unknown): string {
  const candidate =
    typeof rawParam === 'string' && rawParam.trim()
      ? rawParam.trim()
      : DEFAULT_SERVICE_BILLING_SHEET_ID;
  if (/^[a-zA-Z0-9_-]{20,80}$/.test(candidate)) {
    return candidate;
  }
  return DEFAULT_SERVICE_BILLING_SHEET_ID;
}

function parseMonthTabMeta(monthTab: string): { monthLabelTh: string; monthOrder: number } {
  const m = /^([A-Za-z]{3})(\d{4})$/.exec(monthTab.trim());
  if (!m) return { monthLabelTh: monthTab, monthOrder: 0 };
  const code = m[1].toUpperCase();
  const year = Number(m[2]);
  const info = MONTH_INDEX[code];
  if (!info) return { monthLabelTh: monthTab, monthOrder: year * 100 };
  return {
    monthLabelTh: `${info.th} ${year}`,
    monthOrder: year * 100 + info.num,
  };
}

function parseCsvRows(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"' && cleaned[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && cleaned[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function normalizeBillingStatus(raw: string): 'วางบิลเรียบร้อยแล้ว' | 'ยังไม่ได้วางบิล' | 'ยังไม่ระบุ' {
  const s = raw.trim();
  if (s === 'วางบิลเรียบร้อยแล้ว') return 'วางบิลเรียบร้อยแล้ว';
  if (s === 'ยังไม่ได้วางบิล') return 'ยังไม่ได้วางบิล';
  return 'ยังไม่ระบุ';
}

function parseTabRecords(
  monthTab: string,
  csvText: string,
  overrides: Map<string, BillingContactOverride>
) {
  const matrix = parseCsvRows(csvText);
  if (matrix.length <= 1) return [];

  const { monthLabelTh, monthOrder } = parseMonthTabMeta(monthTab);
  const records = [];

  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i] ?? [];
    const rowNumber = i + 1;
    const jobNumber = (r[0] ?? '').trim();
    const callDate = (r[1] ?? '').trim();
    const jobType = (r[4] ?? '').trim();
    const hospitalName = (r[5] ?? '').trim();
    const serialNumber = (r[8] ?? '').trim();
    const engineerName = (r[16] ?? '').trim();
    const warrantyStatus = (r[18] ?? '').trim();
    const revenueNum = Number((r[21] ?? '').trim().replace(/,/g, ''));
    const revenue = Number.isFinite(revenueNum) ? revenueNum : 0;
    const rawBillingStatus = (r[30] ?? '').trim();
    const billingStatus = normalizeBillingStatus(rawBillingStatus);
    const invoice = (r[44] ?? '').trim();

    const override = overrides.get(`${monthTab.toUpperCase()}:${rowNumber}`);
    const contractNo = override ? override.contractNo : (r[45] ?? '').trim();
    const billingOfficer = override ? override.billingOfficer : (r[46] ?? '').trim();
    const phone = override ? override.phone : (r[47] ?? '').trim();

    const isPlaceholderHosp = !hospitalName || hospitalName === '-- Select --';
    if (
      isPlaceholderHosp &&
      !serialNumber &&
      revenue === 0 &&
      !invoice &&
      billingStatus === 'ยังไม่ระบุ' &&
      !contractNo &&
      !billingOfficer &&
      !phone
    ) {
      continue;
    }

    records.push({
      id: `${monthTab}-r${rowNumber}-${jobNumber || 'nojob'}`,
      monthTab,
      monthLabelTh,
      monthOrder,
      rowNumber,
      jobNumber: jobNumber || '-',
      callDate: callDate || '-',
      jobType: jobType === '-- Select --' ? '' : jobType,
      hospitalName: isPlaceholderHosp ? 'ไม่ระบุชื่อโรงพยาบาล' : hospitalName,
      serialNumber: serialNumber || '-',
      engineerName: engineerName || '-',
      warrantyStatus: warrantyStatus || '-',
      revenue,
      billingStatus,
      rawBillingStatus: rawBillingStatus === '-- Select --' ? '' : rawBillingStatus,
      invoice,
      contractNo,
      billingOfficer,
      phone,
    });
  }

  return records;
}

async function discoverMonthlyTabs(sheetId: string): Promise<Array<{ name: string; gid: string }>> {
  try {
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview`, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return FALLBACK_MONTHLY_TABS;
    const html = await res.text();
    const found: Array<{ name: string; gid: string }> = [];
    const re = /items\.push\(\{name:\s*"([^"]+)",\s*pageUrl:[^,]+,\s*gid:\s*"([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const name = m[1].trim();
      const gid = m[2].trim();
      if (/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\d{4}$/i.test(name)) {
        found.push({ name: name.toUpperCase(), gid });
      }
    }
    return found.length > 0 ? found : FALLBACK_MONTHLY_TABS;
  } catch {
    return FALLBACK_MONTHLY_TABS;
  }
}

function sanitizeCellInput(value: unknown, maxLength = 200): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLength);
}

function getBearerToken(req: VercelReq): string | null {
  const raw = req.headers?.authorization ?? req.headers?.Authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

function parseBodyObject(rawBody: unknown): Record<string, unknown> {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method === 'POST') {
    const body = parseBodyObject(req.body);
    if (body.action !== 'verify_pin') {
      return res.status(400).json({ ok: false, message: 'คำสั่งไม่ถูกต้อง' });
    }

    const clientIp = getClientIp(req);
    if (isRateLimited(clientIp)) {
      return res.status(429).json({
        ok: false,
        message: 'กรอกรหัส PIN ผิดเกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
      });
    }

    const pin = typeof body.pin === 'string' ? body.pin : '';
    if (!verifyAdminPin(pin)) {
      recordPinFailure(clientIp);
      return res.status(401).json({
        ok: false,
        message: 'รหัส PIN ไม่ถูกต้อง กรุณาตรวจสอบและลองใหม่อีกครั้ง',
      });
    }

    pinFailures.delete(clientIp);
    const { token, expiresAt } = issueAdminToken();
    return res.status(200).json({ ok: true, token, expiresAt });
  }

  if (req.method === 'PATCH') {
    try {
      const token = getBearerToken(req);
      if (!token || !verifyAdminToken(token)) {
        return res.status(401).json({
          ok: false,
          authExpired: true,
          message: 'กรุณายืนยันรหัส PIN ผู้ดูแลระบบก่อนแก้ไขและบันทึกข้อมูล',
        });
      }

      const body = parseBodyObject(req.body);
      const sheetId = getValidatedSheetId(body.sheetId);
      const rawMonthTab = typeof body.monthTab === 'string' ? body.monthTab.trim().toUpperCase() : '';
      if (!/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\d{4}$/.test(rawMonthTab)) {
        return res.status(400).json({ ok: false, message: 'ชื่อแท็บเดือนไม่ถูกต้อง' });
      }

      const rowNumber = Number(body.rowNumber);
      if (!Number.isInteger(rowNumber) || rowNumber < 2 || rowNumber > 100000) {
        return res.status(400).json({ ok: false, message: 'หมายเลขแถวในชีตไม่ถูกต้อง' });
      }

      const contractNo = sanitizeCellInput(body.contractNo);
      const billingOfficer = sanitizeCellInput(body.billingOfficer);
      const phone = sanitizeCellInput(body.phone);
      const range = `${rawMonthTab}!AT${rowNumber}:AV${rowNumber}`;

      let syncedToSheet = false;
      const webhookUrl = getValidatedWebhookUrl();

      if (webhookUrl) {
        const hookRes = await fetch(webhookUrl, {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_billing_contact',
            sheetId,
            monthTab: rawMonthTab,
            rowNumber,
            contractNo,
            billingOfficer,
            phone,
          }),
          signal: AbortSignal.timeout(10000),
        });

        const hookText = await hookRes.text();
        if (hookText.trim().startsWith('<')) {
          return res.status(502).json({
            ok: false,
            message:
              'Google Apps Script ส่งคืนหน้า HTML กรุณาตรวจสอบสิทธิ์ Deploy Web App เป็น "Anyone"',
          });
        }
        let hookJson: { ok?: boolean; message?: string; error?: string } | null = null;
        try {
          hookJson = JSON.parse(hookText) as { ok?: boolean; message?: string; error?: string };
        } catch {
          hookJson = null;
        }
        if (!hookRes.ok || !hookJson?.ok) {
          return res.status(502).json({
            ok: false,
            message:
              hookJson?.message ||
              hookJson?.error ||
              'ไม่สามารถอัปเดตข้อมูลไปยัง Google Apps Script ของชีตได้',
          });
        }
        syncedToSheet = true;
      } else {
        const saToken = await getServiceAccountAccessToken();
        if (saToken) {
          const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            sheetId
          )}/values/${encodeURIComponent(range)}?valueInputOption=RAW`;

          const sheetsRes = await fetch(apiUrl, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${saToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              range,
              majorDimension: 'ROWS',
              values: [[contractNo, billingOfficer, phone]],
            }),
            signal: AbortSignal.timeout(10000),
          });

          const sheetsJson = (await sheetsRes.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;

          if (!sheetsRes.ok) {
            return res.status(502).json({
              ok: false,
              message:
                sheetsJson?.error?.message ||
                'ไม่สามารถบันทึกข้อมูลลง Google Sheet ผ่าน Service Account ได้',
            });
          }
          syncedToSheet = true;
        }
      }

      saveOverride(`${rawMonthTab}:${rowNumber}`, {
        contractNo,
        billingOfficer,
        phone,
        syncedToSheet,
        updatedAt: new Date().toISOString(),
      });

      return res.status(200).json({
        ok: true,
        sheetId,
        monthTab: rawMonthTab,
        rowNumber,
        updatedRange: range,
        contractNo,
        billingOfficer,
        phone,
        syncedToSheet,
        message: syncedToSheet
          ? `บันทึกข้อมูลลง Google Sheet (${range}) เรียบร้อยแล้ว`
          : `บันทึกข้อมูลลงระบบแล้ว (${range}) — รอตั้งค่า SERVICE_BILLING_WEBHOOK_URL เพื่อซิงค์ตรงเข้า Google Sheet`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึกข้อมูล';
      return res.status(500).json({ ok: false, message: msg });
    }
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, message: 'Method not allowed' });
  }

  try {
    const sheetId = getValidatedSheetId(req.query?.sheetId);
    const tabs = await discoverMonthlyTabs(sheetId);
    const overrides = loadOverrides();

    const tabResults = await Promise.all(
      tabs.map(async (tab) => {
        const meta = parseMonthTabMeta(tab.name);
        try {
          const url = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${encodeURIComponent(
            tab.gid
          )}`;
          const csvRes = await fetch(url, {
            method: 'GET',
            redirect: 'follow',
            signal: AbortSignal.timeout(9000),
          });
          if (!csvRes.ok) {
            return { tab, meta, records: [] };
          }
          const csvText = await csvRes.text();
          if (csvText.trim().startsWith('<')) {
            return { tab, meta, records: [] };
          }
          const records = parseTabRecords(tab.name, csvText, overrides);
          return { tab, meta, records };
        } catch {
          return { tab, meta, records: [] };
        }
      })
    );

    const months = tabResults.map(({ tab, meta, records }) => ({
      monthTab: tab.name,
      monthLabelTh: meta.monthLabelTh,
      monthOrder: meta.monthOrder,
      gid: tab.gid,
      rowCount: records.length,
    }));

    const allRecords = tabResults.flatMap((t) => t.records);

    if (allRecords.length === 0) {
      return res.status(502).json({
        ok: false,
        message: 'ไม่สามารถดึงข้อมูลจาก Google Sheet งานวางบิลฝ่าย Service ได้ในขณะนี้',
      });
    }

    return res.status(200).json({
      ok: true,
      source: 'live_google_sheet',
      sheetId,
      fetchedAt: new Date().toISOString(),
      months,
      records: allRecords,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อ Google Sheet';
    return res.status(500).json({ ok: false, message: msg });
  }
}
