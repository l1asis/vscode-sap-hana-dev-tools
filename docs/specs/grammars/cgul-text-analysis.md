# Text Analysis & CGUL Grammar Specification (`cgul-text-analysis.md`)

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "SAP HDI Artifact Types and Build Plug-ins Reference" … "Virtual Packages (.hdbvirtualpackage)" (Sections 6.38–6.43, Pages 359–363)
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Table Type (.hdbtabletype)" … "Text Analysis Extraction Rules Includes (.hdbtextinclude)"
> Source: SAP HANA XS Advanced Migration Guide, "Migrating Certain Objects Manually" … "Migrate Text Analysis and Text Mining Objects"
> Source: SAP HANA XS Advanced Migration Guide, "Resource Types for Text Analysis and Text Mining"
> Source: SAP HANA XS Advanced Migration Guide, "Restrictions When Migrating Text Analysis and Text Mining Objects" … "Migrating SAP HANA XS JavaScript to Asynchronous XS JavaScript in XS Advanced"
> Source: SAP HANA XS Advanced Migration Guide, "Migrating Certain Objects Manually" … "hdbsequence"
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Create an Association with the CDS Graphical Editor" … "Connect to an External HDB Service"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE FULLTEXT INDEX Statement (Data Definition)"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "TEXT_CONFIGURATIONS System View" … "M_TEXT_ANALYSIS_MIME_TYPES System View"
> Source: SAP HANA Cloud Migration Guide, "Design-time Content Compatibility" § Unsupported HDI Content Types, "HDI BUILD PLUG-IN"
> Source: SAP HANA Text Analysis Extraction Customization Guide, "Using Dictionaries" … "Example: Extracting Names of Persons and Awards they Won"
> Source: SAP HANA Text Analysis Developer Guide, "Structure of the $TA Table" … "Performing Entity Extraction Using TA_ANALYZE"
> Source: SAP HANA Text Mining Developer Guide, "Configuring Text Mining" … "Configuration Properties"

The CGUL language, the dictionary XSD and the configuration files are specified by the three Platform 2.0 SPS 08 text guides. Earlier revisions of this file were taken from the HDI reference and the migration guide, which name the files but print no CGUL grammar. §7 lists what changed.

---

## 1. File Extensions & Scope Name

| File Extension | TextMate `scopeName` | Grammar File | HDI Build Plug-in | Target Platforms |
| :--- | :--- | :--- | :--- | :--- |
| `.hdbtextrule` | `source.hdbtextrule` | `syntaxes/hdbtextrule.tmLanguage.json` | `com.sap.hana.di.textrule` | `[XSC]` `[XSA]` `[HDI]` (Deprecated/Removed in `[CLOUD]`) |
| `.hdbtextinclude` | `source.hdbtextinclude` | `syntaxes/hdbtextinclude.tmLanguage.json` | `com.sap.hana.di.textrule.include` | `[XSC]` `[XSA]` `[HDI]` (Deprecated/Removed in `[CLOUD]`) |
| `.hdbtextlexicon` | `source.hdbtextlexicon` | `syntaxes/hdbtextlexicon.tmLanguage.json` | `com.sap.hana.di.textrule.lexicon` | `[XSC]` `[XSA]` `[HDI]` (Deprecated/Removed in `[CLOUD]`) |
| `.hdbtextconfig` | `text.xml.hana` | `syntaxes/hanaxml.tmLanguage.json` | `com.sap.hana.di.textconfig` | `[XSC]` `[XSA]` `[HDI]` (Deprecated/Removed in `[CLOUD]`) |
| `.hdbtextdict` | `text.xml.hana` | `syntaxes/hanaxml.tmLanguage.json` | `com.sap.hana.di.textdictionary` | `[XSC]` `[XSA]` `[HDI]` (Deprecated/Removed in `[CLOUD]`) |
| `.hdbtextminingconfig` | `text.xml.hana` | `syntaxes/hanaxml.tmLanguage.json` | `com.sap.hana.di.textminingconfig` | `[XSC]` (`.textminingconfig`), `[XSA]` `[HDI]` (`.hdbtextminingconfig`) |

A `.hdbtextlexicon` holds one word per line (no CGUL statements). A `.hdbtextinclude` holds CGUL statements for `#include`. Both use the CGUL grammar, which scopes a plain word as text.

The same resources can also be stored in a schema with `TEXT_CONFIGURATION_CREATE` (resource types `hdbtextconfig`, `hdbtextdict`, `hdbtextrule`, `hdbtextinclude`, `hdbtextlexicon`, `textminingconfig`; `docs/specs/grammars/sql-sqlscript.md` §4.15).

---

## 2. Lexical Tokens & Comments

> Source: SAP HANA Text Analysis Extraction Customization Guide, "CGUL Elements" § Comments, "CGUL Conventions", "Escape (\)", "Special Characters"

| Token Class | Pattern / Delimiter | TextMate Scope | Platform | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Line comment | `!` to the end of the line | `comment.line.exclamation.hdbtextrule` | `[XSC]` `[XSA]` `[HDI]` | Any unescaped `!`, also inside a token. `\!` is a literal `!`. |
| Double-quoted string | `"..."` | `string.quoted.double.hdbtextrule` | `[XSC]` `[XSA]` `[HDI]` | Key-value values (`scope="sentence"`), exact POS tags (`POS:"Adj"`), include file names. |
| Angle-bracket include path | `<ns::file.hdbtextinclude>` after `#include` / `#lexicon` | `string.unquoted.path.hdbtextrule` | `[XSC]` `[XSA]` `[HDI]` | The HDI reference includes rule and lexicon files this way. |
| Escape | `\` + special character | `constant.character.escape.hdbtextrule` | `[XSC]` `[XSA]` `[HDI]` | Special characters: `\ : ! ? ( ) . - [ ] { } \| * < > + % ~ , ^ @`. A blank is also escaped when it is meant literally. |
| Character classifier | `\p{ci}`, `\p{di}` | `keyword.operator.classifier.hdbtextrule` | `[XSC]` `[XSA]` `[HDI]` | Case-insensitive / diacritics-insensitive match of the item that follows. |
| Number | iterator bounds `{m}`, `{m,n}` | `keyword.operator.hdbtextrule` | `[XSC]` `[XSA]` `[HDI]` | `m` 1..9 for an exact count, `n` 0..99 in a range. |

- No other comment form exists. `//` and `--` are pattern characters (`HANA-SYN-005` at the start of a line, §5.6).
- `'` is an ordinary character (`<n't>`, `<it's>`). It starts no string.
- Rules are case-sensitive unless a classifier is used. Directive names (`#define`, `#subgroup`, `#group`) are ASCII letters, digits and `_`, and must be defined before they are used. A blank is required after a directive keyword and between key-value pairs.

---

## 3. Keywords by TextMate Scope

> Source: SAP HANA Text Analysis Extraction Customization Guide, "Including Files in a Rule File" … "Using Items in a Group or Subgroup"
> Source: SAP HANA Text Analysis Extraction Customization Guide, "Building Tokens", "Expression Markers Supported in CGUL"
> Source: SAP HANA Text Analysis Developer Guide, "Structure of the $TA Table" (TA_TYPE vs. part-of-speech table)

### 3.1 Directives `[XSC]` `[XSA]` `[HDI]`

<!-- wording: facts -->
| Scope | Directives |
| :--- | :--- |
| `keyword.control.import.hdbtextrule` | `#include`, `#lexicon` |
| `keyword.control.directive.hdbtextrule` | `#define`, `#subgroup`, `#group` |

- `#include` and `#lexicon` precede all other lines, and `#` is the first non-blank character of the line.
- `#define` names a character expression (no tokens), `#subgroup` a token pattern that is not output, `#group` a pattern whose matches are output as an entity, fact or relation. Default scope: the sentence.
- Group names (`entity.name.type.hdbtextrule`): `<name>`, `<name>@<subtype>` (subtype: `entity.name.type.subtype`), with the prefixes `DROP_` (the match is discarded when it wins overlap resolution) and `AA_` / `ZZ_` (higher / lower priority for matches of the same span). `DROP_` comes before a priority prefix (`DROP_AA_Name`).
- `#group <name> (key="value" ...)`: key-value pairs (`variable.parameter.attribute.hdbtextrule`) separated by blanks. Reserved keys: `scope` (`"sentence"` default, `"paragraph"`), `paragraph` (`"[1]"`, `"[1-4]"`, `"[1-3, 6, 9]"`, `"[4-L]"`, `L` = last paragraph). Any other key is user-defined and returned with each match.

### 3.2 Token Fields (`support.type.property-name.hdbtextrule`) `[XSC]` `[XSA]` `[HDI]`

A token is `<literal, STEM:<stem>, POS:<pos>>`. All three fields are optional and comma-separated, and only `STEM` and `POS` have a keyword (upper case, followed by `:`). An omitted field matches anything (`.+`, any stem, any POS).

- `literal` and `STEM` take any CGUL operator. `POS` takes only alternation (`|`) and string negation (`~( ... )`).
- `POS:Adj` matches the tag and all of its expansions (`Adj-Sg`, `Adj-Pl`). `POS:"Adj"` matches exactly. Each exact value is quoted on its own: `POS:"Adj"|"Punct"`, not `POS:"Adj|Punct"`.
- Umbrella POS tags (`constant.language.pos-tag.hdbtextrule`, scoped only after `POS:`). The guides list them in the `$TA` table mapping, and the full per-language lists are in the Language Reference Guide, which is not in the SAP guides:

<!-- wording: facts -->
```text
Abbr Adj Adv Art Aux Conj Det Interj Modal Nn Num Part Prep Pron Prop Punct Symb V
```

- Placeholder tokens: `<>` (any token), `<>*`, `<>?`, `<>+`.

### 3.3 Expression Markers (`keyword.control.marker.hdbtextrule`) `[XSC]` `[XSA]` `[HDI]`

<!-- wording: facts -->
| Marker | Form | Pairing |
| :--- | :--- | :--- |
| Paragraph | `[P] ... [/P]` | pairing optional |
| Sentence | `[SN] ... [/SN]` | paired |
| Noun phrase | `[NP] ... [/NP]` | paired |
| Clause, clause container | `[CL] ... [/CL]`, `[CC] ... [/CC]` | paired |
| Output delimiter | `[OD] ... [/OD]`, `[OD <label>]`, `[OD name="<label>"]` | paired |
| Entity | `[TE <type>]`, `[TE name="<type>"]`, types joined by `\|`, with `@<subtype>` | paired |
| Unordered list | `[UL] <e1>, <e2>, ... [/UL]` | paired, once per rule |

Markers are invalid inside `[...]`, `{...}` and `<...>`, and in `#define`. Markers use the shortest match. `[UC]` (unordered contiguous list) is only named among the places where `[OD]` is invalid and has no topic of its own.

### 3.4 Operators `[XSC]` `[XSA]` `[HDI]`

<!-- wording: facts -->
| Group | Operators |
| :--- | :--- |
| Standard | `.` any character, `\|` alternation (needs two operands, not first in an expression), `\` escape, `^` character negation, `~( ... )` string negation, `-` subtraction (`house.* - .*wife`), `\p{ci}` / `\p{di}` classifier |
| Iteration | `?`, `*`, `+`, `{m}`, `{m,n}`. Inside a token they repeat characters (`<(ab){2}>` = `abab`), after a token they repeat tokens (`<ab>{2}`). |
| Grouping | `[ ... ]` character class with `-` ranges (no blanks, no special characters inside), `( ... )` item grouper, `{ ... }` a directive written over several lines |
| Item reference | `%(<name>)` (`variable.other.item.hdbtextrule`): a `#define`, `#subgroup` or `#group` item, inside a token for a `#define` (`<%(Digit)+>`), bare for an item that already is a token (`%(Parcel)`) |
| Match filters | after `<expr>*` / `<expr>+`: `?` shortest match, `*` all matches (`<>*?`, `<>**`); longest match is the default |

Precedence, highest first: `%`, `\`, `{} <> []`, `()`, `\p`, `^ ~`, `-`, `* + ?`, concatenation, `|`.

---

## 4. Embedded Language Injections

- `.hdbtextconfig`, `.hdbtextdict`, and `.hdbtextminingconfig` delegate to `text.xml` via `syntaxes/hanaxml.tmLanguage.json`.
- `.hdbtextinclude` and `.hdbtextlexicon` include `source.hdbtextrule`.

---

## 5. Complete EBNF / BNF Productions

### 5.1 CGUL Grammar (`.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon`) `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Text Analysis Extraction Customization Guide, "CGUL Elements" … "List Filter (*)", "Common Syntax Errors in Custom Rules"

```ebnf
cgul_file      ::= { import_line } { statement | comment | blank_line } ;
import_line    ::= ( include_line | lexicon_line ) [ comment ] ;
include_line   ::= "#include" ws ( "<" file_name ">" | '"' file_name '"' ) ;
lexicon_line   ::= "#lexicon" ws name ws ( '"' file_name '"' | "<" file_name ">" ) ;
statement      ::= ( define | subgroup | group ) [ comment ] ;
define         ::= "#define" ws name ":" char_expr ;
subgroup       ::= "#subgroup" ws name ":" body ;
group          ::= "#group" ws group_name [ "(" key_value { ws key_value } ")" ] ":" body ;
group_name     ::= [ "DROP_" ] [ "AA_" | "ZZ_" ] name [ "@" name ] ;
key_value      ::= name "=" '"' value '"' ;
body           ::= expression | "{" expression "}" ;          (* braces: written over several lines *)

expression     ::= sequence { "|" sequence } ;
sequence       ::= term { term } ;
term           ::= [ classifier ] item [ iterator [ match_filter ] ] ;
item           ::= token
                 | "%(" name ")"
                 | "(" expression ")"
                 | marker_open expression marker_close
                 | "[UL]" expression { "," expression } "[/UL]"
                 | "[P]" ;                                   (* [/P] may be left out *)
token          ::= "<" [ field { "," field } ] ">" ;           (* "<>": any token *)
field          ::= char_expr                                  (* literal *)
                 | "STEM" ":" char_expr
                 | "POS" ":" pos_list ;
pos_list       ::= pos_value { "|" pos_value } | "~(" pos_value { "|" pos_value } ")" ;
pos_value      ::= pos_tag | '"' pos_tag '"' ;
marker_open    ::= "[" marker [ ws ( name | name "=" '"' value '"' | type_list ) ] "]" ;
marker_close   ::= "[/" marker "]" ;
marker         ::= "SN" | "NP" | "CL" | "CC" | "OD" | "TE" | "P" ;
type_list      ::= name [ "@" name ] { "|" name [ "@" name ] } ;

char_expr      ::= char_seq { "|" char_seq } | char_expr "-" char_expr ;
char_seq       ::= { char_item [ iterator ] } ;
char_item      ::= literal_char | "\" special_char | "." | "^" char_item | "~(" char_expr ")"
                 | "[" range_item { range_item } "]" | "(" char_expr ")" | "%(" name ")" | classifier char_item ;
range_item     ::= char | char "-" char ;
classifier     ::= "\p{ci}" | "\p{di}" ;
iterator       ::= "?" | "*" | "+" | "{" digit "}" | "{" number "," number "}" ;
match_filter   ::= "?" | "*" ;                                (* only after "*" or "+" *)
comment        ::= "!" { any_char_except_newline } ;
```

**Constraints** (not expressible in the productions; the compiler reports most of them, _Common Syntax Errors in Custom Rules_ lists the ones it cannot see):

- A token holds one word: `<German><Shepherd>`, not `<German Shepherd>`. A blank between tokens does not matter.
- An item that already is a token is used bare: `%(COLOR)`, never `<%(COLOR)>`. A `#define` item is used inside a token: `<%(Digit)+>`.
- A bare word outside `<...>` is a character sequence, not a token (`#subgroup D: bulldog` matches no token).
- `#define` and lexicon entries are single words. Multi-word alternatives need `#subgroup` / `#group`.
- A name referenced without `%( )` (`<.*gueSZ>`) silently means its letters. The compiler cannot detect this.
- Classifiers do not combine with ranges, negation, subtraction, wildcards, or `POS` values.
- Names from an included file cannot be redefined.

### 5.2 `.hdbtextdict` Dictionary XSD `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Text Analysis Extraction Customization Guide, "Dictionary XSD", "Dictionary Source Format", "Generating Predictable (Standard) Variants" … "Wildcard Usage"

Namespace `http://www.sap.com/ta/4.0` (`xmlns` on the root). Encoding is UTF-8 unless the XML declaration says otherwise.

```ebnf
dictionary            ::= "<dictionary" [ "transient=" bool ] [ "case-sensitive=" bool ]
                          [ "uninflected=" bool [ "uninflected_language=" language ] ] ">"
                          { define_variant_gen } entity_category { entity_category | define_variant_gen }
                          "</dictionary>" ;
define_variant_gen    ::= "<define-variant_generation" "type=" name ">" pattern { pattern } "</define-variant_generation>" ;
pattern               ::= "<pattern" "string=" wildcard_expr ">" generate { generate } "</pattern>" ;
generate              ::= "<generate" "string=" template "/>" ;
entity_category       ::= "<entity_category" "name=" category ">" entity_name { entity_name } "</entity_category>" ;
entity_name           ::= "<entity_name" "standard_form=" text [ "uid=" text ]
                          ( "/>" | ">" { variant | query_only | variant_generation } "</entity_name>" ) ;
variant               ::= "<variant" "name=" text [ "type=" text ] "/>" ;
query_only            ::= "<query_only" "name=" text [ "type=" text ] "/>" ;
variant_generation    ::= "<variant_generation" "type=" ( '"standard"' | custom_type )
                          [ "language=" language ] [ "base_text=" text ] "/>" ;
```

- `category` is case-sensitive and may name a built-in type with a subtype (`ORGANIZATION@COMMERCIAL`). `standard_form` is unique within its category, and a variant `name` within its entity.
- `language` is lower case (`"english"`; default English, or the compiler's language). `uninflected="true"` requires `uninflected_language`.
- `transient="true"`: the matches are available to CGUL `[TE]` markers but are not output.
- Entity names may contain the wildcards `*` (zero or more tokens) and `?` (one token). They match whole tokens.

### 5.3 `.hdbtextconfig` Configuration `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Text Analysis Developer Guide, "Text Analysis Configuration File Syntax" … "PreProcessor"

```ebnf
config_doc      ::= "<tasdk-configuration" 'xmlns="http://www.sap.com/ta/config/4.0"' ">"
                    { configuration } "</tasdk-configuration>" ;
configuration   ::= "<configuration" "name=" section [ "based-on=" section ] ( "/>" | ">" { property } "</configuration>" ) ;
property        ::= "<property" "name=" property_name "type=" prop_type ">" value_elems "</property>" ;
prop_type       ::= '"string"' | '"string-list"' | '"boolean"' | '"integer"' ;
value_elems     ::= "<string-value>" text "</string-value>"
                  | { "<string-list-value>" text "</string-list-value>" }
                  | "<boolean-value>" ( "true" | "false" ) "</boolean-value>"
                  | "<integer-value>" integer "</integer-value>" ;
```

Every section must be present, even without properties, exactly as named:

<!-- wording: facts -->
| Section (`name=`) | Properties |
| :--- | :--- |
| `SAP.TextAnalysis.AnalysisModel.AggregateAnalyzer.Aggregator` | `Analyzers` (string-list of the analyzer section names below) |
| `CommonSettings` | — (base of the analyzer sections, `based-on="CommonSettings"`) |
| `SAP.TextAnalysis.DocumentAnalysis.FormatConversion.FormatConversionAnalyzer.FC` | — |
| `SAP.TextAnalysis.DocumentAnalysis.StructureAnalysis.StructureAnalyzer.SA` | `MinimumInputLength`, `EvaluationSampleSize`, `MinimumConfidence` (integer) |
| `SAP.TextAnalysis.DocumentAnalysis.LinguisticAnalysis.LinguisticAnalyzer.LX` | `GetTokenStem`, `EnableStemGuesser`, `GetTokenPartOfSpeech`, `DisambiguatePartOfSpeech`, `DisambiguateStem`, `EnableCustomDictionaries` (boolean), `VariantString` (string) |
| `SAP.TextAnalysis.DocumentAnalysis.Extraction.ExtractionAnalyzer.TF` | `ExtractionRules`, `Dictionaries`, `NormalizerList` (string-list), `AllDictionaryMatches`, `TemporalInference` (boolean) |
| `SAP.TextAnalysis.DocumentAnalysis.GrammaticalRoles.GrammaticalRoleAnalyzer.GRA` | `InputEntityCategories` (string-list), `EnableDependencyParser` (boolean) |
| `PreProcessor` | `EntityTypes` (string-list), `OutputMetadata`, `OutputLinguisticTokens`, `OutputExpandedTypes` (boolean) |

`ExtractionRules` and `Dictionaries` name compiled `.hdbtextrule` / `.hdbtextdict` resources.

### 5.4 `.hdbtextminingconfig` Configuration `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Text Mining Developer Guide, "Configuration File Syntax", "Configuration Properties"

```ebnf
tm_config   ::= "<textmining-configuration" 'xmlns="http://www.sap.com/textmining/config/1.0"' ">"
                [ "<properties>" { "<property" "name=" tm_property ">" [ text ] "</property>" } "</properties>" ]
                [ "<stopwords>" [ "<generic>" { stopword } "</generic>" ] { "<" iso_639_1 ">" { stopword } "</" iso_639_1 ">" } "</stopwords>" ]
                "</textmining-configuration>" ;
stopword    ::= "<stopword>" text "</stopword>" ;
```

<!-- wording: facts -->
| Property | Values |
| :--- | :--- |
| `documentRestriction` | SQL condition on the reference documents |
| `termTypeRestriction` | comma-separated term types |
| `language` | `EN`, `DE`, ... (empty: unspecified) |
| `mimeType` | MIME type (empty: unspecified) |
| `termColumn` | `TA_TOKEN`, `TA_NORMALIZED`, `TA_STEM` |
| `tfWeighting` | `DEFAULT`, `TF` (default), `LTF`, `SQRT`, `CONSTANT` |
| `idfWeighting` | `DEFAULT`, `IDF` (default), `LINEAR`, `SQRT`, `CONSTANT` |
| `minDocFrequency`, `maxDocFrequency`, `minTermFrequency`, `maxTermFrequency` | integer (defaults 1 / -100; negative: percent) |
| `top` | integer (default 12) |
| `similarityFunction` | `COSINE` (default), `JACCARD`, `DICE`, `OVERLAP` |
| `kNN` | integer (default 0) |
| `threshold` | 0.0 .. 1.0 (default 0.0) |
| `checkDuplicates` | boolean |
| `maxTokensPhrase`, `maxThreads` | integer, deprecated |
| `cacheSize`, `hashMapSize`, `lockTimeout`, `forceInitialize` | accepted on 2.0 SPS 08, not described in the guide |

The activation of a `.textminingconfig` checks the file against a schema. On 2.0 SPS 08 `[XSC]`:

- `properties` and `stopwords` may be left out, and stand in this order. The name of a property and the language of a stop word list have to be known.
- The values of the properties are not checked.
- 8100492: no XML. 8100494: another root element, another namespace, or an unknown name.

### 5.5 `$TA_<index>` Result Table `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Text Analysis Developer Guide, "Structure of the $TA Table"

A fulltext index with `TEXT ANALYSIS ON` creates `"$TA_<index_name>"`: the key columns of the source table, then `TA_RULE` `NVARCHAR(200)` (key: `LXP`, `Entity Extraction`, `Normalization`, `Grammatical Role`, `Metadata`), `TA_COUNTER` `BIGINT` (key), `TA_TOKEN` `NVARCHAR(250)`, `TA_LANGUAGE` `NVARCHAR(2)`, `TA_TYPE` `NVARCHAR(100)`, `TA_TYPE_EXPANDED` `NVARCHAR(200)`, `TA_NORMALIZED` `NVARCHAR(250)`, `TA_STEM` `NVARCHAR(300)`, `TA_PARAGRAPH` `INTEGER`, `TA_SENTENCE` `INTEGER`, `TA_CREATED_AT` `TIMESTAMP`, `TA_OFFSET` `BIGINT`, `TA_PARENT` `BIGINT`. A source key column with one of these names makes `CREATE FULLTEXT INDEX` fail. `TA_ANALYZE` returns the same annotations for a single document (`sql-sqlscript.md` §4.15).

### 5.6 Offline Checks

`src/analyzer/artifact-syntax.ts` (`docs/specs/diagnostics/syntax-rules.md`):

- `HANA-SYN-001`: unterminated `"..."` string. Strings end at the end of the line.
- `HANA-SYN-003`: unbalanced `( )` / `{ }`, and single-line `< >` tokens and `[ ]` classes and markers. An unescaped `!` inside a token starts a comment, so the token is unclosed. A second `<` inside a token, or a second unescaped `[` inside `[...]`, leaves the first one unclosed.
- `HANA-SYN-005`: `//` or `--` at the start of a line. Message `'//' does not start a comment in CGUL; comments start with '!'.`, QuickFix `Replace '//' with '!'`.
- `HANA-SYN-021`: a misspelled directive (`#inclde`, `#subgrop`) at the start of a line, with a typo QuickFix. Any other `#word` is not reported.

The XML files (`.hdbtextconfig`, `.hdbtextdict`, `.hdbtextminingconfig`) get the XML checks of `hana-xml.md` §5. Their element and property names (§5.2–§5.4) are not validated yet.

---

## 6. Canonical Formatting Rules (Phase 2)

1. **Directives:**
   - `#include` and `#lexicon` directives are placed at the top of the file, one per line, at indent level `0`.
   - `#define` items follow the imports, with a single space after `:`.
   - `#group` declarations start at column `0`, preceded by a blank line.
2. **Multi-line directives:** a directive written over several lines puts `{` and `}` on lines of their own at indent level `0` and indents the expression by `+1` level (4 spaces or 1 tab).
3. **Token Spacing:**
   - Adjacent `<...>` tokens, `%(item)` references and markers are separated by a single space. Quantifiers and match filters (`+`, `*`, `?`, `{m,n}`, `*?`) attach to their preceding item without whitespace.
   - A `!` comment is never moved or merged with the next line: everything after `!` belongs to the comment.

---

## 7. Corrections

The earlier revision listed constructs that none of the three text guides, the HDI reference or the migration guide define. A search of all the SAP guides (each form; HDI, Text Analysis, Text Mining, Search and migration guides read) found no definition, example or mention:

| Removed | Replaced by |
| :--- | :--- |
| `//`, `--` and `/* ... */` comments | `!` comments (§2) |
| `'...'` strings | `'` is a plain character |
| Directives `#index`, `#feature`, `#category`, `#priority`, `#language`, `#encoding`, `#version` | the five directives of §3.1 |
| Token prefixes `ORTH`, `TOKEN`, `TYPE`, `SUBTYPE`, `LEMMA`, `NORM`, `TAG`, `FEAT`, `LANG`, `REGEXP`, `LEXICON` | the token fields literal, `STEM`, `POS` (§3.2) |
| Penn Treebank tags (`NN`, `VBD`, `JJ`, ...) | the umbrella tags of §3.2 |
| `!` / `~` as token negation, `=` / `!=` / `~=` comparisons | `^` and `~( ... )` (§3.4) |
| Slot bindings `[label]:`, action blocks `=> { ... }` / `-> { ... }`, `$slot` variables | `[OD <label>]` output delimiters (§3.3) |
| Attribute names (`type`, `case`, `stemming`, `output`, ...) and comma-separated attribute lists | `scope`, `paragraph` and user-defined keys, blank-separated (§3.1) |
| `.hdbtextdict` attributes `case_sensitive`, `default_language`, `variant_generation` types `full` / `none` | the XSD of §5.2 |
| `.hdbtextconfig` root `<configuration>`, `<list>` values, sections `FormatConversion`, `LinguisticAnalysis`, ... | the root, value elements and section names of §5.3 |

The grammar (`scripts/build-grammars.js`), the offline checks, the HDI sample (`samples/hdi/rules.hdbtextrule`) and the tests follow §2–§5.
