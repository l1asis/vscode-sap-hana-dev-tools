/** OData services by the order of their blocks, and whether SAP HANA 2.0 SPS 08 activates them (`xsodata.md` §5.1). */

const S = 'settings { support null; }';
const A = 'annotations { enable OData4SAP; }';

export const VALID_BLOCK_FORMS: readonly string[] = [
  'service { }',
  `service { } ${S}`,
  `service { } ${A}`,
  `service { } ${A} ${S}`,
  `service { } /* a */ ${A} // b\n/* c */ ${S} // d`,
  'service { } annotations { } settings { }',
];

/** Each form with the text of its findings. */
export const REJECTED_BLOCK_FORMS: readonly (readonly [form: string, ...marked: string[]])[] = [
  [`service { ${S} }`, 'settings'],
  [`service { ${S}; }`, 'settings'],
  [`service { ${S} /* a */ ; }`, 'settings'],
  [`service { ${A} }`, 'annotations'],
  [`service { ${A}; }`, 'annotations'],
  [`service { ${A} ${S} }`, 'annotations', 'settings'],
  [`service { ${S} } ${A}`, 'settings'],
  [`service { } ${S} ${A}`, 'annotations'],
  [`service { } /* a */ ${S} // b\n${A}`, 'annotations'],
  ['service { };', ';'],
  ['service { } /* a */ ; // b', ';'],
  [`service { }; ${S}`, ';'],
  [`service { } ${S};`, ';'],
  [`service { } ${A}; ${S}`, ';'],
  [`service { }; ${A} // a\n; ${S};;`, ';', ';', ';', ';'],
  [`; service { }`, ';'],
  [`${S} service { }`, 'settings'],
  [`${A}\n\nservice { } ${S}`, 'annotations'],
  [`${S} /* a */ ; service { } ${A}`, 'settings', ';'],
  [`service { } annotations { ${S} }`, 'settings'],
  [`service { } settings { ${A}; }`, 'annotations'],
  ['service { ; }', ';'],
  ['service { } settings { support null;; }', ';'],
  ['service { } annotations { ; enable OData4SAP; }', ';'],
];

/** Forms with a second block of the same name: each finding has no QuickFix. */
export const DOUBLE_BLOCK_FORMS: readonly (readonly [form: string, ...marked: string[]])[] = [
  [`service { } ${S} ${S}`, 'settings'],
  [`service { } ${A} ${A}`, 'annotations'],
  ['service { } service { }', 'service'],
  [`service { ${S} } ${S}`, 'settings'],
  [`service { ${S} ${S} }`, 'settings', 'settings'],
  [`service { } ${A} ${S} ${A}`, 'annotations'],
];

const E = 'entity "SYS"."DUMMY" as "A"';
/** Each keyword in the letter case that it needs. SAP HANA activates some of them, and rejects none for its syntax. */
export const KEYWORD_TEXTS: readonly string[] = [
  `service namespace "x" { ${E} without ("DUMMY") keys generate local "G" concurrencytoken; }`,
  `service { ${E} with ("DUMMY") key generate local "G" aggregates always (SUM of "DUMMY", AVG of "B", MIN of "C", MAX of "D"); }`,
  `service { ${E} key ("DUMMY") parameters via key and entity "P" results property "R"; }`,
  `service { ${E} keys generate local "G" create forbidden update using "x::y" delete events (before "x::a", after "x::b", precommit "x::c", postcommit "x::d"); }`,
  `service { ${E} keys generate local "G" navigates ("N" as "B" from principal); association "N" with referential constraint principal "A"("G") multiplicity "1" dependent "A"("G") multiplicity "1" storage on principal; association "M" principal "A"("G") multiplicity "1" dependent "A"("G") multiplicity "1" no storage; association "L" principal "A"("G") multiplicity "*" dependent "A"("G") multiplicity "*" over "x::T" principal ("A") dependent ("B"); }`,
  'service { } annotations { enable OData4SAP; } settings { support null; content cache-control "no-store"; metadata cache-control "no-store"; }',
  `service { metadata using "x::y"; ${E} keys generate local "G" retain order; }`,
];

const SCOPES = 'create ("a.C"), read ("a.R"), update ("a.U"), delete ("a.D")';
/** The clauses of `xsodata.md` §5.2 as XS Advanced takes them. The parser of `@sap/xsodata` 8.5.0 reads each text. */
export const XSA_CLAUSE_TEXTS: readonly string[] = [
  `service { ${E} key generate local "G" aggregates always (SUM of "A", COUNT of "DUMMY"); }`,
  `service { ${E} concurrencytoken ("DUMMY") retain order navigates ("N" as "B" from principal) expand via global temporary table create forbidden; association "N" principal "A"("DUMMY") multiplicity "1" dependent "A"("DUMMY") multiplicity "1"; }`,
  `service { metadata using "x::y"; scopes (${SCOPES}, debug ("a.X")); ${E} update forbidden scopes (read ("a.S"), delete ("a.T")); }`,
  `service { ${E} delete forbidden admindata add created by, skip modified at; }`,
  'service { } settings { admindata add created by, add created at, add modified by, add modified at; limits max_records = 5, max_body_size = 5mb; noDimensionAnnoOnTextProperty true; }',
];

interface WrongCaseForm {
  readonly form: string;
  readonly at: number;
  readonly word: string;
  readonly keyword: string;
}
/** `texts` with one keyword in another letter case, and where it starts; `true` is no keyword. */
const inWrongCase = (texts: readonly string[]): readonly WrongCaseForm[] => texts.flatMap((text, t) =>
  [...text.matchAll(/"[^"]*"|\b[A-Za-z][\w-]*/g)]
    .filter(({ 0: word }, i, words) => word[0] !== '"' && word !== 'true' && words.findIndex((w) => w[0] === word) === i && !texts.slice(0, t).some((other) => other.split(/[^\w-]+/).includes(word)))
    .map(({ 0: keyword, index: at }) => {
      const word = keyword === keyword.toUpperCase() ? keyword.toLowerCase() : keyword.toUpperCase();
      return { form: text.slice(0, at) + word + text.slice(at + keyword.length), at, word, keyword };
    })
);
export const WRONG_CASE_FORMS = inWrongCase(KEYWORD_TEXTS);
export const XSA_WRONG_CASE_FORMS = inWrongCase(XSA_CLAUSE_TEXTS);

/** Services with a `^` before the word that SAP HANA 2.0 SPS 08 rejects (`xsodata.md` §3.2). */
const rejectedAt = (marked: readonly string[]): readonly { readonly form: string; readonly at: number }[] =>
  marked.map((text) => ({ form: text.replace('^', ''), at: text.indexOf('^') }));

/** `etag`, which is no keyword on any platform. */
export const ETAG_FORMS = rejectedAt([`service { ${E} ^etag; }`, `service { ${E} key ("DUMMY") ^etag ("DUMMY"); }`, `service { ${E} key ("DUMMY") ^ETag; }`]);

/** The settings that only XS Advanced has. */
export const XSA_SETTING_FORMS = rejectedAt([
  'service { } settings { ^hints null; }',
  'service { } settings { ^hints "NO_CALC_VIEW_UNFOLDING"; }',
  'service { } settings { ^limits max_records = 5; }',
  'service { } settings { support null; ^limits max_records = 10, max_expanded_records = 30; }',
]);

/** The clauses that only XS Advanced has (`xsodata.md` §5.2). */
export const XSA_CLAUSE_FORMS = rejectedAt([
  `service { ${E} key generate local "G" aggregates always (^COUNT of "DUMMY"); }`,
  `service { ${E} key generate local "G" aggregates always (SUM of "DUMMY", ^COUNT of "DUMMY"); }`,
  `service { ${E} ^expand via global temporary table; }`,
  `service { ^scopes (${SCOPES}); ${E}; }`,
  `service { ${E} create forbidden ^scopes (read ("a.R")); }`,
  `service { ${E} ^admindata add created by; }`,
  'service { } settings { ^admindata add created by, skip modified at; }',
  'service { } settings { ^limits max_body_size = 5mb; }',
  'service { } settings { ^noDimensionAnnoOnTextProperty true; }',
]);

/** Where `retain order` can stand: the two platforms differ (`xsodata.md` §5.2). */
const NAVIGATION = 'navigates ("N" as "B" from principal)';
const LINK = 'association "N" principal "A"("DUMMY") multiplicity "1" dependent "A"("DUMMY") multiplicity "1";';
export const RETAIN_ORDER_FORMS = {
  xsc: [`service { ${E} key generate local "G" retain order create forbidden; }`, `service { ${E} key generate local "G" ${NAVIGATION} retain order; ${LINK} }`],
  rejected: rejectedAt([
    `service { ${E} key generate local "G" retain order ^${NAVIGATION}; ${LINK} }`,
    `service { ${E} key generate local "G" retain order ^aggregates always (SUM of "DUMMY"); }`,
    `service { ${E} key generate local "G" retain order ^concurrencytoken; }`,
    `service { ${E} key generate local "G" create forbidden ^retain order; }`,
  ]),
};

/** Other words that are no keywords on any platform. */
export const NO_KEYWORD_FORMS = rejectedAt([
  `service { ${E} ^omitting ("DUMMY"); }`,
  `service { ${E} ^omit ("DUMMY"); }`,
  `service { ${E} keys generate local "G" ^link forbidden; }`,
  `service { ${E} keys generate local "G" create forbidden update forbidden delete forbidden ^link using "x::y"; }`,
  `service { ${E} keys generate local "G" create events (^for "x::a"); }`,
  `service { ${E} ^join "x::T"; }`,
  `service { ${E} ^use "x::T"; }`,
  `service { ${E} ^default; }`,
  'service { } annotations { ^disable OData4SAP; }',
  'service { } settings { ^use null; }',
  'service { } settings { ^default null; }',
]);
