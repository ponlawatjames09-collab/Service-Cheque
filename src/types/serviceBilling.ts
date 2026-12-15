export const SERVICE_BILLING_SHEET_ID = '1s2VkerbQ7y0BeHBcdtzkXtsxzn-VR6ZMw2l0p9NCiP8';
export const SERVICE_BILLING_SHEET_URL = `https://docs.google.com/spreadsheets/d/${SERVICE_BILLING_SHEET_ID}/edit`;

export const JOBSHEET_DRIVE_FOLDER_ID = '1zxQDhrN2qLTKenqCUDVWXOsBWXOToUll';
export const JOBSHEET_DRIVE_FOLDER_URL = `https://drive.google.com/drive/folders/${JOBSHEET_DRIVE_FOLDER_ID}`;

export type BillingStatusType = 'วางบิลเรียบร้อยแล้ว' | 'ยังไม่ได้วางบิล' | 'ยังไม่ระบุ';

export interface DriveJobSheetFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  viewUrl: string;
  previewUrl: string;
}

export interface DriveJobSheetMatch {
  primaryFile: DriveJobSheetFile;
  allFiles: DriveJobSheetFile[];
  score: number;
  matchedBy: {
    jobNumber: boolean;
    jobType: boolean;
    hospitalName: boolean;
  };
}

export interface ServiceBillingRecord {
  id: string;
  monthTab: string;
  monthLabelTh: string;
  monthOrder: number;
  rowNumber: number;
  jobNumber: string;
  callDate: string;
  jobType: string;
  hospitalName: string;
  serialNumber: string;
  engineerName: string;
  warrantyStatus: string;
  revenue: number;
  billingStatus: BillingStatusType;
  rawBillingStatus: string;
  invoice: string;
  contractNo: string;
  billingOfficer: string;
  phone: string;
}

export interface ServiceBillingMonthInfo {
  monthTab: string;
  monthLabelTh: string;
  monthOrder: number;
  gid: string;
  rowCount: number;
}

export interface ServiceBillingDataset {
  source: 'live_google_sheet' | 'snapshot_fallback';
  sheetId: string;
  fetchedAt: string;
  months: ServiceBillingMonthInfo[];
  records: ServiceBillingRecord[];
}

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

export function getCurrentMonthTabBangkok(): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    month: 'short',
    year: 'numeric',
  }).formatToParts(new Date());
  const month = (parts.find((p) => p.type === 'month')?.value || 'DEC').toUpperCase();
  const year = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear());
  return `${month}${year}`;
}

export function parseMonthTabMeta(monthTab: string): {
  monthLabelTh: string;
  monthOrder: number;
} {
  const m = /^([A-Za-z]{3})(\d{4})$/.exec(monthTab.trim());
  if (!m) {
    return { monthLabelTh: monthTab, monthOrder: 0 };
  }
  const code = m[1].toUpperCase();
  const year = Number(m[2]);
  const info = MONTH_INDEX[code];
  if (!info) {
    return { monthLabelTh: monthTab, monthOrder: year * 100 };
  }
  return {
    monthLabelTh: `${info.th} ${year}`,
    monthOrder: year * 100 + info.num,
  };
}

export function normalizeBillingStatus(raw: string): BillingStatusType {
  const s = raw.trim();
  if (s === 'วางบิลเรียบร้อยแล้ว') return 'วางบิลเรียบร้อยแล้ว';
  if (s === 'ยังไม่ได้วางบิล') return 'ยังไม่ได้วางบิล';
  return 'ยังไม่ระบุ';
}

export function parseCsvRows(text: string): string[][] {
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

export function parseServiceBillingCsvTab(
  monthTab: string,
  csvText: string
): ServiceBillingRecord[] {
  const matrix = parseCsvRows(csvText);
  if (matrix.length <= 1) return [];

  const { monthLabelTh, monthOrder } = parseMonthTabMeta(monthTab);
  const records: ServiceBillingRecord[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i] ?? [];
    const jobNumber = (r[0] ?? '').trim();
    const callDate = (r[1] ?? '').trim();
    const jobType = (r[4] ?? '').trim();
    const hospitalName = (r[5] ?? '').trim();
    const serialNumber = (r[8] ?? '').trim();
    const engineerName = (r[16] ?? '').trim();
    const warrantyStatus = (r[18] ?? '').trim();
    const revenueRaw = (r[21] ?? '').trim().replace(/,/g, '');
    const revenueNum = Number(revenueRaw);
    const revenue = Number.isFinite(revenueNum) ? revenueNum : 0;

    const rawBillingStatus = (r[30] ?? '').trim();
    const billingStatus = normalizeBillingStatus(rawBillingStatus);
    const invoice = (r[44] ?? '').trim();
    const contractNo = (r[45] ?? '').trim();
    const billingOfficer = (r[46] ?? '').trim();
    const phone = (r[47] ?? '').trim();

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
      id: `${monthTab}-r${i + 1}-${jobNumber || 'nojob'}`,
      monthTab,
      monthLabelTh,
      monthOrder,
      rowNumber: i + 1,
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

const HOSPITAL_TH_EN_ALIASES: Array<[string, string[]]> = [
  ['khonkaen', ['ขอนแก่น', 'khon kaen', 'khonkaen', 'khonkean']],
  ['buriram', ['บุรีรัมย์', 'buriram']],
  ['sakonnakorn', ['สกลนคร', 'sakon nakhon', 'sakonnakorn', 'sakonnakhorn']],
  ['chiangkham', ['เชียงคำ', 'chiangkham', 'chiang kham']],
  ['surin', ['สุรินทร์', 'surin']],
  ['nakhonpathom', ['นครปฐม', 'nakhon pathom', 'nakhonpathom']],
  ['uboncancer', ['มะเร็งอุบล', 'มะเร็งอุบลราชธานี', 'ubon cancer', 'ubonratchathani cancer']],
  ['detudom', ['เดชอุดม', 'detudom', 'det udom', 'สมเด็จพระยุพราชเดชอุดม']],
  ['yasothorn', ['ยโสธร', 'yasothorn', 'yasothon']],
  ['pochai', ['โพธิ์ชัย', 'pochai', 'phochai', 'pho chai']],
  ['nongbualumphu', ['หนองบัวลำภู', 'nongbualumphu', 'nong bua lamphu', 'nongbualamphu']],
  ['sikhiw', ['สีคิ้ว', 'sikhiw', 'sikhio']],
  ['chaiyaphum', ['ชัยภูมิ', 'chaiyaphum']],
  ['vajira', ['วชิรพยาบาล', 'วชิร', 'vajira']],
  ['bumrungrad', ['บำรุงราษฎร์', 'bumrungrad']],
  ['roiet', ['ร้อยเอ็ด', 'roi et', 'roiet', 'roi-et']],
  ['songkhla', ['สงขลา', 'songkhla']],
  ['banphai', ['บ้านไผ่', 'banphai', 'ban phai']],
  ['phayathaisriracha', ['พญาไทศรีราชา', 'พญาไท ศรีราชา', 'payathai sriracha', 'phayathai sriracha']],
  ['phayathai', ['พญาไท', 'phayathai', 'payathai', 'phyathai']],
  ['siph', ['ศิริราชปิยมหาราชการุณย์', 'ศิริราช ปิยมหาราชการุณย์', 'siriraj piyamaharajkarun', 'siph']],
  ['siriraj', ['ศิริราช', 'siriraj']],
  ['banphaeo', ['บ้านแพ้ว', 'banphaeo', 'ban phaeo']],
  ['walailuk', ['วลัยลักษณ์', 'walailuk', 'walailak']],
  ['maesot', ['แม่สอด', 'measot', 'maesot', 'mae sot']],
  ['chularat', ['จุฬารัตน์', 'chularat']],
  ['chiangmai', ['เชียงใหม่', 'chiangmai', 'chiang mai']],
  ['chiangrai', ['เชียงราย', 'chiangrai', 'chiang rai']],
  ['hatyai', ['หาดใหญ่', 'hatyai', 'hat yai']],
  ['udonthani', ['อุดรธานี', 'อุดร', 'udonthani', 'udon']],
  ['korat', ['นครราชสีมา', 'มหาราชนครราชสีมา', 'nakhon ratchasima', 'maharat nakhon ratchasima', 'korat']],
  ['chulalongkorn', ['จุฬาลงกรณ์', 'จุฬา', 'chulalongkorn', 'chula']],
  ['ramathibodi', ['รามาธิบดี', 'รามา', 'ramathibodi', 'rama']],
  ['thammasat', ['ธรรมศาสตร์', 'thammasat']],
  ['phramongkut', ['พระมงกุฎ', 'พระมงกุฎเกล้า', 'phramongkutklao', 'phramongkut']],
  ['bhumibol', ['ภูมิพล', 'bhumibol']],
  ['samitivej', ['สมิติเวช', 'samitivej']],
  ['bangkokhospital', ['กรุงเทพ', 'bangkok hospital', 'bdms']],
  ['kasemrad', ['เกษมราษฎร์', 'kasemrad']],
  ['paolo', ['เปาโล', 'paolo']],
  ['ramkhamhaeng', ['รามคำแหง', 'ramkhamhaeng']],
  ['rajavithi', ['ราชวิถี', 'rajavithi']],
  ['chonburi', ['ชลบุรี', 'chonburi']],
  ['rayong', ['ระยอง', 'rayong']],
  ['phuket', ['ภูเก็ต', 'phuket', 'vachira phuket']],
  ['suratthani', ['สุราษฎร์ธานี', 'สุราษฎร์', 'suratthani', 'surat thani']],
  ['phitsanulok', ['พิษณุโลก', 'phitsanulok', 'buddhachinaraj', 'พุทธชินราช']],
  ['lampang', ['ลำปาง', 'lampang']],
  ['ubon', ['อุบลราชธานี', 'สรรพสิทธิประสงค์', 'ubon', 'sunpasitthiprasong']],
  ['sisaket', ['ศรีสะเกษ', 'sisaket']],
  ['mukdahan', ['มุกดาหาร', 'mukdahan']],
  ['nakhonphanom', ['นครพนม', 'nakhonphanom', 'nakhon phanom']],
  ['kalasin', ['กาฬสินธุ์', 'kalasin']],
  ['mahasarakham', ['มหาสารคาม', 'mahasarakham', 'maha sarakham']],
  ['loei', ['เลย', 'loei']],
  ['phetchaburi', ['เพชรบุรี', 'phetchaburi']],
  ['ratchaburi', ['ราชบุรี', 'ratchaburi']],
  ['saraburi', ['สระบุรี', 'saraburi']],
  ['ayutthaya', ['อยุธยา', 'พระนครศรีอยุธยา', 'ayutthaya']],
  ['nonthaburi', ['นนทบุรี', 'พระนั่งเกล้า', 'nonthaburi', 'pranangklao']],
  ['samutprakan', ['สมุทรปราการ', 'samutprakan', 'samut prakan']],
  ['samutsakhon', ['สมุทรสาคร', 'samutsakhon', 'samut sakhon']],
  ['trang', ['ตรัง', 'trang']],
  ['krabi', ['กระบี่', 'krabi']],
  ['pattani', ['ปัตตานี', 'pattani']],
  ['yala', ['ยะลา', 'yala']],
  ['narathiwat', ['นราธิวาส', 'narathiwat']],
  ['nakhonsithammarat', ['นครศรีธรรมราช', 'nakhon si thammarat', 'maharaj nakhon si thammarat']],
  ['nan', ['น่าน', 'nan']],
  ['phrae', ['แพร่', 'phrae']],
  ['uttaradit', ['อุตรดิตถ์', 'uttaradit']],
  ['sukhothai', ['สุโขทัย', 'sukhothai']],
  ['tak', ['ตาก', 'สมเด็จพระเจ้าตากสิน', 'tak']],
  ['kamphaengphet', ['กำแพงเพชร', 'kamphaengphet', 'kamphaeng phet']],
  ['nakhonsawan', ['นครสวรรค์', 'สวรรค์ประชารักษ์', 'nakhonsawan', 'sawanpracharak']],
  ['lopburi', ['ลพบุรี', 'พระนารายณ์', 'lopburi']],
  ['suphanburi', ['สุพรรณบุรี', 'เจ้าพระยายมราช', 'suphanburi']],
  ['kanchanaburi', ['กาญจนบุรี', 'พหลพลพยุหเสนา', 'kanchanaburi']],
  ['prachinburi', ['ปราจีนบุรี', 'เจ้าพระยาอภัยภูเบศร', 'prachinburi']],
  ['chachoengsao', ['ฉะเชิงเทรา', 'พุทธโสธร', 'chachoengsao']],
  ['chanthaburi', ['จันทบุรี', 'พระปกเกล้า', 'chanthaburi']],
  ['trat', ['ตราด', 'trat']],
  ['srakaew', ['สระแก้ว', 'สมเด็จพระยุพราชสระแก้ว', 'sakaeo', 'srakaew']],
  ['nongkhai', ['หนองคาย', 'nongkhai', 'nong khai']],
  ['buengkan', ['บึงกาฬ', 'buengkan', 'bueng kan']],
  ['amnatcharoen', ['อำนาจเจริญ', 'amnatcharoen', 'amnat charoen']],
];

function stripLeadingZerosToken(token: string): string {
  const cleaned = token.trim();
  if (!cleaned) return '';
  if (/^\d+$/.test(cleaned)) {
    const stripped = cleaned.replace(/^0+/, '');
    return stripped || '0';
  }
  return cleaned
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^0+(?=\d)/, '');
}

export function normalizeJobNumber(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-') return '';
  const digitsOnly = trimmed.replace(/[\s\-_/]/g, '');
  if (/^\d+$/.test(digitsOnly)) {
    return stripLeadingZerosToken(digitsOnly);
  }
  const match = /(\d{3,})/.exec(trimmed);
  if (match) {
    return stripLeadingZerosToken(match[1]);
  }
  return stripLeadingZerosToken(trimmed);
}

export function extractJobTypeCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || cleaned === '-') return '';
  if (/\bCM\b|^CM[\s(/\-_]|CORRECTIVE/.test(cleaned)) return 'CM';
  if (/\bPM\b|^PM[\s(/\-_ก-๛]|PREVENTIVE/.test(cleaned)) return 'PM';
  if (/\bIB\b|^IB[\s(/\-_]/.test(cleaned)) return 'IB';
  if (/\bIN\b|^IN[\s(/\-_]|INSTALL/.test(cleaned)) return 'IN';
  if (/\bCAL\b|^CAL[\s(/\-_]|CALIBRAT/.test(cleaned)) return 'CAL';
  if (/\bQC\b|^QC[\s(/\-_]/.test(cleaned)) return 'QC';
  if (/\bQA\b|^QA[\s(/\-_]/.test(cleaned)) return 'QA';
  const m = /^([A-Z]{2,5})/.exec(cleaned);
  return m ? m[1] : cleaned;
}

function normalizeHospitalRaw(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\.pdf$/i, '')
    .replace(/\b(signed|unsigned|completed|final|rev\d*)\b/gi, ' ')
    .replace(/โรงพยาบาล|รพ\.?|hospital|hopital|hosp\.?|medical\s*center|ศูนย์การแพทย์|crown\s*prince|international|inter/gi, ' ')
    .replace(/[()[\]{}.,/_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function foldThaiRomanization(text: string): string {
  return text
    .replace(/\s+/g, '')
    .replace(/ph/g, 'p')
    .replace(/kh/g, 'k')
    .replace(/th/g, 't')
    .replace(/ae/g, 'a')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/ou/g, 'u');
}

function extractHospitalCanonicals(raw: string): {
  cleaned: string;
  compact: string;
  folded: string;
  aliases: Set<string>;
} {
  const lower = raw.toLowerCase();
  const cleaned = normalizeHospitalRaw(raw);
  const compact = cleaned.replace(/\s+/g, '');
  const folded = foldThaiRomanization(cleaned);
  const aliases = new Set<string>();

  for (const [canonical, variants] of HOSPITAL_TH_EN_ALIASES) {
    for (const v of variants) {
      const vLow = v.toLowerCase();
      const vCompact = vLow.replace(/[\s.-]+/g, '');
      if (
        lower.includes(vLow) ||
        cleaned.includes(vLow) ||
        (vCompact.length >= 3 && compact.includes(vCompact))
      ) {
        aliases.add(canonical);
        break;
      }
    }
  }

  return { cleaned, compact, folded, aliases };
}

function checkHospitalMatch(sheetHospital: string, fileHospitalSegment: string): boolean {
  if (!sheetHospital || sheetHospital === 'ไม่ระบุชื่อโรงพยาบาล' || !fileHospitalSegment) {
    return false;
  }

  const a = extractHospitalCanonicals(sheetHospital);
  const b = extractHospitalCanonicals(fileHospitalSegment);

  for (const alias of a.aliases) {
    if (b.aliases.has(alias)) return true;
  }

  if (a.compact && b.compact) {
    if (a.compact === b.compact) return true;
    if (
      Math.min(a.compact.length, b.compact.length) >= 4 &&
      (a.compact.includes(b.compact) || b.compact.includes(a.compact))
    ) {
      return true;
    }
  }

  if (a.folded && b.folded) {
    if (a.folded === b.folded) return true;
    if (
      Math.min(a.folded.length, b.folded.length) >= 4 &&
      (a.folded.includes(b.folded) || b.folded.includes(a.folded))
    ) {
      return true;
    }
  }

  const tokensA = a.cleaned.split(' ').filter((t) => t.length >= 2);
  const tokensB = b.cleaned.split(' ').filter((t) => t.length >= 2);
  if (tokensA.length > 0 && tokensB.length > 0) {
    const overlap = tokensA.filter((ta) =>
      tokensB.some((tb) => ta === tb || foldThaiRomanization(ta) === foldThaiRomanization(tb))
    );
    if (overlap.length > 0) return true;
  }

  return false;
}

interface ParsedDrivePdf {
  file: DriveJobSheetFile;
  jobNumbers: string[];
  rawLeadingJob: string;
  jobType: string;
  hospitalSegment: string;
}

function parseDrivePdfFile(file: DriveJobSheetFile): ParsedDrivePdf {
  const baseName = file.name.replace(/\.pdf$/i, '').trim();
  const leadMatch = /^([0-9]+)(?:\s+([A-Za-z]{2,6}))?(?:\s+(.*))?$/.exec(baseName);

  const jobNumbersSet = new Set<string>();
  let rawLeadingJob = '';
  let jobType = '';
  let hospitalSegment = baseName;

  if (leadMatch) {
    rawLeadingJob = leadMatch[1];
    const normLead = normalizeJobNumber(rawLeadingJob);
    if (normLead) jobNumbersSet.add(normLead);

    if (leadMatch[2]) {
      jobType = extractJobTypeCode(leadMatch[2]);
    }
    if (leadMatch[3]) {
      hospitalSegment = leadMatch[3];
    }
  } else {
    const anyNumMatches = baseName.match(/\b0*\d{4,}\b/g) ?? [];
    for (const num of anyNumMatches) {
      const norm = normalizeJobNumber(num);
      if (norm) jobNumbersSet.add(norm);
    }
    jobType = extractJobTypeCode(baseName);
  }

  if (!jobType) {
    jobType = extractJobTypeCode(baseName);
  }

  hospitalSegment = hospitalSegment
    .replace(/\b(signed|unsigned|completed|final)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    file,
    jobNumbers: Array.from(jobNumbersSet),
    rawLeadingJob,
    jobType,
    hospitalSegment,
  };
}

export interface ServiceBillingPdfIndex {
  byJobNumber: Map<string, ParsedDrivePdf[]>;
  totalFiles: number;
}

export function buildServiceBillingPdfIndex(
  files: DriveJobSheetFile[]
): ServiceBillingPdfIndex {
  const byJobNumber = new Map<string, ParsedDrivePdf[]>();
  const seenFileIds = new Set<string>();

  for (const file of files) {
    if (!file?.id || !file?.name || seenFileIds.has(file.id)) continue;
    if (!file.viewUrl.startsWith('https://drive.google.com/')) continue;
    seenFileIds.add(file.id);

    const parsed = parseDrivePdfFile(file);
    for (const jobNum of parsed.jobNumbers) {
      const list = byJobNumber.get(jobNum) ?? [];
      list.push(parsed);
      byJobNumber.set(jobNum, list);
    }
  }

  return { byJobNumber, totalFiles: seenFileIds.size };
}

export function matchServiceBillingJobSheet(
  record: ServiceBillingRecord,
  index: ServiceBillingPdfIndex
): DriveJobSheetMatch | null {
  const normRecordJob = normalizeJobNumber(record.jobNumber);
  if (!normRecordJob) return null;

  const candidates = index.byJobNumber.get(normRecordJob);
  if (!candidates || candidates.length === 0) return null;

  const recordType = extractJobTypeCode(record.jobType);
  const scored: Array<{
    parsed: ParsedDrivePdf;
    score: number;
    jobTypeMatched: boolean;
    hospitalMatched: boolean;
  }> = [];

  for (const cand of candidates) {
    const exactRawJob =
      cand.rawLeadingJob !== '' &&
      cand.rawLeadingJob === record.jobNumber.trim();
    const jobTypeMatched =
      Boolean(recordType) && Boolean(cand.jobType) && recordType === cand.jobType;
    const jobTypeConflicted =
      Boolean(recordType) && Boolean(cand.jobType) && recordType !== cand.jobType;
    const hospitalMatched = checkHospitalMatch(
      record.hospitalName,
      cand.hospitalSegment || cand.file.name
    );

    // Reject obvious false positives if BOTH jobType conflicts AND hospital does not match
    if (jobTypeConflicted && !hospitalMatched) {
      continue;
    }

    let score = 100;
    if (exactRawJob) score += 5;
    if (jobTypeMatched) score += 30;
    else if (jobTypeConflicted) score -= 20;
    if (hospitalMatched) score += 35;

    scored.push({
      parsed: cand,
      score,
      jobTypeMatched,
      hospitalMatched,
    });
  }

  if (scored.length === 0) return null;

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.parsed.file.name.localeCompare(b.parsed.file.name);
  });

  const best = scored[0];
  return {
    primaryFile: best.parsed.file,
    allFiles: scored.map((s) => s.parsed.file),
    score: best.score,
    matchedBy: {
      jobNumber: true,
      jobType: best.jobTypeMatched,
      hospitalName: best.hospitalMatched,
    },
  };
}

