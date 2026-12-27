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
];

/** Services with one keyword in another letter case, and where it starts. */
export const WRONG_CASE_FORMS: readonly { readonly form: string; readonly at: number; readonly word: string; readonly keyword: string }[] = KEYWORD_TEXTS.flatMap((text, t) =>
  [...text.matchAll(/"[^"]*"|[A-Za-z][\w-]*/g)]
    .filter(({ 0: word }, i, words) => word[0] !== '"' && words.findIndex((w) => w[0] === word) === i && !KEYWORD_TEXTS.slice(0, t).some((other) => other.split(/[^\w-]+/).includes(word)))
    .map(({ 0: keyword, index: at }) => {
      const word = keyword === keyword.toUpperCase() ? keyword.toLowerCase() : keyword.toUpperCase();
      return { form: text.slice(0, at) + word + text.slice(at + keyword.length), at, word, keyword };
    })
);
