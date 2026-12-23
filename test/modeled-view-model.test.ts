/**
 * The tables, attribute views and object names of attribute and analytic views `[XSC]`
 * (`docs/specs/artifacts/xsc-modeled-views.md` §2.3).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isModeledViewLanguage, readModeledView, type ModeledViewModel } from '../src/analyzer/modeled-view-model';
import { REPO_ROOT } from './helpers/conformance';

const sample = (name: string): string => fs.readFileSync(path.join(REPO_ROOT, 'samples/xs-classic', name), 'utf8');

/** `<element> <kind> <schema>|<name>` of each object name; the text at its range must be the written name. */
const names = (text: string, view: ModeledViewModel): string[] =>
  view.objectNames.map(({ element, kind, name, target, start, end }) => {
    assert.equal(text.slice(start, end), name);
    return `${element.tagName} ${kind} ${target ? `${target.schema ?? ''}|${target.name}` : '-'}`;
  });

test('the languages of the model', () => {
  assert.deepEqual(['attributeview', 'analyticview', 'calculationview', 'hdbcalculationview', 'constructor'].map(isModeledViewLanguage), [true, true, false, false, false]);
});

test('an attribute view: a table wherever it is named, its aliases, no shared dimensions', () => {
  const text = sample('AT_SHOP.attributeview');
  const view = readModeledView(text, 'attributeview');
  assert.equal(view.body, view.root);
  assert.equal(view.root?.tagName, 'Dimension:dimension');
  assert.deepEqual(view.tables.map((t) => [t.element.tagName, t.name]), [['table', 'SHOPS'], ['table', 'ADDRESSES']]);
  assert.deepEqual(view.sharedDimensions, []);
  assert.deepEqual(names(text, view), [
    'keyMapping columnObject SHOP_DATA|SHOPS',
    'keyMapping columnObject SHOP_DATA|SHOPS',
    'keyMapping columnObject SHOP_DATA|ADDRESSES',
    'table columnObject SHOP_DATA|SHOPS',
    'table columnObject SHOP_DATA|ADDRESSES',
    'leftTable columnObject SHOP_DATA|SHOPS',
    'rightTable columnObject SHOP_DATA|ADDRESSES',
  ]);
});

test('an analytic view: its measure group, the joined attribute views, and the one of a restricted measure', () => {
  const text = sample('AN_ORDER_LINES.analyticview');
  const view = readModeledView(text, 'analyticview');
  assert.deepEqual([view.root?.tagName, view.body?.tagName], ['Cube:cube', 'privateMeasureGroup']);
  assert.deepEqual(view.tables.map((t) => t.name), ['ORDER_LINES']);
  assert.deepEqual(view.sharedDimensions.map(({ uri, target, joins, columns }) => [uri, target, joins.map((j) => [j.column, j.dimensionColumn]), columns.map((c) => [c.name, c.alias])]), [
    ['/app.shop.models/attributeviews/AT_SHOP', { schema: '_SYS_BIC', name: 'app.shop.models/AT_SHOP' }, [['LINE_SHOP_ID', 'SHOP_ID']], [['CITY', 'SHOP_CITY']]],
  ]);
  assert.deepEqual(names(text, view), [
    'keyMapping columnObject SHOP_DATA|ORDER_LINES',
    'keyMapping columnObject SHOP_DATA|ORDER_LINES',
    'table columnObject SHOP_DATA|ORDER_LINES',
    'measureMapping columnObject SHOP_DATA|ORDER_LINES',
    'dimensionUri dimensionUri _SYS_BIC|app.shop.models/AT_SHOP',
    'logicalJoin logicalJoin _SYS_BIC|app.shop.models/AT_SHOP',
  ]);
});

test('names without a schema, without a value, of a path that names no view, and the object of a parameter', () => {
  const text =
    '<Cube:cube id="A"><localVariables><resourceUri>app::RULE</resourceUri></localVariables><privateMeasureGroup><attributes><attribute id="X"><keyMapping columnObjectName="T" columnName="X"/></attribute>' +
    '<attribute id="Y"><keyMapping columnName="Y"/></attribute></attributes><columnObject columnObjectName="NODE"/><restriction><dimensionUri/><dimensionUri>/a/AT</dimensionUri></restriction></privateMeasureGroup></Cube:cube>';
  assert.deepEqual(names(text, readModeledView(text, 'analyticview')), ['resourceUri resourceUri |app::RULE', 'keyMapping columnObject |T', 'dimensionUri dimensionUri -']);
});

test('the root is that of the language, with or without its prefix', () => {
  const root = (text: string, language: string): string | undefined => readModeledView(text, language).root?.tagName;
  assert.equal(root('<dimension id="A"/>', 'attributeview'), 'dimension');
  assert.equal(root('<cube id="A"/>', 'analyticview'), 'cube');
  assert.equal(root('<Cube:cube id="A"/>', 'attributeview'), undefined);
  assert.equal(root('<Dimension:dimension id="A"/>', 'analyticview'), undefined);
  assert.equal(root('<Calculation:scenario id="A"/>', 'analyticview'), undefined);
  assert.equal(root('<undefined id="A"/>', 'calculationview'), undefined);
  assert.equal(readModeledView('<Cube:cube id="A"/>', 'analyticview').body, undefined);
});

test('damaged XML is read as far as it goes', () => {
  for (const [name, language] of [['AT_SHOP.attributeview', 'attributeview'], ['AN_ORDER_LINES.analyticview', 'analyticview']]) {
    const text = sample(name);
    for (let end = 0; end < text.length; end++) assert.doesNotThrow(() => readModeledView(text.slice(0, end), language), `${name} up to ${end}`);
  }
});
