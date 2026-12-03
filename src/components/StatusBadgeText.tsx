import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileEdit,
  FileMinus2,
  FileText,
  Hourglass,
  Landmark,
  MoreHorizontal,
} from 'lucide-react';
import { ChequeStatus } from '../types/cheque';

export function getStatusVisual(status: ChequeStatus | string) {
  switch (status) {
    case 'เข้าบัญชีแล้ว':
      return {
        textClass: 'text-emerald-400',
        barClass: 'bg-emerald-500',
        Icon: CheckCircle2,
      };
    case 'รับเช็คแล้ว':
      return {
        textClass: 'text-teal-400',
        barClass: 'bg-teal-500',
        Icon: Banknote,
      };
    case 'นำฝากแล้ว':
      return {
        textClass: 'text-sky-400',
        barClass: 'bg-sky-500',
        Icon: Landmark,
      };
    case 'เลื่อนรับเช็ค':
      return {
        textClass: 'text-amber-400',
        barClass: 'bg-amber-500',
        Icon: CalendarClock,
      };
    case 'เช็คมีปัญหา / ยกเลิก':
      return {
        textClass: 'text-rose-400',
        barClass: 'bg-rose-500',
        Icon: AlertTriangle,
      };
    case 'กำลังดำเนินการติดตาม':
      return {
        textClass: 'text-sky-300',
        barClass: 'bg-sky-400',
        Icon: Hourglass,
      };
    case 'รอลดหนี้ในระบบ':
      return {
        textClass: 'text-amber-300',
        barClass: 'bg-amber-400',
        Icon: FileMinus2,
      };
    case 'ติดตามวางบิลใหม่':
      return {
        textClass: 'text-indigo-300',
        barClass: 'bg-indigo-400',
        Icon: FileText,
      };
    case 'รอแก้ไขเอกสารเพิ่มเติม':
      return {
        textClass: 'text-orange-300',
        barClass: 'bg-orange-400',
        Icon: FileEdit,
      };
    case 'รอโอนชำระ':
      return {
        textClass: 'text-cyan-300',
        barClass: 'bg-cyan-400',
        Icon: ArrowRightLeft,
      };
    case 'อื่นๆ':
      return {
        textClass: 'text-slate-300',
        barClass: 'bg-slate-400',
        Icon: MoreHorizontal,
      };
    case 'รอรับเช็ค':
    default:
      return {
        textClass: 'text-amber-400',
        barClass: 'bg-amber-500',
        Icon: Clock,
      };
  }
}

export function StatusInlineLabel({ status }: { status: ChequeStatus | string }) {
  const { textClass, Icon } = getStatusVisual(status);
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${textClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}
