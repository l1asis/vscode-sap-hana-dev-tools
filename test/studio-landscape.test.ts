/** The list of systems that SAP HANA studio exports (`docs/specs/connectivity/connections.md` §7), without VS Code. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseConnection, portOf, toSetting } from '../src/connectivity/connection-settings';
import { freeName, parseLandscape, targetOf, withTls, type StudioSystem } from '../src/connectivity/studio-landscape';
import { REPO_ROOT } from './helpers/conformance';

const EXPORT = fs.readFileSync(path.join(REPO_ROOT, 'test/fixtures/connectivity/landscape.xml'), 'utf8');

const systemsOf = (text: string): readonly StudioSystem[] => {
  const landscape = parseLandscape(text);
  assert.ok('systems' in landscape, JSON.stringify(landscape));
  return landscape.systems;
};
const problemOf = (text: string): string => {
  const landscape = parseLandscape(text);
  assert.ok('problem' in landscape, 'it was read');
  return landscape.problem;
};
const SYSTEM = { hostname: 'hana.test', instancenumber: '0', systemname: 'DEV', username: 'TESTER', ssl: 'true', databasetype: 'SINGLEDB' };
/** One system with other attributes; `undefined` leaves one out. */
const oneSystem = (attributes: Record<string, string | undefined>, inside = '<jdbc validate_crtf="true"/>'): StudioSystem => {
  const written = Object.entries({ ...SYSTEM, ...attributes }).flatMap(([name, value]) => (value === undefined ? [] : `${name}="${value}"`));
  return systemsOf(`<navigator><sapsystems><sapsystem ${written.join(' ')}>${inside}</sapsystem></sapsystems></navigator>`)[0];
};
const TLS = { enabled: true, validateCertificate: true };
const PLAIN = { enabled: false, validateCertificate: true };

test('studio export: the systems come in the order of the tree, with their folders and descriptions', () => {
  const systems = systemsOf(EXPORT);
  assert.deepEqual(
    systems.map(({ label }) => label),
    ['G08', 'F06', 'A01', 'SYSTEMDB@B07', 'TENANT1@B07', 'D04', 'E05', 'H09', 'I10', 'J11', 'K12', 'L13', 'M14'],
  );
  assert.deepEqual(systems.slice(0, 3).map(({ folder }) => folder), ['Outer / Inner', 'Outer', undefined]);
  assert.deepEqual(systems.flatMap(({ description }) => description ?? []), ['Test & Demo Ü']);
});

test('studio export: every property becomes a key of the connection', () => {
  const of = (label: string): StudioSystem => systemsOf(EXPORT).find((s) => s.label === label)!;
  assert.deepEqual(of('A01').connection, { host: 'hana-a.example.com', instanceNumber: '01', user: 'USER_A', tls: PLAIN });
  assert.deepEqual(of('SYSTEMDB@B07').connection, { host: 'hana-b.example.com', port: 30713, user: 'USER_B', tls: PLAIN });
  assert.deepEqual(of('TENANT1@B07').connection, { host: 'hana-b.example.com', instanceNumber: '07', database: 'TENANT1', user: 'USER_C', tls: PLAIN });
  assert.deepEqual(of('D04').connection?.tls, TLS);
  // HTTPS of the start service says nothing about the SQL connection
  assert.deepEqual(of('E05').connection?.tls, PLAIN);
  assert.deepEqual(of('K12').connection?.tls, { ...TLS, certificateHost: 'cert.example.com' });
  assert.deepEqual(of('L13').connection?.tls, { enabled: true, validateCertificate: false });
  assert.equal(of('M14').connection?.schema, 'SALES');
  assert.match(of('I10').problem ?? '', /user of the operating system/);
  assert.equal(of('I10').connection, undefined);
});

test('studio export: every connection is valid in the settings', () => {
  for (const { connection, label } of systemsOf(EXPORT)) {
    if (!connection) continue;
    const setting = toSetting({ name: label, role: 'test', ...connection });
    const parsed = parseConnection(setting);
    assert.ok(!('problem' in parsed), JSON.stringify(parsed));
    assert.deepEqual(toSetting(parsed), setting);
  }
});

test('studio export: the list of the workspace and version 1.0 are read as well', () => {
  assert.deepEqual(systemsOf(EXPORT.replace('<navigator version="1.2">', '<hdbstudio version="1.2">').replace('</navigator>', '</hdbstudio>')), systemsOf(EXPORT));
  const [system] = systemsOf(`﻿<?xml version="1.0" encoding="UTF-8"?>
<navigator version="1.0"><tree><folder name="Old"><sapsystem name="DEV:HANA-1:00:TESTER"/></folder></tree>
<sapsystems><sapsystem username="TESTER" systemname="DEV" ssl="false" secure="false" instancenumber="0" hostname="hana-1"/></sapsystems></navigator>`);
  assert.deepEqual([system.label, system.folder, system.connection], ['DEV', 'Old', { host: 'hana-1', instanceNumber: '00', user: 'TESTER', tls: PLAIN }]);
});

test('studio export: missing values of the encryption give the safe default', () => {
  assert.deepEqual(oneSystem({ ssl: undefined }, '').connection?.tls, TLS);
  assert.deepEqual(oneSystem({ ssl: undefined }, '<jdbc/>').connection?.tls, { enabled: true, validateCertificate: false });
  assert.deepEqual(oneSystem({ ssl: 'false' }, '<jdbc hostname_crtf="x.test"/>').connection?.tls, PLAIN);
});

test('studio export: a certificate for any host is imported with the check of the host', () => {
  const jdbc = (host: string): string => `<jdbc hostname_crtf="${host}" validate_crtf="true"/>`;
  const any = oneSystem({}, jdbc('*'));
  assert.deepEqual([any.connection?.tls, any.anyCertificateHost], [TLS, true]);
  const one = oneSystem({}, jdbc('c.test'));
  assert.deepEqual([one.connection?.tls, one.anyCertificateHost], [{ ...TLS, certificateHost: 'c.test' }, undefined]);
  const plain = oneSystem({ ssl: 'false' }, jdbc('*'));
  assert.deepEqual([plain.connection?.tls, plain.anyCertificateHost], [PLAIN, undefined]);
});

test('studio export: an incomplete or unknown system has a reason and no connection', () => {
  const cases: [Record<string, string | undefined>, RegExp][] = [
    [{ hostname: undefined }, /host name/],
    [{ hostname: 'hana.test:30015' }, /host name/],
    [{ hostname: 'https://hana.test' }, /host name/],
    [{ instancenumber: undefined }, /instance number/],
    [{ instancenumber: '100' }, /instance number/],
    [{ instancenumber: '-1' }, /instance number/],
    [{ databasetype: 'USERDB' }, /name of the tenant database is missing/],
    [{ databasetype: 'OTHER' }, /OTHER, is not known/],
    [{ username: undefined }, /operating system/],
  ];
  for (const [attributes, reason] of cases) {
    const { connection, problem } = oneSystem(attributes);
    assert.equal(connection, undefined, JSON.stringify(attributes));
    assert.match(problem ?? '', reason);
  }
  assert.match(oneSystem({}, '<jdbc externally="true" validate_crtf="true"/>').problem ?? '', /operating system/);
  assert.equal(oneSystem({ hostname: undefined, systemname: undefined }).label, 'System without a name');
});

test('studio export: only a single schema is taken from the JDBC options', () => {
  const optionsOf = (text: string): [string | undefined, true | undefined] => {
    const { connection, otherOptions } = oneSystem({}, `<jdbc custom_args="${text}" validate_crtf="true"/>`);
    return [connection?.schema, otherOptions];
  };
  assert.deepEqual(optionsOf('currentschema=S'), ['S', undefined]);
  for (const other of ['currentSchema=S&amp;latency=0', 'latency=0', 'currentSchema=']) assert.deepEqual(optionsOf(other), [undefined, true], other);
  assert.deepEqual(optionsOf(''), [undefined, undefined]);
});

test('studio export: a file that is none says why', () => {
  for (const other of ['', '{"databases": []}', '<landscape/>', 'PK\u0003\u0004']) assert.match(problemOf(other), /not a list of systems/, other);
  assert.match(problemOf('<navigator version="1.2"><tree/><sapsystems/></navigator>'), /no systems/);
  assert.match(problemOf('<navigator version="1.2"/>'), /no systems/);
  assert.match(problemOf(EXPORT.slice(0, EXPORT.length / 2)), /damaged: line \d+/);
  assert.match(problemOf(EXPORT.replace('</sapsystems>', '')), /damaged/);
});

test('studio export: folders nested without end are read', () => {
  const depth = 100_000;
  const a01 = '<sapsystem name="A01:HANA-A.EXAMPLE.COM:01:SINGLEDB:USER_A"/>';
  const systems = systemsOf(EXPORT.replace(a01, `${'<folder name="f">'.repeat(depth)}${a01}${'</folder>'.repeat(depth)}`));
  assert.equal(systems.find(({ label }) => label === 'A01')?.folder, Array(10).fill('f').join(' / '));
});

test('studio export: a system that is saved in another way has the same target', () => {
  const base = { host: 'HANA.test', user: 'tester' };
  assert.equal(targetOf({ ...base, instanceNumber: '07' }), targetOf({ host: 'hana.test', port: 30715, user: 'TESTER' }));
  assert.equal(targetOf({ ...base, port: 30713 }), targetOf({ ...base, instanceNumber: '07', database: 'SystemDB' }));
  const others = [{ port: 30713 }, { instanceNumber: '07' }, { instanceNumber: '07', database: 'T1' }, { instanceNumber: '07', database: 'T2' }, { instanceNumber: '07', user: 'X' }];
  assert.equal(new Set(others.map((other) => targetOf({ ...base, ...other }))).size, others.length);
});

test('studio export: a taken name gets the user, then a number', () => {
  const system = { label: 'DEV', user: 'TESTER' };
  assert.equal(freeName(system, new Set()), 'DEV');
  assert.equal(freeName(system, new Set(['DEV'])), 'DEV (TESTER)');
  assert.equal(freeName(system, new Set(['DEV', 'DEV (TESTER)', 'DEV (TESTER) 2'])), 'DEV (TESTER) 3');
});

test('studio export: less than the default encryption needs a decision', () => {
  const keep = { withoutEncryption: true, anyCertificate: true };
  const safe = { withoutEncryption: false, anyCertificate: false };
  const [plain, unchecked] = [{ tls: PLAIN }, { tls: { enabled: true, validateCertificate: false, certificateHost: 'c.test' } }];
  assert.deepEqual([withTls(plain, keep), withTls(unchecked, keep)], [plain, unchecked]);
  assert.deepEqual(withTls(plain, safe).tls, TLS);
  assert.deepEqual(withTls(unchecked, safe).tls, { ...TLS, certificateHost: 'c.test' });
  assert.equal(portOf({ instanceNumber: '07', database: 'T1' }), 30713);
});
