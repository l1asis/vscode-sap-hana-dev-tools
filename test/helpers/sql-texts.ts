/** The valid SQL of the repository, for drills that look at every word. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isDesignTimeConfigOrKvMode } from '../../src/sql/artifact-intellisense';
import { SQL_INTELLISENSE_LANGUAGES } from '../../src/sql/intellisense-core';
import { REPO_ROOT, sampleLanguageId, walkSamples } from './samples';

export interface SqlText {
  readonly name: string;
  readonly text: string;
  readonly languageId: string;
}

/** The SQL samples that are valid, and each case of the conformance fixtures. */
export function validSqlTexts(): readonly SqlText[] {
  const out: SqlText[] = [];
  for (const file of walkSamples({ includeBroken: false })) {
    const languageId = sampleLanguageId(file);
    const text = fs.readFileSync(file, 'utf8');
    if (languageId && SQL_INTELLISENSE_LANGUAGES.includes(languageId) && !isDesignTimeConfigOrKvMode(languageId, text)) out.push({ name: file, text, languageId });
  }
  const fixtures = path.join(REPO_ROOT, 'test', 'fixtures', 'conformance');
  for (const file of fs.readdirSync(fixtures).filter((f) => f.endsWith('.sql'))) {
    for (const text of fs.readFileSync(path.join(fixtures, file), 'utf8').split(/^(?=-- @case)/m).slice(1)) {
      out.push({ name: `${file}: ${text.slice(0, text.indexOf('\n'))}`, text, languageId: 'hanasql' });
    }
  }
  return out;
}
