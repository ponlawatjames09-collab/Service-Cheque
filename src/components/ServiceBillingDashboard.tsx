import { FormEvent, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Lock,
  LockOpen,
  Minus,
  Pencil,
  Receipt,
  RefreshCw,
  Save,
  Search,
  X,
} from 'lucide-react';
import { ConfirmMutationModal } from './ConfirmMutationModal';
import {
  ServiceBillingAuthError,
  updateServiceBillingContactFields,
  verifyServiceBillingAdminPin,
} from '../lib/serviceBillingApi';
import { formatTHB } from '../types/receivable';
import {
  BillingStatusType,
  buildServiceBillingPdfIndex,
  DriveJobSheetFile,
  DriveJobSheetMatch,
  getCurrentMonthTabBangkok,
  JOBSHEET_DRIVE_FOLDER_URL,
  matchServiceBillingJobSheet,
  SERVICE_BILLING_SHEET_URL,
  ServiceBillingDataset,
  ServiceBillingRecord,
} from '../types/serviceBilling';

interface ServiceBillingDashboardProps {
  dataset: ServiceBillingDataset | null;
  driveFiles?: DriveJobSheetFile[];
  isLoading: boolean;
  isLoadingDrive?: boolean;
  onRefresh: () => Promise<void>;
  onRecordUpdated: (updated: ServiceBillingRecord) => void;
  onNotify: (type: 'success' | 'warning' | 'error', message: string) => void;
}

type BillingFilter = 'active_billing' | 'all' | BillingStatusType;
type SpecialFilter =
  | 'all'
  | 'has_revenue'
  | 'unbilled_with_revenue'
  | 'has_invoice'
  | 'has_pdf';
type SortMode = 'month_desc' | 'revenue_desc' | 'hospital_asc';

function BillingStatusInline({ status }: { status: BillingStatusType }) {
  if (status === 'วางบิลเรียบร้อยแล้ว') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>วางบิลเรียบร้อยแล้ว</span>
      </span>
    );
  }
  if (status === 'ยังไม่ได้วางบิล') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>ยังไม่ได้วางบิล</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
      <Minus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>ยังไม่ระบุ</span>
    </span>
  );
}

export function ServiceBillingDashboard({
  dataset,
  driveFiles = [],
  isLoading,
  isLoadingDrive = false,
  onRefresh,
  onRecordUpdated,
  onNotify,
}: ServiceBillingDashboardProps) {
  const records = dataset?.records ?? [];
  const months = dataset?.months ?? [];
  const currentMonthTab = useMemo(() => getCurrentMonthTabBangkok(), []);

  const pdfIndex = useMemo(() => buildServiceBillingPdfIndex(driveFiles), [driveFiles]);

  const matchedPdfMap = useMemo(() => {
    const map = new Map<string, DriveJobSheetMatch>();
    if (pdfIndex.totalFiles === 0 || records.length === 0) return map;
    for (const r of records) {
      const m = matchServiceBillingJobSheet(r, pdfIndex);
      if (m) map.set(r.id, m);
    }
    return map;
  }, [records, pdfIndex]);

  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthTab);
  const [hasManualMonthChange, setHasManualMonthChange] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [billingFilter, setBillingFilter] = useState<BillingFilter>('active_billing');
  const [specialFilter, setSpecialFilter] = useState<SpecialFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('month_desc');
  const [selectedRecord, setSelectedRecord] = useState<ServiceBillingRecord | null>(null);

  // Edit form state for AT, AU, AV
  const [editContractNo, setEditContractNo] = useState('');
  const [editBillingOfficer, setEditBillingOfficer] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [isConfirmSaveOpen, setIsConfirmSaveOpen] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // System Admin PIN session state (held strictly in JS memory, never localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [isVerifyingPin, setIsVerifyingPin] = useState(false);
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);

  const [page, setPage] = useState(1);
  const [showAllRows, setShowAllRows] = useState(false);
  const PAGE_SIZE = 25;

  useEffect(() => {
    if (hasManualMonthChange || months.length === 0) return;
    if (!months.some((m) => m.monthTab === currentMonthTab)) {
      setSelectedMonth('all');
    }
  }, [months, currentMonthTab, hasManualMonthChange]);

  const openRecordEditor = (row: ServiceBillingRecord) => {
    setSelectedRecord(row);
    setEditContractNo(row.contractNo);
    setEditBillingOfficer(row.billingOfficer);
    setEditPhone(row.phone);
    setEditError(null);
    setPinError(null);
    setPinInput('');
    setIsConfirmSaveOpen(false);
  };

  const closeRecordEditor = () => {
    if (isSavingEdit || isVerifyingPin) return;
    setSelectedRecord(null);
    setEditError(null);
    setPinError(null);
    setPinInput('');
    setIsConfirmSaveOpen(false);
  };

  const handleSelectMonth = (monthTab: string) => {
    setHasManualMonthChange(true);
    setSelectedMonth(monthTab);
    setPage(1);
  };

  const handleVerifyPinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = pinInput.trim();
    if (!cleaned) {
      setPinError('กรุณากรอกรหัส PIN');
      return;
    }

    setIsVerifyingPin(true);
    setPinError(null);
    setEditError(null);
    try {
      const result = await verifyServiceBillingAdminPin(cleaned);
      setAdminToken(result.token);
      setPinInput('');
      setIsPinModalOpen(false);
      onNotify('success', 'ยืนยันรหัส PIN ผู้ดูแลระบบสำเร็จ พร้อมแก้ไขข้อมูลแล้ว');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'รหัส PIN ไม่ถูกต้อง';
      setPinError(msg);
    } finally {
      setIsVerifyingPin(false);
    }
  };

  const handleLockAdmin = () => {
    setAdminToken(null);
    setPinInput('');
    setPinError(null);
    onNotify('warning', 'ล็อกสิทธิ์การแก้ไขเรียบร้อยแล้ว');
  };

  const hasPendingFieldChanges = useMemo(() => {
    if (!selectedRecord) return false;
    return (
      editContractNo.trim() !== selectedRecord.contractNo ||
      editBillingOfficer.trim() !== selectedRecord.billingOfficer ||
      editPhone.trim() !== selectedRecord.phone
    );
  }, [selectedRecord, editContractNo, editBillingOfficer, editPhone]);

  const handleRequestSave = () => {
    if (!selectedRecord) return;
    if (!adminToken) {
      setPinError('กรุณากรอกรหัส PIN ผู้ดูแลระบบเพื่อปลดล็อกการแก้ไขก่อน');
      return;
    }
    setEditError(null);
    setIsConfirmSaveOpen(true);
  };

  const handleConfirmSaveToSheet = async () => {
    if (!selectedRecord || !adminToken) return;

    setIsSavingEdit(true);
    setEditError(null);
    try {
      const result = await updateServiceBillingContactFields({
        monthTab: selectedRecord.monthTab,
        rowNumber: selectedRecord.rowNumber,
        contractNo: editContractNo.trim(),
        billingOfficer: editBillingOfficer.trim(),
        phone: editPhone.trim(),
        adminToken,
      });

      const updatedRecord: ServiceBillingRecord = {
        ...selectedRecord,
        contractNo: result.contractNo,
        billingOfficer: result.billingOfficer,
        phone: result.phone,
      };
      onRecordUpdated(updatedRecord);
      setIsConfirmSaveOpen(false);
      setSelectedRecord(null);
      onNotify(result.syncedToSheet ? 'success' : 'warning', result.message);
    } catch (err) {
      setIsConfirmSaveOpen(false);
      if (err instanceof ServiceBillingAuthError) {
        setAdminToken(null);
      }
      const msg = err instanceof Error ? err.message : 'บันทึกข้อมูลไม่สำเร็จ';
      setEditError(msg);
      onNotify('error', msg);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const monthlySummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        monthTab: string;
        monthLabelTh: string;
        monthOrder: number;
        totalJobs: number;
        activeBillingJobs: number;
        revenueTotal: number;
        revenueJobs: number;
        billedCount: number;
        billedRevenue: number;
        unbilledCount: number;
        unbilledRevenue: number;
        unspecifiedCount: number;
        invoiceCount: number;
      }
    >();

    for (const m of months) {
      map.set(m.monthTab, {
        monthTab: m.monthTab,
        monthLabelTh: m.monthLabelTh,
        monthOrder: m.monthOrder,
        totalJobs: 0,
        activeBillingJobs: 0,
        revenueTotal: 0,
        revenueJobs: 0,
        billedCount: 0,
        billedRevenue: 0,
        unbilledCount: 0,
        unbilledRevenue: 0,
        unspecifiedCount: 0,
        invoiceCount: 0,
      });
    }

    for (const r of records) {
      const cur = map.get(r.monthTab) ?? {
        monthTab: r.monthTab,
        monthLabelTh: r.monthLabelTh,
        monthOrder: r.monthOrder,
        totalJobs: 0,
        activeBillingJobs: 0,
        revenueTotal: 0,
        revenueJobs: 0,
        billedCount: 0,
        billedRevenue: 0,
        unbilledCount: 0,
        unbilledRevenue: 0,
        unspecifiedCount: 0,
        invoiceCount: 0,
      };
      cur.totalJobs += 1;
      cur.revenueTotal += r.revenue;
      if (r.revenue > 0) cur.revenueJobs += 1;
      if (r.billingStatus === 'วางบิลเรียบร้อยแล้ว') {
        cur.activeBillingJobs += 1;
        cur.billedCount += 1;
        cur.billedRevenue += r.revenue;
      } else if (r.billingStatus === 'ยังไม่ได้วางบิล') {
        cur.activeBillingJobs += 1;
        cur.unbilledCount += 1;
        cur.unbilledRevenue += r.revenue;
      } else {
        cur.unspecifiedCount += 1;
      }
      if (r.invoice.trim()) {
        cur.invoiceCount += 1;
      }
      map.set(r.monthTab, cur);
    }

    return Array.from(map.values()).sort((a, b) => a.monthOrder - b.monthOrder);
  }, [records, months]);

  const scopeRecords = useMemo(() => {
    if (selectedMonth === 'all') return records;
    return records.filter((r) => r.monthTab === selectedMonth);
  }, [records, selectedMonth]);

  const scopeMetrics = useMemo(() => {
    let totalJobs = 0;
    let activeBillingJobs = 0;
    let totalRevenue = 0;
    let revenueJobs = 0;
    let billedCount = 0;
    let billedRevenue = 0;
    let unbilledCount = 0;
    let unbilledRevenue = 0;
    let unspecifiedCount = 0;
    let invoiceCount = 0;

    for (const r of scopeRecords) {
      totalJobs += 1;
      totalRevenue += r.revenue;
      if (r.revenue > 0) revenueJobs += 1;
      if (r.billingStatus === 'วางบิลเรียบร้อยแล้ว') {
        activeBillingJobs += 1;
        billedCount += 1;
        billedRevenue += r.revenue;
      } else if (r.billingStatus === 'ยังไม่ได้วางบิล') {
        activeBillingJobs += 1;
        unbilledCount += 1;
        unbilledRevenue += r.revenue;
      } else {
        unspecifiedCount += 1;
      }
      if (r.invoice.trim()) invoiceCount += 1;
    }

    return {
      totalJobs,
      activeBillingJobs,
      totalRevenue,
      revenueJobs,
      billedCount,
      billedRevenue,
      unbilledCount,
      unbilledRevenue,
      unspecifiedCount,
      invoiceCount,
    };
  }, [scopeRecords]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = scopeRecords.filter((r) => {
      if (billingFilter === 'active_billing') {
        if (
          r.billingStatus !== 'วางบิลเรียบร้อยแล้ว' &&
          r.billingStatus !== 'ยังไม่ได้วางบิล'
        ) {
          return false;
        }
      } else if (billingFilter !== 'all' && r.billingStatus !== billingFilter) {
        return false;
      }

      if (specialFilter === 'has_revenue' && r.revenue <= 0) return false;
      if (
        specialFilter === 'unbilled_with_revenue' &&
        (r.billingStatus !== 'ยังไม่ได้วางบิล' || r.revenue <= 0)
      ) {
        return false;
      }
      if (specialFilter === 'has_invoice' && !r.invoice.trim()) return false;
      if (specialFilter === 'has_pdf' && !matchedPdfMap.has(r.id)) return false;

      if (q) {
        const pdfNames =
          matchedPdfMap
            .get(r.id)
            ?.allFiles.map((f) => f.name)
            .join(' ') ?? '';
        const hay = `${r.hospitalName} ${r.serialNumber} ${r.invoice} ${r.jobNumber} ${r.jobType} ${r.engineerName} ${r.contractNo} ${r.billingOfficer} ${r.phone} ${pdfNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortMode === 'revenue_desc') {
        if (b.revenue !== a.revenue) return b.revenue - a.revenue;
        return b.monthOrder - a.monthOrder;
      }
      if (sortMode === 'hospital_asc') {
        return a.hospitalName.localeCompare(b.hospitalName, 'th');
      }
      if (b.monthOrder !== a.monthOrder) return b.monthOrder - a.monthOrder;
      return b.rowNumber - a.rowNumber;
    });

    return list;
  }, [scopeRecords, billingFilter, specialFilter, searchQuery, sortMode, matchedPdfMap]);

  const scopeMatchedPdfCount = useMemo(
    () => scopeRecords.reduce((cnt, r) => cnt + (matchedPdfMap.has(r.id) ? 1 : 0), 0),
    [scopeRecords, matchedPdfMap]
  );

  const selectedRecordPdfMatch = useMemo(
    () => (selectedRecord ? matchedPdfMap.get(selectedRecord.id) ?? null : null),
    [selectedRecord, matchedPdfMap]
  );

  const filteredRevenueSum = useMemo(
    () => filteredRecords.reduce((s, r) => s + r.revenue, 0),
    [filteredRecords]
  );

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleRecords = showAllRows
    ? filteredRecords
    : filteredRecords.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    billingFilter !== 'active_billing' ||
    specialFilter !== 'all';

  const resetFilters = () => {
    setSearchQuery('');
    setBillingFilter('active_billing');
    setSpecialFilter('all');
    setPage(1);
  };

  const handleExportCsv = () => {
    const esc = (v: string | number) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };
    const headers = [
      'เดือน',
      'Job Number',
      'Call Date',
      'Hospital Name',
      'Serial Number',
      'Revenue',
      'Billing Status (AE)',
      'Invoice (AS)',
      'เลขที่สัญญา (AT)',
      'ชื่อเจ้าหน้าที่วางบิล (AU)',
      'เบอร์โทร (AV)',
    ];
    const rows = [
      headers.join(','),
      ...filteredRecords.map((r) =>
        [
          r.monthTab,
          r.jobNumber,
          r.callDate,
          r.hospitalName,
          r.serialNumber,
          r.revenue,
          r.billingStatus,
          r.invoice,
          r.contractNo,
          r.billingOfficer,
          r.phone,
        ]
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + rows.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `service-billing-${selectedMonth}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportExcel = () => {
    if (records.length === 0) return;

    const toSheetRow = (r: ServiceBillingRecord) => ({
      'เดือน (Tab)': r.monthTab,
      'เดือน / ปี': r.monthLabelTh,
      'แถวในชีต': r.rowNumber,
      'Job Number': r.jobNumber,
      'Call Date': r.callDate,
      'Hospital Name': r.hospitalName,
      'Serial Number': r.serialNumber,
      Revenue: r.revenue,
      'Billing Status (AE)': r.billingStatus,
      'Invoice (AS)': r.invoice,
      'เลขที่สัญญา (AT)': r.contractNo,
      'ชื่อเจ้าหน้าที่วางบิล (AU)': r.billingOfficer,
      'เบอร์โทร (AV)': r.phone,
      ประเภทงาน: r.jobType,
      Warranty: r.warrantyStatus,
      ช่างผู้รับผิดชอบ: r.engineerName,
    });

    const recordCols = [
      { wch: 12 },
      { wch: 12 },
      { wch: 10 },
      { wch: 14 },
      { wch: 14 },
      { wch: 36 },
      { wch: 18 },
      { wch: 14 },
      { wch: 22 },
      { wch: 18 },
      { wch: 18 },
      { wch: 24 },
      { wch: 16 },
      { wch: 16 },
      { wch: 14 },
      { wch: 22 },
    ];

    const wb = XLSX.utils.book_new();

    const allSorted = [...records].sort((a, b) => {
      if (b.monthOrder !== a.monthOrder) return b.monthOrder - a.monthOrder;
      return b.rowNumber - a.rowNumber;
    });

    if (filteredRecords.length > 0 && filteredRecords.length < records.length) {
      const wsFiltered = XLSX.utils.json_to_sheet(filteredRecords.map(toSheetRow));
      wsFiltered['!cols'] = recordCols;
      XLSX.utils.book_append_sheet(wb, wsFiltered, 'ตามตัวกรองในตาราง');
    }

    const wsAll = XLSX.utils.json_to_sheet(allSorted.map(toSheetRow));
    wsAll['!cols'] = recordCols;
    XLSX.utils.book_append_sheet(wb, wsAll, 'ข้อมูลทั้งหมดทุกเดือน');

    if (monthlySummaries.length > 0) {
      const summaryRows = monthlySummaries.map((m) => ({
        'เดือน (Tab)': m.monthTab,
        'เดือน / ปี': m.monthLabelTh,
        จำนวนงานทั้งหมด: m.totalJobs,
        งานดำเนินการวางบิล: m.activeBillingJobs,
        'Revenue รวม': m.revenueTotal,
        'วางบิลเรียบร้อยแล้ว (งาน)': m.billedCount,
        'ยอดวางบิลแล้ว (บาท)': m.billedRevenue,
        'ยังไม่ได้วางบิล (งาน)': m.unbilledCount,
        'ยอดค้างวางบิล (บาท)': m.unbilledRevenue,
        'ยังไม่ระบุ (งาน)': m.unspecifiedCount,
        'มีเลข Invoice (งาน)': m.invoiceCount,
      }));
      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      wsSummary['!cols'] = [
        { wch: 12 },
        { wch: 12 },
        { wch: 16 },
        { wch: 18 },
        { wch: 16 },
        { wch: 22 },
        { wch: 18 },
        { wch: 20 },
        { wch: 18 },
        { wch: 16 },
        { wch: 18 },
      ];
      XLSX.utils.book_append_sheet(wb, wsSummary, 'สรุปยอดรายเดือน');
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `service-billing-${selectedMonth}-${dateStamp}.xlsx`);
    onNotify(
      'success',
      `ส่งออกไฟล์ Excel สำเร็จ (รวมทั้งหมด ${allSorted.length.toLocaleString('th-TH')} รายการ)`
    );
  };

  if (isLoading && records.length === 0) {
    return (
      <section className="space-y-4">
        <div className="h-10 w-72 bg-slate-800/70 rounded-lg animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
      </section>
    );
  }

  return (
    <section aria-label="รายการงานวางบิลฝ่าย service" className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100">
            รายการงานวางบิลฝ่าย Service
          </h1>
          <p className="mt-0.5 text-sm text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>Call Center Record / FR-SV-04; Rev.00</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="tabular-nums">
              {months.length} เดือน ({records.length.toLocaleString('th-TH')} งาน)
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>
              {dataset?.source === 'live_google_sheet'
                ? 'เชื่อมต่อ Google Sheet สด'
                : 'ข้อมูลสำรองในระบบ'}
            </span>
            {pdfIndex.totalFiles > 0 && (
              <>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <a
                  href={JOBSHEET_DRIVE_FOLDER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-rose-300/90 hover:text-rose-200 underline underline-offset-2 tabular-nums"
                >
                  ใบงาน PDF ({pdfIndex.totalFiles} ไฟล์ใน Drive)
                </a>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {adminToken ? (
            <button
              type="button"
              onClick={handleLockAdmin}
              className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/60 border border-emerald-800/70 rounded-lg hover:bg-emerald-900/60 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <LockOpen className="w-3.5 h-3.5" />
              <span>ปลดล็อกแก้ไขแล้ว (คลิกเพื่อล็อก)</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setPinInput('');
                setPinError(null);
                setIsPinModalOpen(true);
              }}
              className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-950/50 border border-amber-800/60 rounded-lg hover:bg-amber-900/50 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>ปลดล็อกแก้ไข (Admin PIN)</span>
            </button>
          )}

          <a
            href={SERVICE_BILLING_SHEET_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>เปิด Google Sheet</span>
          </a>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading || isLoadingDrive}
            className="min-h-[40px] px-3.5 py-1.5 text-xs font-medium text-teal-300 bg-teal-950/60 border border-teal-800/70 rounded-lg hover:bg-teal-900/60 disabled:opacity-60 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading || isLoadingDrive ? 'animate-spin' : ''}`} />
            <span>ซิงค์ข้อมูลล่าสุด</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={records.length === 0}
            className="min-h-[40px] px-3.5 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/60 border border-emerald-800/70 rounded-lg hover:bg-emerald-900/60 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>ส่งออก Excel</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRecords.length === 0}
            className="min-h-[40px] px-3.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>ส่งออก CSV</span>
          </button>
        </div>
      </div>

      {/* Month Switcher Strip */}
      <div className="bg-slate-900 rounded-xl border border-slate-800 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span className="text-xs font-semibold text-slate-300 inline-flex items-center gap-1.5">
            <CalendarDays className="w-4 h-4 text-teal-400" />
            <span>เลือกดูแยกตามเดือน</span>
          </span>
          <div className="flex items-center gap-3">
            {selectedMonth !== currentMonthTab && months.some((m) => m.monthTab === currentMonthTab) && (
              <button
                type="button"
                onClick={() => handleSelectMonth(currentMonthTab)}
                className="text-xs font-medium text-teal-400 hover:text-teal-300 underline underline-offset-2"
              >
                กลับเดือนปัจจุบัน ({currentMonthTab})
              </button>
            )}
            {selectedMonth !== 'all' && (
              <button
                type="button"
                onClick={() => handleSelectMonth('all')}
                className="text-xs font-medium text-teal-400 hover:text-teal-300 underline underline-offset-2"
              >
                ดูสรุปทุกเดือนรวมกัน
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => handleSelectMonth('all')}
            className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              selectedMonth === 'all'
                ? 'bg-teal-600 text-white border-teal-500'
                : 'bg-slate-950/70 text-slate-300 border-slate-800 hover:bg-slate-800'
            }`}
          >
            ทุกเดือน ({records.length.toLocaleString('th-TH')})
          </button>

          {monthlySummaries.map((m) => {
            const active = selectedMonth === m.monthTab;
            return (
              <button
                key={m.monthTab}
                type="button"
                onClick={() => handleSelectMonth(m.monthTab)}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  active
                    ? 'bg-teal-600 text-white border-teal-500'
                    : m.activeBillingJobs === 0
                    ? 'bg-slate-950/40 text-slate-500 border-slate-800/80 hover:bg-slate-800/70'
                    : 'bg-slate-950/70 text-slate-200 border-slate-800 hover:bg-slate-800'
                }`}
              >
                {m.monthLabelTh} ({m.activeBillingJobs})
              </button>
            );
          })}
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-slate-900 rounded-xl border border-slate-800 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-400">
            งานดำเนินการวางบิล ({selectedMonth === 'all' ? 'ทุกเดือน' : selectedMonth})
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100 font-mono-nums">
            {scopeMetrics.activeBillingJobs.toLocaleString('th-TH')} งาน
          </div>
          <div className="mt-2 text-xs text-slate-400 tabular-nums">
            จากงานทั้งหมด <span className="font-medium text-slate-200">{scopeMetrics.totalJobs.toLocaleString('th-TH')}</span> งาน
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setSpecialFilter((prev) => (prev === 'has_revenue' ? 'all' : 'has_revenue'));
            setPage(1);
          }}
          className={`text-left bg-slate-900 rounded-xl border p-4 sm:p-5 transition-colors ${
            specialFilter === 'has_revenue'
              ? 'border-teal-500 ring-2 ring-teal-500/20'
              : 'border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-medium text-slate-400">ยอด Revenue รวม</div>
          <div className="mt-2 text-2xl font-bold text-slate-100 font-mono-nums">
            ฿{formatTHB(scopeMetrics.totalRevenue)}
          </div>
          <div className="mt-2 text-xs text-emerald-400 font-mono-nums">
            วางบิลแล้ว ฿{formatTHB(scopeMetrics.billedRevenue)}
          </div>
        </button>

        <div className="bg-slate-900 rounded-xl border border-slate-800 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-400">สถานะวางบิล (ช่อง AE)</div>
          <div className="mt-2 flex items-baseline gap-3 font-mono-nums">
            <button
              type="button"
              onClick={() => {
                setBillingFilter((prev) =>
                  prev === 'วางบิลเรียบร้อยแล้ว' ? 'active_billing' : 'วางบิลเรียบร้อยแล้ว'
                );
                setPage(1);
              }}
              className="text-xl font-bold text-emerald-400 hover:underline"
            >
              {scopeMetrics.billedCount} วางบิลแล้ว
            </button>
            <span className="text-slate-600">/</span>
            <button
              type="button"
              onClick={() => {
                setBillingFilter((prev) =>
                  prev === 'ยังไม่ได้วางบิล' ? 'active_billing' : 'ยังไม่ได้วางบิล'
                );
                setPage(1);
              }}
              className="text-xl font-bold text-rose-400 hover:underline"
            >
              {scopeMetrics.unbilledCount} ค้างวางบิล
            </button>
          </div>
          <div className="mt-2 text-xs text-slate-400 font-mono-nums">
            ยอดที่ยังไม่ได้วางบิล: <span className="text-rose-400 font-medium">฿{formatTHB(scopeMetrics.unbilledRevenue)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setSpecialFilter((prev) => (prev === 'has_invoice' ? 'all' : 'has_invoice'));
            setPage(1);
          }}
          className={`text-left bg-slate-900 rounded-xl border p-4 sm:p-5 transition-colors ${
            specialFilter === 'has_invoice'
              ? 'border-sky-500 ring-2 ring-sky-500/20'
              : 'border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>ระบุเลข Invoice แล้ว (ช่อง AS)</span>
            <Receipt className="w-4 h-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-sky-400 font-mono-nums">
            {scopeMetrics.invoiceCount.toLocaleString('th-TH')} งาน
          </div>
          <div className="mt-2 text-xs text-slate-400 tabular-nums">
            ยังไม่ระบุสถานะ AE: {scopeMetrics.unspecifiedCount.toLocaleString('th-TH')} งาน
          </div>
        </button>
      </div>

      {/* Monthly Summary Breakdown Table (shown when viewing all months) */}
      {selectedMonth === 'all' && monthlySummaries.length > 0 && (
        <div className="bg-slate-900 rounded-xl border border-slate-800">
          <div className="p-4 sm:p-5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                สรุปยอดงานและสถานะวางบิลแยกตามเดือน
              </h2>
              <p className="text-xs text-slate-400">
                คลิกที่แถวของแต่ละเดือนเพื่อเจาะดูรายการงานในเดือนนั้น
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/50 text-[11px] font-semibold text-slate-400">
                  <th className="py-2.5 px-4 whitespace-nowrap">เดือน</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">จำนวนงาน</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Revenue รวม</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">วางบิลเรียบร้อยแล้ว (AE)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">ยังไม่ได้วางบิล (AE)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">ยังไม่ระบุ (AE)</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">มีเลข Invoice (AS)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {monthlySummaries.map((m) => (
                  <tr
                    key={m.monthTab}
                    onClick={() => handleSelectMonth(m.monthTab)}
                    className={`cursor-pointer transition-colors ${
                      m.totalJobs === 0 ? 'text-slate-500 hover:bg-slate-800/40' : 'text-slate-200 hover:bg-teal-950/40'
                    }`}
                  >
                    <td className="py-2.5 px-4 font-semibold text-slate-100 whitespace-nowrap">
                      <span>{m.monthLabelTh}</span>
                      <span className="ml-1.5 text-[11px] font-normal font-mono-nums text-slate-400">
                        ({m.monthTab})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-nums whitespace-nowrap">
                      {m.totalJobs.toLocaleString('th-TH')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-nums font-semibold text-slate-100 whitespace-nowrap">
                      ฿{formatTHB(m.revenueTotal)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-nums whitespace-nowrap">
                      <span className={m.billedCount > 0 ? 'text-emerald-400 font-medium' : 'text-slate-500'}>
                        {m.billedCount} งาน
                      </span>
                      {m.billedRevenue > 0 && (
                        <span className="ml-1.5 text-[11px] text-emerald-400/80">
                          (฿{formatTHB(m.billedRevenue)})
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-nums whitespace-nowrap">
                      <span className={m.unbilledCount > 0 ? 'text-rose-400 font-medium' : 'text-slate-500'}>
                        {m.unbilledCount} งาน
                      </span>
                      {m.unbilledRevenue > 0 && (
                        <span className="ml-1.5 text-[11px] text-rose-400/80">
                          (฿{formatTHB(m.unbilledRevenue)})
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-nums text-slate-400 whitespace-nowrap">
                      {m.unspecifiedCount}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono-nums whitespace-nowrap">
                      <span className={m.invoiceCount > 0 ? 'text-sky-400 font-semibold' : 'text-slate-500'}>
                        {m.invoiceCount}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detailed Job Billing Table */}
      <div className="bg-slate-900 rounded-xl border border-slate-800">
        <div className="p-4 sm:p-5 border-b border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                รายการงานวางบิล {selectedMonth === 'all' ? '(ทุกเดือน)' : `(${selectedMonth})`}
              </h2>
              <p className="text-xs text-slate-400 font-mono-nums">
                แสดง {filteredRecords.length.toLocaleString('th-TH')} จาก {scopeRecords.length.toLocaleString('th-TH')} งาน
                <span className="mx-1.5 text-slate-600" aria-hidden="true">·</span>
                Revenue รวมตามตัวกรอง{' '}
                <span className="font-semibold text-slate-200">฿{formatTHB(filteredRevenueSum)}</span>
                <span className="mx-1.5 text-slate-600" aria-hidden="true">·</span>
                <span className="font-sans text-teal-400/90">คลิกที่รายการเพื่อดูรายละเอียดและแก้ไขช่อง AT–AV</span>
              </p>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="self-start sm:self-auto min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 rounded-lg border border-slate-700 hover:bg-slate-800 transition-colors"
              >
                รีเซ็ตเป็นงานวางบิลเริ่มต้น
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="ค้นหา Hospital / Serial / Invoice / สัญญา / เจ้าหน้าที่..."
                aria-label="ค้นหารายการงานวางบิล"
                className="w-full min-h-[44px] sm:min-h-[38px] pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-700 bg-slate-950/70 text-slate-100 placeholder:text-slate-500 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
              />
            </div>

            <select
              value={billingFilter}
              onChange={(e) => {
                setBillingFilter(e.target.value as BillingFilter);
                setPage(1);
              }}
              aria-label="กรองตามสถานะวางบิล AE"
              className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-700 bg-slate-950/70 text-slate-200 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            >
              <option value="active_billing">งานดำเนินการวางบิล (วางบิลแล้ว + ยังไม่วางบิล)</option>
              <option value="วางบิลเรียบร้อยแล้ว">เฉพาะ: วางบิลเรียบร้อยแล้ว</option>
              <option value="ยังไม่ได้วางบิล">เฉพาะ: ยังไม่ได้วางบิล</option>
              <option value="ยังไม่ระบุ">เฉพาะ: ยังไม่ระบุ</option>
              <option value="all">แสดงงานทั้งหมดในชีต (รวมยังไม่ระบุ)</option>
            </select>

            <select
              value={specialFilter}
              onChange={(e) => {
                setSpecialFilter(e.target.value as SpecialFilter);
                setPage(1);
              }}
              aria-label="กรองเงื่อนไขรายได้และ Invoice"
              className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-700 bg-slate-950/70 text-slate-200 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            >
              <option value="all">ตัวกรองพิเศษ: ทั้งหมด</option>
              <option value="has_revenue">เฉพาะงานที่มี Revenue &gt; 0</option>
              <option value="unbilled_with_revenue">มี Revenue แต่ยังไม่ได้วางบิล</option>
              <option value="has_invoice">เฉพาะงานที่มีเลข Invoice (AS)</option>
              <option value="has_pdf">
                เฉพาะงานที่มีไฟล์ PDF ใบงาน ({scopeMatchedPdfCount})
              </option>
            </select>

            <select
              value={sortMode}
              onChange={(e) => {
                setSortMode(e.target.value as SortMode);
                setPage(1);
              }}
              aria-label="เรียงลำดับรายการ"
              className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-700 bg-slate-950/70 text-slate-200 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            >
              <option value="month_desc">เรียง: เดือนล่าสุดก่อน</option>
              <option value="revenue_desc">เรียง: Revenue มากสุดก่อน</option>
              <option value="hospital_asc">เรียง: ชื่อโรงพยาบาล (A–Z / ก–ฮ)</option>
            </select>
          </div>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            ไม่พบรายการงานวางบิลที่ตรงกับเงื่อนไขที่เลือก
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/50 text-[11px] font-semibold text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap">เดือน / Job</th>
                    <th className="py-3 px-3">Hospital Name</th>
                    <th className="py-3 px-3 whitespace-nowrap">Serial Number</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">Revenue</th>
                    <th className="py-3 px-3 whitespace-nowrap">Billing Status (AE)</th>
                    <th className="py-3 px-3 whitespace-nowrap">Invoice (AS)</th>
                    <th className="py-3 px-3 whitespace-nowrap">เลขที่สัญญา (AT)</th>
                    <th className="py-3 px-3 whitespace-nowrap">เจ้าหน้าที่วางบิล (AU)</th>
                    <th className="py-3 px-3 whitespace-nowrap">เบอร์โทร (AV)</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-xs">
                  {visibleRecords.map((row) => {
                    const pdfMatch = matchedPdfMap.get(row.id);
                    return (
                      <tr
                        key={row.id}
                        onClick={() => openRecordEditor(row)}
                        className="hover:bg-slate-800/50 cursor-pointer transition-colors"
                      >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-medium text-slate-100">{row.monthLabelTh}</div>
                        <div className="mt-0.5 flex flex-col items-start gap-1 text-[11px] font-mono-nums text-slate-400">
                          <span>Job {row.jobNumber}</span>
                          {pdfMatch && (
                            <a
                              href={pdfMatch.primaryFile.viewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title={`เปิดไฟล์ใบงาน: ${pdfMatch.primaryFile.name}${
                                pdfMatch.allFiles.length > 1
                                  ? ` (+อีก ${pdfMatch.allFiles.length - 1} ไฟล์)`
                                  : ''
                              }`}
                              aria-label={`เปิดไฟล์ใบงาน PDF ของ Job ${row.jobNumber}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold font-sans text-rose-200 bg-rose-950/70 border border-rose-700/70 hover:bg-rose-900/80 transition-colors"
                            >
                              <FileText className="w-3 h-3 shrink-0" />
                              <span>PDF</span>
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-100 max-w-[240px] truncate" title={row.hospitalName}>
                        {row.hospitalName}
                      </td>
                      <td className="py-3 px-3 font-mono-nums text-slate-300 whitespace-nowrap">
                        {row.serialNumber}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-nums font-semibold whitespace-nowrap">
                        <span className={row.revenue > 0 ? 'text-slate-100' : 'text-slate-500 font-normal'}>
                          ฿{formatTHB(row.revenue)}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <BillingStatusInline status={row.billingStatus} />
                      </td>
                      <td className="py-3 px-3 font-mono-nums text-slate-300 max-w-[160px] truncate" title={row.invoice}>
                        {row.invoice || <span className="text-slate-600">-</span>}
                      </td>
                      <td className="py-3 px-3 font-mono-nums text-slate-200 max-w-[150px] truncate" title={row.contractNo}>
                        {row.contractNo || <span className="text-slate-600">-</span>}
                      </td>
                      <td className="py-3 px-3 text-slate-200 max-w-[160px] truncate" title={row.billingOfficer}>
                        {row.billingOfficer || <span className="text-slate-600">-</span>}
                      </td>
                      <td className="py-3 px-3 font-mono-nums text-slate-300 whitespace-nowrap">
                        {row.phone || <span className="text-slate-600">-</span>}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openRecordEditor(row);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium text-teal-300 bg-teal-950/60 border border-teal-800/60 hover:bg-teal-900/60 transition-colors"
                          aria-label={`แก้ไขข้อมูลสัญญาและผู้ติดต่อของ ${row.hospitalName}`}
                        >
                          <Pencil className="w-3 h-3" />
                          <span>แก้ไข</span>
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Touch List */}
            <div className="md:hidden divide-y divide-slate-800/80">
              {visibleRecords.map((row) => {
                const pdfMatch = matchedPdfMap.get(row.id);
                return (
                  <div
                    key={row.id}
                    className="w-full px-4 py-3.5 min-h-[76px] flex items-center justify-between gap-2.5 hover:bg-slate-800/50 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => openRecordEditor(row)}
                      className="min-w-0 flex-1 text-left space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-100 truncate">
                          {row.hospitalName}
                        </span>
                        <span
                          className={`text-sm font-mono-nums shrink-0 ${
                            row.revenue > 0 ? 'font-bold text-slate-100' : 'text-slate-500'
                          }`}
                        >
                          ฿{formatTHB(row.revenue)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                        <span className="font-mono-nums text-slate-300">S/N: {row.serialNumber}</span>
                        <span aria-hidden="true">·</span>
                        <span>{row.monthLabelTh}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-nums">Job {row.jobNumber}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                        <span>สัญญา: {row.contractNo || '-'}</span>
                        <span aria-hidden="true">·</span>
                        <span>เจ้าหน้าที่: {row.billingOfficer || '-'}</span>
                        {row.phone && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-nums">{row.phone}</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <BillingStatusInline status={row.billingStatus} />
                        <span className="text-[11px] font-mono-nums text-slate-400 truncate max-w-[150px]">
                          {row.invoice ? `INV: ${row.invoice}` : 'INV: -'}
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {pdfMatch && (
                        <a
                          href={pdfMatch.primaryFile.viewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`เปิดไฟล์ใบงาน: ${pdfMatch.primaryFile.name}`}
                          aria-label={`เปิดไฟล์ใบงาน PDF ของ Job ${row.jobNumber}`}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-200 bg-rose-950/70 border border-rose-700/70 hover:bg-rose-900/80 inline-flex items-center gap-1 transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5 shrink-0" />
                          <span>PDF</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => openRecordEditor(row)}
                        aria-label={`ดูรายละเอียด ${row.hospitalName}`}
                        className="p-1.5 text-slate-500 hover:text-slate-300"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination */}
            {filteredRecords.length > PAGE_SIZE && (
              <div className="px-4 py-3 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs text-slate-400">
                <div className="font-mono-nums">
                  {showAllRows
                    ? `แสดงทั้งหมด ${filteredRecords.length.toLocaleString('th-TH')} รายการ`
                    : `หน้า ${safePage} / ${totalPages} (รายการที่ ${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(
                        safePage * PAGE_SIZE,
                        filteredRecords.length
                      )} จาก ${filteredRecords.length.toLocaleString('th-TH')})`}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAllRows((v) => !v)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 font-medium text-slate-200"
                  >
                    {showAllRows ? 'แบ่งหน้า (25/หน้า)' : 'แสดงทั้งหมด'}
                  </button>
                  {!showAllRows && (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        aria-label="หน้าก่อนหน้า"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        aria-label="หน้าถัดไป"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Standalone Admin PIN Unlock Modal (from Header Button) */}
      {isPinModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/75 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sb-pin-modal-title"
          onClick={() => !isVerifyingPin && setIsPinModalOpen(false)}
        >
          <form
            onSubmit={handleVerifyPinSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-slate-900 rounded-t-2xl sm:rounded-xl border border-slate-800 p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-amber-950/80 border border-amber-800/60 text-amber-400 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="sb-pin-modal-title" className="text-base font-semibold text-slate-100">
                    ยืนยันรหัส PIN ผู้ดูแลระบบ
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    ใส่รหัส PIN ของระบบเพื่อปลดล็อกการแก้ไขข้อมูลช่อง AT, AU, AV
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isVerifyingPin && setIsPinModalOpen(false)}
                className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                aria-label="ปิด"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="sb-header-pin" className="block text-xs font-medium text-slate-300 mb-1.5">
                รหัส PIN ผู้ดูแลระบบ
              </label>
              <input
                id="sb-header-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="กรอกรหัส PIN..."
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg border border-slate-700 bg-slate-950 text-slate-100 font-mono-nums tracking-widest focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
              />
            </div>

            {pinError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                {pinError}
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => setIsPinModalOpen(false)}
                disabled={isVerifyingPin}
                className="flex-1 min-h-[44px] px-4 py-2 text-sm font-medium text-slate-200 bg-slate-800 rounded-lg hover:bg-slate-700 transition-colors"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isVerifyingPin}
                className="flex-1 min-h-[44px] px-4 py-2 text-sm font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-500 disabled:opacity-60 transition-colors"
              >
                {isVerifyingPin ? 'กำลังตรวจสอบ...' : 'ปลดล็อกแก้ไข'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Job Detail & Edit AT–AV Modal / Mobile Bottom Sheet */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-slate-950/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sb-detail-title"
          onClick={closeRecordEditor}
        >
          <div
            className="w-full md:max-w-lg bg-slate-900 rounded-t-3xl md:rounded-xl border border-slate-800 p-5 sm:p-6 shadow-2xl max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-700 rounded-full mx-auto mb-4 md:hidden" />

            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="min-w-0">
                <h3 id="sb-detail-title" className="text-base font-semibold text-slate-100">
                  {selectedRecord.hospitalName}
                </h3>
                <p className="mt-0.5 text-xs text-slate-400 font-mono-nums">
                  {selectedRecord.monthLabelTh} ({selectedRecord.monthTab} · แถวที่ {selectedRecord.rowNumber}) · Job {selectedRecord.jobNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={closeRecordEditor}
                disabled={isSavingEdit || isVerifyingPin}
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                aria-label="ปิด"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3">
                  <div className="text-slate-400">Serial Number</div>
                  <div className="mt-1 text-sm font-semibold text-slate-100 font-mono-nums break-all">
                    {selectedRecord.serialNumber}
                  </div>
                </div>
                <div className="rounded-lg bg-teal-950/50 border border-teal-800/70 text-teal-100 p-3">
                  <div className="text-teal-300">Revenue</div>
                  <div className="mt-1 text-base font-bold font-mono-nums">
                    ฿{formatTHB(selectedRecord.revenue)}
                  </div>
                </div>
              </div>

              <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/40">
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-400">Billing Status (ช่อง AE)</span>
                  <BillingStatusInline status={selectedRecord.billingStatus} />
                </div>
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-400">Invoice (ช่อง AS)</span>
                  <span className="font-mono-nums font-medium text-slate-100 text-right break-all">
                    {selectedRecord.invoice || '-'}
                  </span>
                </div>
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-400">ประเภทงาน / Warranty</span>
                  <span className="text-slate-200 text-right">
                    {selectedRecord.jobType || '-'} · {selectedRecord.warrantyStatus}
                  </span>
                </div>
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-400">ช่างผู้รับผิดชอบ</span>
                  <span className="text-slate-200 text-right">{selectedRecord.engineerName}</span>
                </div>
              </div>

              {selectedRecordPdfMatch && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-rose-200 inline-flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-rose-400" />
                      <span>เอกสารใบงาน PDF ใน Google Drive ({selectedRecordPdfMatch.allFiles.length} ไฟล์)</span>
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {selectedRecordPdfMatch.allFiles.map((file) => (
                      <div
                        key={file.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                      >
                        <span className="text-xs text-slate-200 truncate" title={file.name}>
                          {file.name}
                        </span>
                        <a
                          href={file.viewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 min-h-[32px] px-3 py-1 rounded-md text-xs font-semibold text-rose-100 bg-rose-700/80 hover:bg-rose-600 inline-flex items-center gap-1 transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Editable Fields AT, AU, AV */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-teal-300">
                    ข้อมูลเพิ่มเติม (ช่อง AT–AV)
                  </h4>
                  <span className="text-[11px] font-mono-nums text-slate-500">
                    {selectedRecord.monthTab}!AT{selectedRecord.rowNumber}:AV{selectedRecord.rowNumber}
                  </span>
                </div>

                {!adminToken ? (
                  <>
                    <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-900/60 text-xs">
                      <div className="px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-slate-400">เลขที่สัญญา (ช่อง AT)</span>
                        <span className="font-mono-nums text-slate-200">{selectedRecord.contractNo || '-'}</span>
                      </div>
                      <div className="px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-slate-400">ชื่อเจ้าหน้าที่วางบิล (ช่อง AU)</span>
                        <span className="text-slate-200">{selectedRecord.billingOfficer || '-'}</span>
                      </div>
                      <div className="px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-slate-400">เบอร์โทร (ช่อง AV)</span>
                        <span className="font-mono-nums text-slate-200">{selectedRecord.phone || '-'}</span>
                      </div>
                    </div>

                    <form
                      onSubmit={handleVerifyPinSubmit}
                      className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-3 space-y-2.5"
                    >
                      <div className="flex items-center gap-2 text-xs font-medium text-amber-200">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>ใส่รหัส PIN ผู้ดูแลระบบเพื่อปลดล็อกการแก้ไขข้อมูล</span>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="off"
                          value={pinInput}
                          onChange={(e) => setPinInput(e.target.value)}
                          placeholder="รหัส PIN ผู้ดูแลระบบ..."
                          aria-label="รหัส PIN ผู้ดูแลระบบ"
                          className="flex-1 min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 font-mono-nums tracking-widest placeholder:tracking-normal placeholder:font-sans focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                        />
                        <button
                          type="submit"
                          disabled={isVerifyingPin}
                          className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-lg hover:bg-teal-500 disabled:opacity-60 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>{isVerifyingPin ? 'กำลังตรวจสอบ...' : 'ยืนยัน PIN'}</span>
                        </button>
                      </div>
                      {pinError && (
                        <p className="text-xs text-rose-300">{pinError}</p>
                      )}
                    </form>
                  </>
                ) : (
                  <>
                    <div>
                      <label htmlFor="sb-edit-contract" className="block text-xs font-medium text-slate-300 mb-1">
                        เลขที่สัญญา (ช่อง AT)
                      </label>
                      <input
                        id="sb-edit-contract"
                        type="text"
                        value={editContractNo}
                        onChange={(e) => setEditContractNo(e.target.value)}
                        placeholder="กรอกเลขที่สัญญา..."
                        maxLength={200}
                        className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500 font-mono-nums focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="sb-edit-officer" className="block text-xs font-medium text-slate-300 mb-1">
                        ชื่อเจ้าหน้าที่วางบิล (ช่อง AU)
                      </label>
                      <input
                        id="sb-edit-officer"
                        type="text"
                        value={editBillingOfficer}
                        onChange={(e) => setEditBillingOfficer(e.target.value)}
                        placeholder="กรอกชื่อเจ้าหน้าที่วางบิล..."
                        maxLength={200}
                        className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="sb-edit-phone" className="block text-xs font-medium text-slate-300 mb-1">
                        เบอร์โทร (ช่อง AV)
                      </label>
                      <input
                        id="sb-edit-phone"
                        type="text"
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        placeholder="กรอกเบอร์โทรศัพท์ติดต่อ..."
                        maxLength={200}
                        className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500 font-mono-nums focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                      />
                    </div>
                  </>
                )}

                {editError && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                    {editError}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-5 flex flex-col-reverse sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={closeRecordEditor}
                disabled={isSavingEdit || isVerifyingPin}
                className="flex-1 min-h-[44px] px-4 py-2 text-sm font-medium text-slate-200 bg-slate-800 rounded-xl hover:bg-slate-700 transition-colors"
              >
                ปิดหน้าต่าง
              </button>
              {adminToken && (
                <button
                  type="button"
                  onClick={handleRequestSave}
                  disabled={isSavingEdit || !hasPendingFieldChanges}
                  className="flex-1 min-h-[44px] px-4 py-2 text-sm font-medium text-white bg-teal-600 rounded-xl hover:bg-teal-500 disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Save className="w-4 h-4" />
                  <span>บันทึกข้อมูล</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Dialog Before Saving Changes */}
      <ConfirmMutationModal
        isOpen={Boolean(selectedRecord && isConfirmSaveOpen)}
        title="ยืนยันการบันทึกข้อมูล"
        description="ต้องการบันทึกข้อมูลช่อง AT, AU, AV สำหรับรายการนี้ใช่หรือไม่?"
        details={
          selectedRecord
            ? [
                {
                  label: 'แท็บ / แถวในชีต',
                  value: `${selectedRecord.monthTab} · แถวที่ ${selectedRecord.rowNumber}`,
                },
                { label: 'โรงพยาบาล', value: selectedRecord.hospitalName },
                {
                  label: 'เลขที่สัญญา (AT)',
                  value: `${selectedRecord.contractNo || '-'} → ${editContractNo.trim() || '-'}`,
                },
                {
                  label: 'เจ้าหน้าที่วางบิล (AU)',
                  value: `${selectedRecord.billingOfficer || '-'} → ${editBillingOfficer.trim() || '-'}`,
                },
                {
                  label: 'เบอร์โทร (AV)',
                  value: `${selectedRecord.phone || '-'} → ${editPhone.trim() || '-'}`,
                },
              ]
            : []
        }
        confirmLabel="ยืนยันการบันทึก"
        isSubmitting={isSavingEdit}
        onConfirm={handleConfirmSaveToSheet}
        onCancel={() => !isSavingEdit && setIsConfirmSaveOpen(false)}
      />
    </section>
  );
}
