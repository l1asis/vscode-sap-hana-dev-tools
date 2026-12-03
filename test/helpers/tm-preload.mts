// Loaded with `node --import` before the tests: the TextMate engine loads asynchronously, the tests tokenize synchronously.
import { loadGrammars } from './tm.js';

await loadGrammars();
