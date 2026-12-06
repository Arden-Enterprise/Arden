import { guidedFormFieldApplies, isValidGuidedFormValue, type GuidedFormField, type GuidedFormValues } from "@arden/domain";

const aliases: Readonly<Record<string, readonly string[]>> = {
  fullName: ["họ và tên", "họ tên", "tên mình", "tên tôi", "mình tên", "my name", "name"],
  employeeId: ["mã nhân viên", "mã nv", "staff id"],
  position: ["chức danh", "chức vụ", "vị trí", "job title"],
  department: ["phòng ban", "bộ phận", "phòng"],
  phone: ["số điện thoại", "điện thoại", "sđt", "contact phone", "phone"],
  startDate: ["ngày bắt đầu nghỉ", "ngày bắt đầu", "start date"],
  endDate: ["ngày kết thúc nghỉ", "ngày kết thúc", "end date"],
  totalDays: ["tổng số ngày nghỉ", "số ngày nghỉ", "số ngày", "total days"],
  leaveType: ["loại nghỉ phép", "loại nghỉ"],
  otherLeaveType: ["loại nghỉ khác"],
  reason: ["lý do", "vì", "because"],
  coveringPerson: ["người bàn giao", "người thay thế", "covering person"],
  requestDate: ["ngày làm đơn", "ngày ghi đơn", "application date"],
};

const viLeaveTypes: Record<string, string> = {
  "nghỉ phép năm": "Annual leave", "phép năm": "Annual leave",
  "nghỉ ốm": "Sick leave", "nghỉ bệnh": "Sick leave",
  "nghỉ việc riêng có lương": "Paid personal leave", "nghỉ thai sản": "Maternity leave",
  "nghỉ không lương": "Unpaid leave", "khác": "Other",
};
const dateToken = "(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{4})";
const leaveRange = new RegExp(
  "^(?:(?:mình|tôi|em)\\s+(?:xin\\s+)?nghỉ(?:\\s+phép)?\\s+|(?:i(?:'ll| will)?\\s+)?(?:take\\s+leave|(?:will be\\s+)?on leave)\\s+)?"
  + "(?:từ|from)\\s+(" + dateToken + "|\\d{1,2})\\s+(?:đến|tới|to|through|–)\\s+(" + dateToken + ")(?=\\s*(?:[,;.]|$))", "iu");
const questionOpening = /^(?:xin hỏi|cho (?:mình|tôi|em) hỏi|(?:mình|tôi|em) (?:muốn hỏi|có phải|cần nộp)|(?:xin\s+)?(?:nghỉ\s+phép|đơn\s+nghỉ).{0,70}(?:bao lâu|bao nhiêu|như thế nào|khi nào)|(?:bao lâu|bao nhiêu|khi nào|ở đâu|tại sao|cách|quy định|chính sách|thời hạn|hạn nộp|tìm|mở)|(?:how|what|when|where|why|which|who|can i|do i|is it|find|show me|tell me|policy|deadline)\b)/iu;

function isoDate(value: string): string {
  const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/u.exec(value);
  return parts ? [parts[3]!, parts[2]!.padStart(2, "0"), parts[1]!.padStart(2, "0")].join("-") : value;
}

function normalize(field: GuidedFormField, value: string): string {
  switch (field.kind) {
    case "date": return isoDate(value);
    case "number": return value.replace(/\s+(?:ngày|days?)$/iu, "").replace(",", ".");
    case "select": {
      const key = value.toLowerCase();
      return field.options?.find((option) => option.toLowerCase() === key || option === viLeaveTypes[key]) ?? value;
    }
    default: return value;
  }
}

const escape = (value: string) => value.replace(/[.*+?^{}()|[\]\\$]/g, "\\$&");

export type FormChatInput =
  | { kind: "question" | "unclear" | "mixed" }
  | { kind: "details"; values: GuidedFormValues; check: string[] };

export function parseFormChatInput(
  input: string, fields: readonly GuidedFormField[], current: GuidedFormValues,
): FormChatInput {
  const text = input.normalize("NFC").trim();
  const labels = new Map(fields.flatMap(field =>
    [field.label, ...(aliases[field.id] ?? [])].map(label => [label.toLowerCase(), field] as const)));
  const names = [...labels.keys()].sort((a, b) => b.length - a.length).map(escape).join("|");
  const separator = "(?:[ \\t]*[:=][ \\t]*|[ \\t]+(?:là|is)[ \\t]+)";
  const entries = names && new RegExp("(?:^|[\\n;,])[ \\t]*(" + names + ")" + separator
    + "([^;\\n]*?)(?=,[ \\t]*(?:" + names + ")" + separator + "|[;\\n]|$)", "giu");
  const labelled = entries ? [...text.matchAll(entries)] : [];
  const startField = fields.find((field) => field.id === "startDate");
  const endField = fields.find((field) => field.id === "endDate");
  const range = startField && endField ? leaveRange.exec(text) : null;
  const reason = /(?:^|[\n;,])[ \t]*(?:lý do|vì|because)[ \t]+(?!là\b|is\b|nào\b|gì\b)([^;\n,]+)/iu.exec(text);
  if (labelled.length || range || reason) {
    if (text.includes("?") || text.split(/[\n;,]/u).some(part => questionOpening.test(part.trim()))) return { kind: "mixed" };
    const supplied = new Map<string, string>();
    const conflicts = new Set<string>();
    const add = (field: GuidedFormField, raw: string) => {
      const value = normalize(field, raw.trim().replace(/\.$/u, ""));
      if (supplied.has(field.id) && supplied.get(field.id) !== value) conflicts.add(field.id);
      else supplied.set(field.id, value);
    };
    for (const match of labelled) add(labels.get(match[1]!.toLowerCase())!, match[2]!);
    const reasonField = fields.find((field) => field.id === "reason");
    if (reason && reasonField && !supplied.has(reasonField.id)) add(reasonField, reason[1]!);
    if (range) {
      const end = isoDate(range[2]!);
      const start = /^\d{1,2}$/u.test(range[1]!) ? end.slice(0, 8) + range[1]!.padStart(2, "0") : isoDate(range[1]!);
      if (startField && endField) { add(startField, start); add(endField, end); }
    }
    const values: GuidedFormValues = {};
    const check: string[] = [];
    for (const field of fields) {
      const value = supplied.get(field.id);
      if (value === undefined) continue;
      if (conflicts.has(field.id) || !isValidGuidedFormValue(field, value)
        || !guidedFormFieldApplies(field, { ...current, ...values })) check.push(field.label);
      else values[field.id] = value;
    }
    const combined = { ...current, ...values };
    if (combined.startDate && combined.endDate && combined.startDate > combined.endDate) {
      delete values.startDate;
      delete values.endDate;
      check.push("End date must be on or after start date");
    }
    return { kind: "details", values, check };
  }
  return questionOpening.test(text) ? { kind: "question" } : { kind: "unclear" };
}
