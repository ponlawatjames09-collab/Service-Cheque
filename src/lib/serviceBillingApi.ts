import {
  DriveJobSheetFile,
  JOBSHEET_DRIVE_FOLDER_ID,
  parseMonthTabMeta,
  parseServiceBillingCsvTab,
  SERVICE_BILLING_SHEET_ID,
  ServiceBillingDataset,
} from '../types/serviceBilling';

const FALLBACK_JAN_SNAPSHOT_URL = '/assets/aistudio/_FR-SV-04__Rev_0ee3f407.00';

export interface DriveJobSheetsResponse {
  folderId: string;
  fetchedAt: string;
  files: DriveJobSheetFile[];
}

export async function fetchDriveJobSheetPdfs(): Promise<DriveJobSheetsResponse> {
  const res = await fetch(
    `/api/drive-jobsheets?folderId=${encodeURIComponent(JOBSHEET_DRIVE_FOLDER_ID)}&_t=${Date.now()}`,
    { cache: 'no-store' }
  );
  const rawText = await res.text();
  if (!res.ok || !rawText.trim()) {
    throw new Error('ไม่สามารถซิงค์รายการไฟล์ PDF จาก Google Drive ได้');
  }
  const data = JSON.parse(rawText) as {
    ok?: boolean;
    folderId?: string;
    fetchedAt?: string;
    files?: DriveJobSheetFile[];
    message?: string;
  };
  if (!data.ok || !Array.isArray(data.files)) {
    throw new Error(data.message || 'ไม่สามารถอ่านรายการไฟล์ PDF จาก Google Drive ได้');
  }
  return {
    folderId: data.folderId || JOBSHEET_DRIVE_FOLDER_ID,
    fetchedAt: data.fetchedAt || new Date().toISOString(),
    files: data.files,
  };
}

export async function fetchServiceBillingDataset(): Promise<ServiceBillingDataset> {
  try {
    const res = await fetch(
      `/api/service-billing?sheetId=${encodeURIComponent(SERVICE_BILLING_SHEET_ID)}&_t=${Date.now()}`
    );
    const rawText = await res.text();
    if (res.ok && rawText.trim()) {
      const data = JSON.parse(rawText) as {
        ok?: boolean;
        source?: 'live_google_sheet';
        sheetId?: string;
        fetchedAt?: string;
        months?: ServiceBillingDataset['months'];
        records?: ServiceBillingDataset['records'];
        message?: string;
      };
      if (data.ok && Array.isArray(data.records) && data.records.length > 0) {
        return {
          source: 'live_google_sheet',
          sheetId: data.sheetId || SERVICE_BILLING_SHEET_ID,
          fetchedAt: data.fetchedAt || new Date().toISOString(),
          months: data.months ?? [],
          records: data.records,
        };
      }
    }
  } catch {
    // Fall through to local JAN2026 snapshot if offline
  }

  const snapRes = await fetch(FALLBACK_JAN_SNAPSHOT_URL);
  if (!snapRes.ok) {
    throw new Error('ไม่สามารถโหลดข้อมูลงานวางบิลฝ่าย Service ได้');
  }
  const csvText = await snapRes.text();
  const records = parseServiceBillingCsvTab('JAN2026', csvText);
  const meta = parseMonthTabMeta('JAN2026');
  return {
    source: 'snapshot_fallback',
    sheetId: SERVICE_BILLING_SHEET_ID,
    fetchedAt: new Date().toISOString(),
    months: [
      {
        monthTab: 'JAN2026',
        monthLabelTh: meta.monthLabelTh,
        monthOrder: meta.monthOrder,
        gid: '1849802068',
        rowCount: records.length,
      },
    ],
    records,
  };
}

export interface UpdateServiceBillingContactInput {
  monthTab: string;
  rowNumber: number;
  contractNo: string;
  billingOfficer: string;
  phone: string;
  adminToken: string;
}

export class ServiceBillingAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceBillingAuthError';
  }
}

export async function verifyServiceBillingAdminPin(
  pin: string
): Promise<{ token: string; expiresAt: number }> {
  const res = await fetch('/api/service-billing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'verify_pin',
      pin,
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    token?: string;
    expiresAt?: number;
    message?: string;
  } | null;

  if (!res.ok || !data?.ok || !data.token) {
    throw new Error(data?.message || 'รหัส PIN ไม่ถูกต้อง');
  }

  return {
    token: data.token,
    expiresAt: data.expiresAt ?? Date.now() + 8 * 60 * 60 * 1000,
  };
}

export async function updateServiceBillingContactFields(
  input: UpdateServiceBillingContactInput
): Promise<{
  contractNo: string;
  billingOfficer: string;
  phone: string;
  updatedRange: string;
  syncedToSheet: boolean;
  message: string;
}> {
  const res = await fetch('/api/service-billing', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.adminToken}`,
    },
    body: JSON.stringify({
      sheetId: SERVICE_BILLING_SHEET_ID,
      monthTab: input.monthTab,
      rowNumber: input.rowNumber,
      contractNo: input.contractNo,
      billingOfficer: input.billingOfficer,
      phone: input.phone,
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    authExpired?: boolean;
    message?: string;
    contractNo?: string;
    billingOfficer?: string;
    phone?: string;
    updatedRange?: string;
    syncedToSheet?: boolean;
  } | null;

  if (!res.ok || !data?.ok) {
    const msg = data?.message || 'ไม่สามารถบันทึกข้อมูลได้';
    if (res.status === 401 || data?.authExpired) {
      throw new ServiceBillingAuthError(msg);
    }
    throw new Error(msg);
  }

  const updatedRange =
    data.updatedRange ?? `${input.monthTab}!AT${input.rowNumber}:AV${input.rowNumber}`;

  return {
    contractNo: data.contractNo ?? input.contractNo.trim(),
    billingOfficer: data.billingOfficer ?? input.billingOfficer.trim(),
    phone: data.phone ?? input.phone.trim(),
    updatedRange,
    syncedToSheet: Boolean(data.syncedToSheet),
    message:
      data.message || `บันทึกข้อมูล (${updatedRange}) เรียบร้อยแล้ว`,
  };
}

