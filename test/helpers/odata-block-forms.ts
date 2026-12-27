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
];

/** SAP HANA rejects these too, but the analyzer does not report them. */
export const UNREPORTED_BLOCK_FORMS: readonly string[] = [
  `${S} service { }`,
  `; service { }`,
  `service { } ${S} ${S}`,
  `service { } ${A} ${A}`,
  `service { } annotations { ${S} }`,
  'service { ; }',
];
