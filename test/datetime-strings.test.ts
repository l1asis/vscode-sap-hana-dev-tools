/** The strings that SQLScript reads as a date or time (docs/specs/diagnostics/type-rules.md §10.2). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isDatetimeString } from '../src/analyzer/datetime-strings';

const check = (type: string, accepted: readonly string[], rejected: readonly string[]): void => {
  for (const text of accepted) assert.equal(isDatetimeString(type, text), true, `${type} '${text}'`);
  for (const text of rejected) assert.equal(isDatetimeString(type, text), false, `${type} '${text}'`);
};

const DATES = ['', '  ', '2024-01-31', '2024/1/3', '2024.01.31', '2024-01/31', '31.01.2024', '1.2.2024', ' 2024-01-31', '24-01-31', '2024', '2024-01', '202401', '20240131', '0000-00-00', '00000000', '9999-12-31', '20240000', '202400', '000000', '1', '00001'];
const NO_DATES = ['02/03/2024', '31-01-2024', '01.31.2024', '2024-13-12', '2023-02-29', '2024-13', '2024-01-31 ', '2024-01-31Z', '\t2024-01-31', '240131', '2024-Jan-31', 'Jan 31, 2024', '2024 01 31', '2024-031', '01.2024', '10000-01-01', 'today', '20240100', '20240010', '2024-00', '0-1', '000001', '12345', '1234567', '123456789', '2024010010'];
const TIMESTAMPS = ['2024-01-31 10:30:00', '2024-01-31T10:30', '31.01.2024 10:30:00.123', '2024-01-31 10', '2024-01-31 10:30:00Z', '2024-01-31 10:30:00 ', '2024-01-31 10:30 PM', '2024-01-31 24:00:00', '20240131103000'];
const NO_TIMESTAMPS = ['2024-01-31  10:30:00', '20240131 10:30:00', '2024-01 10:30', '2024-01-31 24:00:01', '2024-01-31 10:75:00', '2024-01-31-10:30:00', '2024-01-31 103000'];

test('strings for DATE, SECONDDATE and TIMESTAMP: a date alone or with a time', () => {
  for (const type of ['DATE', 'SECONDDATE', 'TIMESTAMP']) check(type, [...DATES, ...TIMESTAMPS], [...NO_DATES, ...NO_TIMESTAMPS, '10:30:00', '10:30 PM']);
});

test('strings for TIME: a time alone or after a date', () => {
  check(
    'TIME',
    ['', '10:30:00', '10:30', '10:', '10', '103000', '1:2:3', '10:30:00.5', '10:30:00,5', '10:30:00 AM', '12:30am', '10 AM', '24:00:00', ' 10:30:00', ...TIMESTAMPS.filter((t) => /[ T]/.test(t))],
    ['10.30.00', 'T10:30:00', '10:30:00Z', '10:30:00+01:00', '24:00:01', '23:60', '25:00:00', '13:00 PM', '0:30 AM', 'noon', '2024-01-31', '20240131', ...NO_TIMESTAMPS.filter((t) => t.includes(':'))]
  );
});
