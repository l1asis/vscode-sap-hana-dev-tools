/**
 * The strings that 2.0 SPS 08 reads as a date or time in the default formats, which is how SQLScript reads a string
 * constant when it creates a routine `[XSC]` `[XSA]` `[HDI]`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §10.2, _Strings in SQLScript_. Pure TypeScript, no `vscode` import.
 */

/** `true` when the parts are a date of the Gregorian calendar. */
export function isDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  return day <= days;
}

/** The empty date: every part is 0. */
const isEmpty = (...parts: readonly number[]): boolean => parts.every((p) => p === 0);
const isDay = (year: number, month: number, day: number): boolean => isEmpty(year, month, day) || isDate(year, month, day);
/** A year and a month without a day. */
const isMonth = (year: number, month: number): boolean => isDate(year, month, 1);

/** `2024-01-31`, `2024/1/31`, `2024.01.31`, also with two different separators. */
const YEAR_FIRST = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
/** `31.01.2024` */
const DAY_FIRST = /^(\d{1,2})\.(\d{1,2})\.(\d{1,4})$/;
/** `2024-01` */
const YEAR_MONTH = /^(\d{1,4})[-/.](\d{1,2})$/;

/** `true` when `text` is a date of three parts, with separators. */
function isFullDate(text: string): boolean {
  let m = YEAR_FIRST.exec(text);
  if (m && isDay(Number(m[1]), Number(m[2]), Number(m[3]))) return true;
  m = DAY_FIRST.exec(text);
  return !!m && isDay(Number(m[3]), Number(m[2]), Number(m[1]));
}

/**
 * `true` when a string of digits is a date: `20240131`, `202401`, `2024`; a longer one has the time, too. Zeros for the
 * month, or for the month and the day, leave them out: `202400`, `20240000`.
 */
function isDigitDate(text: string): boolean {
  const [year, month, day] = [text.slice(0, 4), text.slice(4, 6), text.slice(6, 8)].map(Number);
  if (text.length <= 5) return Number(text) <= 9999;
  if (text.length === 6) return month === 0 || isMonth(year, month);
  return text.length >= 8 && text.length !== 9 && (isDay(year, month, day) || (text.length === 8 && month === 0 && day === 0));
}

function isPlainDate(text: string): boolean {
  if (/^\d+$/.test(text)) return isDigitDate(text);
  const m = YEAR_MONTH.exec(text);
  return m ? isMonth(Number(m[1]), Number(m[2])) : isFullDate(text);
}

/** `10:30:00.5`, `10:30`, `10:`, `10:30 PM` */
const CLOCK = /^(\d+):(\d{0,2})(?::(\d{0,2})(?:[.,]\d*)?)?\s*([AP]M)?$/i;
/** `10 AM` */
const HOUR = /^(\d{1,2})\s*([AP]M)?$/i;

function isClock(text: string): boolean {
  const m = CLOCK.exec(text) ?? HOUR.exec(text);
  if (!m) return false;
  const half = m[m.length - 1];
  const [hour, minute, second] = [m[1], m.length > 3 ? m[2] : '', m.length > 3 ? m[3] : ''].map((p) => Number(p ?? '') || 0);
  if (half) return hour >= 1 && hour <= 12 && minute <= 59 && second <= 59;
  return (hour <= 23 && minute <= 59 && second <= 59) || (hour === 24 && minute === 0 && second === 0 && !/[.,]\d*[1-9]/.test(text));
}

/** A date, a blank or `T`, and a time, with an offset, `Z` or blanks after it. */
const DATE_AND_TIME = /^([-\d/.]+)[ T](\S.*?)\s*(?:Z|[-+]\d\d:\d\d)?\s*$/i;

function isTimestamp(text: string): boolean {
  const m = DATE_AND_TIME.exec(text);
  return !!m && isFullDate(m[1]) && isClock(m[2]);
}

/** `true` when `text` may be a value of the datetime type `type` in the default formats; `''` and blanks are the empty value. */
export function isDatetimeString(type: string, text: string): boolean {
  const value = text.replace(/^ +/, '');
  if (value === '' || isTimestamp(value)) return true;
  // without a digit but 0 it is the empty date, in any shape
  if (type !== 'TIME') return isPlainDate(value) || /^0[-0/.]*$/.test(value);
  return /^\d+$/.test(value) ? value.length <= 6 : isClock(value);
}
