import { zipSync, strToU8 } from './vendor/fflate.js';

// Write only the OOXML parts used by
// these tables. Text stays inline, formulas come exclusively from this module.
const xml = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNs = 'http://schemas.openxmlformats.org/package/2006/';
const prefix = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const columns = 'ABCDEF';
function styles(symbol) {
  const fonts = [
    ['20262D', 10],
    ['FFFFFF', 14, true],
    ['FFFFFF', 10, true],
    ['99350D', 10, true],
    ['154F8A', 10],
    ['166047', 10, true],
    ['444E59', 10],
    ['14181F', 10, true],
  ].map(
    ([color, size, bold]) =>
      `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Arial"/></font>`
  );
  const fills = ['none', 'gray125', '101318', 'FFEBE1', 'EEF1F4', 'E2F3EC', '313943', 'FFFFFF'].map((c, i) =>
    i < 2
      ? `<fill><patternFill patternType="${c}"/></fill>`
      : `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`
  );
  const currency =
    '&quot;' +
    symbol +
    '&quot;#,##0.00;[Red](&quot;' +
    symbol +
    '&quot;#,##0.00);&quot;' +
    symbol +
    '&quot;0.00';
  // Named styles keep formatting separate from formulas and cell values.
  const formats = {
    body: [0, 7],
    title: [1, 2],
    mast: [2, 2],
    section: [3, 3],
    header: [2, 6],
    number: [0, 4, 1],
    decimal: [0, 4, 2],
    amount: [0, 4, 164],
    input: [4, 4, 1],
    rate: [4, 4, 164],
    note: [6, 7],
    checked: [5, 5],
    total: [7, 3, 164],
    strong: [7, 3],
    label: [7, 4],
    link: [5, 4, 164],
    ratio: [0, 4, 10],
    value: [5, 4, 1],
  };
  const xfs = Object.values(formats).map(
    ([font, fill, num = 0]) =>
      `<xf xfId="0" fontId="${font}" fillId="${fill}" borderId="0" numFmtId="${num}" applyFont="1" applyFill="1" applyAlignment="1" applyNumberFormat="1"><alignment vertical="center" horizontal="${num ? 'right' : 'left'}" indent="1" wrapText="${num ? 0 : 1}"/></xf>`
  );
  return {
    keys: Object.keys(formats),
    content: `<styleSheet xmlns="${main}">
    <numFmts count="1"><numFmt numFmtId="164" formatCode="${currency}"/></numFmts>
    <fonts count="${fonts.length}">${fonts.join('')}</fonts>
    <fills count="${fills.length}">${fills.join('')}</fills>
    <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`,
  };
}

function sheet(report, keys, title) {
  const { us, info, dated } = report;
  const rows = [],
    merges = [];
  const row = (values, height = 24) => {
    const n = rows.length + 1;
    const cells = values.map(([v, s = 'body', formula], j) => {
      const ref = columns[j] + n,
        style = keys.indexOf(s);
      if (style < 0) throw Error('Unknown cell style');
      if (typeof v === 'string')
        return `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${xml(v)}</t></is></c>`;
      if (!Number.isFinite(v)) throw Error('Missing numeric result');
      return `<c r="${ref}" s="${style}">${formula ? '<f>' + xml(formula) + '</f>' : ''}<v>${v}</v></c>`;
    });
    rows.push(`<row r="${n}" ht="${height}" customHeight="1">${cells.join('')}</row>`);
  };
  const line = (text, s = 'note', height = 26) => {
    const n = rows.length + 1;
    merges.push(`<mergeCell ref="A${n}:F${n}"/>`);
    row([[text, s]], height);
  };
  const head = (...labels) =>
    row(
      labels.map((t) => [t, 'header']),
      30
    );
  const gap = () => row([], 9);
  line('TRACEPROOF     /     ' + info.name.toUpperCase() + '     /     ' + info.currency, 'mast', 24);
  line(title, 'title', 34);
  line(
    dated +
      (report.custom
        ? '     /     Your business data     /     '
        : '     /     Illustrative weekly data     /     ') +
      report.selection,
    'note'
  );
  function end(bars = '') {
    const widths = report.custom ? [29, 16, 19, 21, 19, 19] : [28, 17, 17, 17, 17, 19];
    return `<worksheet xmlns="${main}">
      <sheetPr><tabColor rgb="${bars ? 'FFFF682F' : 'FF313943'}"/><pageSetUpPr fitToPage="1"/></sheetPr>
      <dimension ref="A1:F${rows.length}"/>
      <sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>
      <sheetData>${rows.join('')}</sheetData>
      <mergeCells count="${merges.length}">${merges.join('')}</mergeCells>
      ${bars ? `<conditionalFormatting sqref="${bars}"><cfRule type="dataBar" priority="1"><dataBar minLength="0" maxLength="100"><cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="FFFF9665"/></dataBar></cfRule></conditionalFormatting>` : ''}
      <pageMargins left="0.32" right="0.32" top="0.4" bottom="0.5" header="0.2" footer="0.22"/>
      <pageSetup paperSize="${us ? 1 : 9}" orientation="portrait" fitToWidth="1" fitToHeight="1"/>
      <headerFooter><oddFooter>&amp;LTRACEPROOF    /    ${report.receipt.slice(0, 12)}&amp;R&amp;P</oddFooter></headerFooter>
    </worksheet>`;
  }
  return { row, line, head, gap, end };
}

function inputs(r, keys) {
  const { row, line, head, gap, end } = sheet(r, keys, 'Business data');
  const { rules, items, start, us } = r;
  line('01    /    Rates and quantity limits per week', 'section');
  head('Item', 'Unit', us ? 'Contribution per unit' : 'Cost per crate', 'Minimum', 'Maximum', 'Whole units');
  items.forEach((i) =>
    row([[i.name, 'label'], [i.unit], [i.coeff, 'rate'], [i.min, 'input'], [i.max, 'input'], ['Required']])
  );
  gap();
  line('02    /    Resource use per item and weekly limits', 'section');
  head('Rule', 'Unit', items[0].name, items[1].name, 'Direction', 'Selected limit');
  rules.forEach((c) =>
    row([
      [c.name, 'label'],
      [c.unit],
      ...items.map((i) => [c.coeffs[i.id], 'input']),
      [c.minimum ? 'At least' : 'Up to'],
      [c.limit, 'input'],
    ])
  );
  gap();
  line('03    /    Starting assumptions', 'section');
  line(
    `The starting plan uses ${start.limit} ${r.info.unit}. All other limits and unit rates stay the same.`
  );
  line(
    us
      ? 'Maximize weekly contribution within the time and order limits.'
      : 'Minimise packing cost first, then minimise handling time among equally priced mixes.'
  );
  line(r.limitations, 'note', 35);
  gap();
  line('04    /    Mathematical verification at export', 'section');
  line('Proof verified against the original sample inputs. ' + r.verification, 'checked', 34);
  line('Decision certificate SHA-256');
  line(r.receipt, 'note', 28);
  line('Use the original JSON files from Advanced Technical Downloads to check the certificate.', 'note', 34);
  return end();
}

function decisions(r, keys) {
  const { row, line, head, gap, end } = sheet(r, keys, 'Decision tables');
  const { items, start, rules, amount, us } = r;
  line('01    /    ' + r.info.metric + ' in ' + r.info.currency, 'section');
  head(
    'Item',
    'Start qty',
    'Selected qty',
    us ? 'Per unit' : 'Per crate',
    us ? 'Contribution' : 'Packing cost',
    'Share'
  );
  items.forEach((item, i) => {
    const n = 6 + i;
    row([
      [item.name, 'label'],
      [start.items[i].quantity, 'input'],
      [item.quantity, 'input'],
      [item.coeff, 'link', `'Business data'!C${n}`],
      [item.impact, 'amount', `C${n}*D${n}`],
      [item.impact / amount, 'ratio', `IF(E$8=0,0,E${n}/E$8)`],
    ]);
  });
  row([
    ['Weekly total', 'strong'],
    ['', 'strong'],
    ['', 'strong'],
    ['', 'strong'],
    [amount, 'total', 'SUM(E6:E7)'],
    ['', 'strong'],
  ]);
  gap();
  line('02    /    Comparison with the starting plan', 'section');
  head('Measure', 'Start', 'Selected', 'Change', 'Currency', 'Period');
  row(
    [
      [r.info.metric, 'label'],
      [start.amount, 'amount', 'SUMPRODUCT(B6:B7,D6:D7)'],
      [amount, 'amount', 'E8'],
      [r.delta, 'amount', 'C12-B12'],
      [r.info.currency],
      ['Weekly'],
    ],
    32
  );
  gap();
  line(us ? '03    /    Capacity and minimum orders' : '03    /    Dispatch and handling time', 'section');
  head('Rule', 'Unit', 'Direction', 'Limit', 'Actual', 'Margin');
  rules.forEach((rule, i) => {
    const n = 16 + i;
    row([
      [rule.name, 'label'],
      [rule.unit],
      [rule.minimum ? 'At least' : 'Up to'],
      [rule.limit, 'value', `'Business data'!F${11 + i}`],
      [rule.used, 'number', `C$6*'Business data'!C${11 + i}+C$7*'Business data'!D${11 + i}`],
      [rule.slack, 'number', rule.minimum ? `E${n}-D${n}` : `D${n}-E${n}`],
    ]);
  });
  line(
    'Margin is unused capacity or the amount above a minimum. A negative margin breaks a rule.',
    'note',
    30
  );
  gap();
  line('04    /    Decision at export', 'section');
  line(r.summary, 'note', 38);
  line(r.next, 'note', 44);
  line(
    'Proof verified for the exported plan only. Edits recalculate the tables without solving or verifying a new plan.',
    'checked',
    36
  );
  line('See Business data for rates, limits, model assumptions and the certificate reference.', 'note', 29);
  return end('F6:F7');
}

function relationships(entries) {
  return `<Relationships xmlns="${packageNs}relationships">${entries.map(([type, path], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${path}"/>`).join('')}</Relationships>`;
}
export function workbook(r) {
  const style = styles(r.file.model.currency);
  const contentTypes = {
    workbook: 'sheet.main',
    styles: 'styles',
    'worksheets/sheet1': 'worksheet',
    'worksheets/sheet2': 'worksheet',
  };
  const parts = {
    '[Content_Types].xml': `<Types xmlns="${packageNs}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(
      contentTypes
    )
      .map(
        ([name, type]) =>
          `<Override PartName="/xl/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`
      )
      .join('')}</Types>`,
    '_rels/.rels': relationships([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${rel}"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Decision tables" sheetId="1" r:id="rId1"/><sheet name="Business data" sheetId="2" r:id="rId2"/></sheets><calcPr calcMode="auto" fullCalcOnLoad="1"/></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships([
      ['worksheet', 'worksheets/sheet1.xml'],
      ['worksheet', 'worksheets/sheet2.xml'],
      ['styles', 'styles.xml'],
    ]),
    'xl/styles.xml': style.content,
    'xl/worksheets/sheet1.xml': (r.custom ? businessDecisions : decisions)(r, style.keys),
    'xl/worksheets/sheet2.xml': (r.custom ? businessInputs : inputs)(r, style.keys),
  };
  return zipSync(
    Object.fromEntries(Object.entries(parts).map(([file, body]) => [file, strToU8(prefix + body)]))
  );
}

function businessInputs(r, keys) {
  const { row, line, head, gap, end } = sheet(r, keys, 'Business data');
  line('01    /    Unit economics and quantity bounds', 'section');
  head('Item', 'Selling price', 'Variable cost', 'Minimum', 'Maximum', 'Unit value');
  r.items.forEach((v, j) => {
    const n = j + 6;
    row(
      [
        [v.name, 'label'],
        [v.price, 'rate'],
        [v.cost, 'rate'],
        [v.min, 'input'],
        [v.max, 'input'],
        [v.coeff, 'amount', r.profit ? `ROUND(B${n}-C${n},2)` : `C${n}`],
      ],
      34
    );
  });
  gap();
  line('02    /    Usage per unit and limits', 'section');
  head('Rule', ...[0, 1, 2, 3].map((i) => (i < r.items.length ? 'Item ' + (i + 1) : '')), 'Limit');
  r.rules.forEach((c) =>
    row(
      [
        [c.name, 'label'],
        ...[0, 1, 2, 3].map((i) =>
          i >= r.items.length
            ? ['']
            : c.name === 'Budget'
              ? [r.items[i].cost, 'link', 'C' + (i + 6)]
              : [c.coeffs[r.items[i].id], 'decimal']
        ),
        [c.limit, 'decimal'],
      ],
      30
    )
  );
  line(
    'Item numbers follow the order above. Minimum output is a lower bound. Other rules are upper bounds.',
    'note',
    32
  );
  gap();
  line('03    /    Scope of the proof', 'section');
  line(r.limitations, 'note', 42);
  line('Verified original decision certificate   /   SHA-256', 'checked');
  line(r.receipt);
  return end();
}
function businessDecisions(r, keys) {
  const { row, line, head, gap, end } = sheet(r, keys, 'Decision tables');
  const count = r.items.length,
    last = 5 + count;
  line('01    /    ' + r.info.metric + ' in ' + r.info.currency, 'section');
  head('Item', 'Quantity', 'Unit value', 'Total', 'Maximum', 'Capacity used');
  r.items.forEach((v, i) => {
    const n = i + 6;
    row(
      [
        [v.name, 'label'],
        [v.quantity, 'input'],
        [v.coeff, 'link', `'Business data'!F${n}`],
        [v.impact, 'amount', `ROUND(B${n}*C${n},2)`],
        [v.max, 'value', `'Business data'!E${n}`],
        [v.quantity / v.max, 'ratio', `IF(E${n}=0,0,B${n}/E${n})`],
      ],
      32
    );
  });
  row([
    ['Total', 'strong'],
    ['', 'strong'],
    ['', 'strong'],
    [r.amount, 'total', `SUM(D6:D${last})`],
    ['', 'strong'],
    ['', 'strong'],
  ]);
  line(r.comparison, 'note', 34);
  line('02    /    Resource checks', 'section');
  head('Rule', 'Unit', 'Direction', 'Limit', 'Actual', 'Margin');
  r.rules.forEach((c, i) => {
    const src = last + 4 + i,
      n = last + 5 + i;
    const terms = r.items.map((v, j) => `B${6 + j}*'Business data'!${columns[j + 1]}${src}`);
    row(
      [
        [c.name, 'label'],
        [c.unit],
        [c.minimum ? 'At least' : 'Up to'],
        [c.limit, 'decimal', `'Business data'!F${src}`],
        [c.used, 'decimal', `ROUND(${terms.join('+')},2)`],
        [c.slack, 'decimal', c.minimum ? `ROUND(E${n}-D${n},2)` : `ROUND(D${n}-E${n},2)`],
      ],
      30
    );
  });
  gap();
  line('03    /    Recommendation at export', 'section');
  line(r.summary, 'note', 35);
  line(r.next, 'note', 42);
  line(
    'Proof verified at export. Editing the values recalculates arithmetic only. Run a new plan to optimise and verify changes.',
    'checked',
    38
  );
  return end('F6:F' + last);
}
