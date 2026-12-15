import { PDFDocument, StandardFonts, rgb } from './vendor/pdf-lib.js';

const ink = '#101318',
  slate = '#47515c',
  white = '#ffffff',
  mist = '#f1f3f4',
  rule = '#d9dee1',
  rust = '#ae390f',
  flare = '#ff682f',
  green = '#13654c',
  ash = '#bfc6ce';
const color = (hex) =>
  rgb(
    ...hex
      .slice(1)
      .match(/../g)
      .map((n) => parseInt(n, 16) / 255)
  );

// All coordinates in printer's points from the top left. The PDF and screen
// preview share the same text metrics, line breaks, vector paths and page sizes.
function compose(doc, fonts, report, title) {
  const { us, info, dated, receipt } = report;
  const [w, h] = us ? [612, 792] : [595.28, 841.89];
  const page = doc.addPage([w, h]);
  const commands = [];
  const left = 40,
    right = w - left,
    width = w - 2 * left;
  const rect = (x, y, a, b, fill) => {
    if (a <= 0 || b <= 0) return;
    page.drawRectangle({ x, y: h - y - b, width: a, height: b, color: color(fill) });
    commands.push(['rect', { x, y, width: a, height: b, fill }]);
  };
  const path = (d, fill, stroke, weight) => {
    page.drawSvgPath(d, {
      x: 0,
      y: h,
      ...(fill ? { color: color(fill) } : { borderColor: color(stroke), borderWidth: weight }),
    });
    commands.push([
      'path',
      { d, fill: fill || 'none', ...(stroke ? { stroke, 'stroke-width': weight } : {}) },
    ]);
  };
  const measure = (s, size, font) => fonts[font].widthOfTextAtSize(String(s), size);
  function text(value, x, y, size = 11, font = 'body', fill = ink, align = 'left') {
    const str = String(value),
      len = measure(str, size, font);
    if (align === 'right') x -= len;
    if (x < 0 || x + len > w || y > h) throw Error('Report text outside page');
    page.drawText(str, { x, y: h - y, size, font: fonts[font], color: color(fill) });
    commands.push([
      'text',
      {
        x,
        y,
        fill,
        'font-size': size,
        'font-family': font === 'mono' ? 'Courier New, monospace' : 'Arial, sans-serif',
        'font-weight': font === 'body' ? 400 : 700,
        textLength: len,
        lengthAdjust: 'spacingAndGlyphs',
      },
      str,
    ]);
  }
  const end = (value, x, y, size, font, fill) => text(value, x, y, size, font, fill, 'right');
  function paragraph(value, x, y, span = width, size = 11, leading = 15, fill = slate) {
    let row = '';
    for (const word of value.split(' ')) {
      const next = row ? row + ' ' + word : word;
      if (measure(next, size, 'body') > span) {
        text(row, x, y, size, 'body', fill);
        y += leading;
        row = word;
      } else row = next;
    }
    text(row, x, y, size, 'body', fill);
    return y;
  }
  const label = (s, y, x = left, c = rust) => text(s.toUpperCase(), x, y, 9, 'mono', c);
  function mast(headline, sub) {
    rect(0, 0, w, 162, ink);
    // A contour field echoes the animated decision landscape on the homepage.
    for (let i = 0; i < 28; i++) {
      const y = 63 + i * 3.38;
      path(
        `M ${w - 243} ${y} C ${w - 153} ${y + 4} ${w - 161 + i * 2} ${y - 90} ${w - 84 + i * 1.3} ${y - 47} S ${w - 14} ${y - 19} ${w + 2} ${y - 40}`,
        null,
        i === 15 ? flare : i < 9 ? '#343b43' : '#49515b',
        i === 15 ? 1.6 : 0.52
      );
    }
    path(
      'M 43 27 L 65 27 L 62 32 L 40 32 Z M 46 34 L 61 34 L 58 39 L 43 39 Z M 48 41 L 54 41 L 49 48 L 43 48 Z',
      flare
    );
    text('TRACEPROOF', 73, 42, 14, 'bold', white);
    label(info.name + '   /   ' + info.currency, 77, left, '#ff9368');
    text(headline, left, 113, 30, 'bold', white);
    text(sub, left, 140, 10.5, 'body', ash);
  }
  function table(y, cols, rows, ends) {
    rect(left, y, width, 24, ink);
    function row(values, baseline, header) {
      values.forEach((v, i) => {
        const f = header || i === 0 ? 'bold' : 'body';
        const size = header ? 9.2 : 10.5;
        const pos = i === 0 ? left + 10 : Math.round(left + width * ends[i]) - 10;
        if (
          i &&
          measure(v, size, f) >
            pos - (i === 1 ? left + 10 + measure(values[0], size, 'bold') : left + width * ends[i - 1])
        )
          throw Error('Report column overflow');
        (i ? end : text)(v, pos, baseline, size, f, header ? white : ink);
      });
    }
    row(cols, y + 16, true);
    rows.forEach((r, i) => {
      const top = y + 24 + i * 29;
      if (i % 2 === 0) rect(left, top, width, 29, mist);
      row(r, top + 19, false);
      rect(left, top + 28.5, width, 0.5, rule);
    });
  }
  function bar(x, y, length, portion, fill) {
    rect(x, y, length, 8, '#e3e6e8');
    rect(x, y, length * portion, 8, fill);
  }
  const count = report.pilot ? 3 : 2;
  rect(0, 0, w, h, white);
  function footer() {
    rect(left, h - 55, width, 0.8, rule);
    text(dated, left, h - 32, 9, 'body', slate);
    text('TRACEPROOF   /   ' + receipt.slice(0, 12).toUpperCase(), w / 2 - 77, h - 32, 8.6, 'mono', slate);
    end(`0${doc.getPageCount()}   /   0${count}`, right, h - 32, 9, 'mono');
  }
  return {
    footer,
    measure,
    preview: { title, commands, w, h },
    left,
    right,
    width,
    h,
    rect,
    text,
    end,
    paragraph,
    label,
    table,
    bar,
    mast,
  };
}

function executive(p, r) {
  const { summary, info, items, start, amount, money, delta, limit, selection, us } = r;
  const { mast, label, text, end, rect, bar, paragraph, table, left: L, right: R, width: W, h } = p;
  const extra = (h - 792) * 0.45;
  mast(
    us ? 'Weekly product mix' : 'Weekly dispatch',
    'Decision report    /    Illustrative data    /    ' + selection
  );
  label('Executive summary', 194);
  text(money(amount), L, 240, 38, 'bold');
  text(info.metric + ' (' + info.currency + ')', L, 261, 10.8, 'bold', slate);
  paragraph(summary, L + 201, 214, W - 201, 12.1, 16.6, ink);
  rect(L, 282, W, 0.8, rule);
  label('Recommended quantities', 309 + extra);
  table(
    323 + extra,
    ['Item', 'Starting qty', 'Selected qty', us ? 'Per unit' : 'Per crate', us ? 'Contribution' : 'Cost'],
    items.map((i, j) => [i.name, start.items[j].quantity, i.quantity, money(i.coeff), money(i.impact)]),
    [0, 0.425, 0.61, 0.79, 1]
  );
  const comparison = limit !== info.base;
  const pairs = comparison
    ? [
        [`Start  /  ${info.base} ${info.unit}`, start.amount],
        ['Selected  /  ' + selection, amount],
      ]
    : items.map((i) => [i.name, i.impact]);
  const y = 442 + extra * 1.5;
  label(
    comparison ? 'Change from the starting plan' : us ? 'Contribution by item' : 'Packing cost by item',
    y
  );
  end(comparison ? (delta > 0 ? '+' : '') + money(delta) : 'Share of total', R, y, 10.5, 'bold');
  const max = comparison ? Math.max(amount, start.amount) : amount;
  pairs.forEach(([name, value], i) => {
    const top = y + 27 + 30 * i;
    text(name, L, top + 3, 10.5, 'body', slate);
    bar(L + 160, top - 4, W - 260, value / max, i ? flare : slate);
    end(comparison ? money(value) : ((100 * value) / amount).toFixed(1) + '%', R, top + 3, 11, 'bold');
  });
  paragraph(
    comparison
      ? 'Both plans use the same rates. Only the ' +
          (us ? 'cutting limit' : 'dispatch requirement') +
          ' changes.'
      : 'This is the starting plan. Change the ' +
          (us ? 'cutting hours' : 'case requirement') +
          ' in Compare to see the difference here.',
    L,
    y + 88,
    W,
    10,
    13
  );
  rect(L, h - 229, W, 92, '#fff2eb');
  rect(L, h - 229, 3, 92, flare);
  label('Recommendation', h - 207, L + 16);
  paragraph(r.next, L + 16, h - 186, W - 32, 11, 15, ink);
  text('Mathematical verification passed', L, h - 106, 11.6, 'bold', green);
  paragraph(r.verification + ' The proof covers the stated rules only.', L, h - 87, W, 10.1, 13);
}

function evidence(p, r) {
  const { mast, label, text, paragraph, table, left: L, width: W, h } = p;
  const { us, items, rules, selection } = r;
  mast('Inputs & proof', 'Illustrative data    /    ' + selection + '    /    Whole items only');
  label('Business data   /   per item', 194);
  table(
    209,
    ['Item', us ? 'Cutting (h)' : 'Cases', us ? 'Finishing (h)' : 'Handling (h)', 'Minimum', 'Maximum'],
    items.map((v) => [v.name, rules[0].coeffs[v.id], rules[1].coeffs[v.id], v.min, v.max]),
    [0, 0.425, 0.65, 0.83, 1]
  );
  label('Limits checked', 327);
  table(
    342,
    ['Rule', 'Unit', 'Requirement', 'Actual', 'Margin'],
    rules.map((d) => [d.name, d.unit, (d.minimum ? 'At least ' : 'Up to ') + d.limit, d.used, d.slack]),
    [0, 0.46, 0.7, 0.85, 1]
  );
  const y = 342 + 24 + rules.length * 29;
  paragraph(
    'Margin is unused capacity for a maximum or the amount above a minimum. A zero means the plan meets that limit exactly.',
    L,
    y + 19,
    W,
    10,
    13
  );
  const check = y + 58 + (us ? 0 : 15);
  text('What the proof establishes', L, check + 7, 16, 'bold');
  const reasoning = us
    ? 'The checker confirmed the shelf counts, both time limits and the minimum order.'
    : `The checker confirmed dispatch capacity, the minimum cost and the ${r.hours} handling hours needed at that cost.`;
  paragraph(
    reasoning + ' ' + r.verification + ' The original inputs matched the reference model.',
    L,
    check + 29,
    W,
    11,
    15
  );
  const id = check + 77;
  label('Decision certificate   /   SHA-256', id);
  text(r.receipt, L, id + 18, 10, 'mono', slate);
  label(us ? 'Modeling limitations' : 'Modelling limitations', h - 129);
  paragraph(
    r.limitations +
      ' Confirm the ' +
      (us ? 'workshop rates' : 'packing rates') +
      ' and actual orders before acting.',
    L,
    h - 108,
    W,
    11,
    15
  );
}

function pilotPage(p, r) {
  const { mast, label, text, end, rect, bar, paragraph, left: L, right: R, width: W, h } = p;
  const { pilot, progress } = r;
  const open = pilot.tasks.find((t) => !t.done);
  mast('Private pilot brief', 'Preparation checklist    /    For your pilot lead');
  label('Decision to review', 197);
  text(pilot.goal, L, 229, 21, 'bold');
  label('Preparation', 272);
  end(`${progress} of ${pilot.tasks.length} complete`, R, 272, 11, 'bold');
  bar(L, 288, W, progress / pilot.tasks.length, flare);
  pilot.tasks.forEach(({ text: task, done }, i) => {
    const y = 326 + i * 34;
    text(done ? 'READY' : 'OPEN', L, y, 10, 'mono', done ? green : rust);
    text(task, L + 66, y, 11);
    rect(L, y + 12, W, 0.7, rule);
  });
  label('Next step', 479);
  paragraph(
    open?.text || 'Confirm scope, access and deletion dates with your pilot lead before sharing figures.',
    L,
    501,
    W,
    12,
    16,
    ink
  );
  label('Review procedure', 549);
  [
    'Choose one week and record every rule that affects the decision.',
    'Compare a de-identified example with your current method, amount by amount.',
    'Ask a second reviewer to check the inputs and replay the proof.',
    'Stop if a rule is missing or any difference remains unexplained.',
  ].forEach((line, i) => {
    text('0' + (i + 1), L, 574 + i * 20, 10, 'mono', rust);
    text(line, L + 27, 574 + i * 20, 11);
  });
  rect(L, h - 132, W, 64, mist);
  paragraph(
    'The following pages verify an illustrative plan only. Your checklist is self-reported. No pilot has been booked and no customer figures have been submitted.',
    L + 14,
    h - 108,
    W - 28,
    10.6,
    15
  );
}

export async function publication(report) {
  const doc = await PDFDocument.create();
  doc.setTitle('TRACEPROOF | ' + report.info.name + ' | ' + report.title);
  doc.setAuthor('TRACEPROOF');
  doc.setCreationDate(report.date);
  doc.setLanguage(report.info.locale);
  const fonts = {
    body: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    mono: await doc.embedFont(StandardFonts.CourierBold),
  };
  const pages = [];
  function add(title, draw) {
    const page = compose(doc, fonts, report, title);
    draw(page, report);
    page.footer();
    pages.push(page.preview);
  }
  if (report.pilot) add('Pilot preparation', pilotPage);
  add('Executive summary', report.custom ? customSummary : executive);
  add('Inputs & proof', report.custom ? customEvidence : evidence);
  return { pages, bytes: await doc.save() };
}

export function preview({ w, h, commands, title }) {
  const ns = 'http://www.w3.org/2000/svg';
  const sheet = document.createElementNS(ns, 'svg');
  sheet.setAttribute('viewBox', `0 0 ${w} ${h}`);
  sheet.setAttribute('role', 'group');
  sheet.setAttribute('aria-label', title);
  for (const [type, attrs, str] of commands) {
    const el = document.createElementNS(ns, type);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (str) el.textContent = str;
    else el.setAttribute('aria-hidden', 'true');
    sheet.append(el);
  }
  return sheet;
}

// The business edition can hold four items and five rules. Fit each value to
// its own column, including long customer labels and signed currency amounts.
function customTable(p, top, head, rows, fractions) {
  const { left, width, rect, text, end, measure } = p;
  [head, ...rows].forEach((row, i) => {
    const y = top + i * 27;
    rect(left, y, width, 27, i === 0 ? ink : i % 2 ? mist : white);
    let x = left;
    row.forEach((value, j) => {
      const span = width * fractions[j],
        face = !i || !j ? 'bold' : 'body';
      const size = Math.min(i ? 10.5 : 9, (span - 12) / measure(value, 1, face));
      (j ? end : text)(value, j ? x + span - 6 : x + 6, y + 17, size, face, i ? ink : white);
      x += span;
    });
    rect(left, y + 26.5, width, 0.5, rule);
  });
}
function customSummary(p, r) {
  const { mast, label, text, paragraph, left: L, width: W, h, bar, end, right: R, rect, measure } = p;
  mast(
    r.profit ? 'Profit plan' : 'Cost plan',
    r.selection + '    /    Your business data    /    One period'
  );
  label('Executive summary', 193);
  const amount = r.money(r.amount);
  text(amount, L, 234, Math.min(33, 211 / measure(amount, 1, 'bold')), 'bold');
  text(r.info.metric + ' (' + r.info.currency + ')', L, 254, 10, 'bold', slate);
  paragraph(r.summary, L + 228, 212, W - 228, 11.4, 15, ink);
  label('Recommended quantities', 289);
  customTable(
    p,
    303,
    ['Item', 'Units', 'Price', 'Unit cost', r.profit ? 'Unit profit' : 'Max units', 'Total'],
    r.items.map((v) => [
      v.name,
      v.quantity,
      r.money(v.price),
      r.money(v.cost),
      r.profit ? r.money(v.coeff) : v.max,
      r.money(v.impact),
    ]),
    [0.29, 0.08, 0.14, 0.14, 0.15, 0.2]
  );
  const y = 303 + 27 * (r.items.length + 1) + 30;
  label('Output against each maximum', y);
  r.items.forEach((v, i) => {
    const a = y + 23 + 19 * i;
    text(v.name, L, a, 9.5);
    bar(L + 220, a - 7, W - 296, v.quantity / v.max, flare);
    end(v.quantity + ' / ' + v.max, R, a, 10, 'bold');
  });
  paragraph(r.comparison, L, y + 32 + 19 * r.items.length, W, 10, 13);
  rect(L, h - 203, W, 83, '#fff1eb');
  rect(L, h - 203, 3, 83, flare);
  label('Recommendation', h - 182, L + 14);
  paragraph(r.next, L + 14, h - 164, W - 28, 10.6, 14, ink);
  text('Mathematical verification passed', L, h - 90, 11, 'bold', green);
  text(
    'The independent checker confirmed the original model, quantities, limits and optimum.',
    L,
    h - 73,
    10,
    'body',
    slate
  );
}
function customEvidence(p, r) {
  const { mast, label, text, paragraph, left: L, width: W, h } = p;
  mast('Inputs & proof', r.selection + '    /    Customer inputs    /    ' + r.info.currency);
  label('Resource limits   /   actual usage and margin', 193);
  customTable(
    p,
    206,
    ['Rule', 'Unit', 'Requirement', 'Actual', 'Margin'],
    r.rules.map((c) => [c.name, c.unit, (c.minimum ? 'Min ' : 'Max ') + c.limit, c.used, c.slack]),
    [0.28, 0.13, 0.22, 0.19, 0.18]
  );
  const y = 206 + 27 * (r.rules.length + 1) + 28;
  label('Item bounds and resource use per unit', y);
  const resources = r.rules.filter((c) => !['Minimum output', 'Budget'].includes(c.name));
  const cols = resources.map(() => 0.52 / resources.length);
  customTable(
    p,
    y + 12,
    ['Item', 'Min', 'Max', ...resources.map((c) => c.name)],
    r.items.map((i) => [i.name, i.min, i.max, ...resources.map((c) => c.coeffs[i.id])]),
    resources.length ? [0.3, 0.09, 0.09, ...cols] : [0.5, 0.25, 0.25]
  );
  paragraph(
    'Margin is the amount above a minimum or unused capacity. Budget limits apply to total variable cost. Each unit contributes one to minimum output.',
    L,
    y + 12 + 27 * (r.items.length + 1) + 19,
    W,
    10,
    13
  );
  label('Decision certificate   /   SHA-256', h - 166);
  text(r.receipt, L, h - 148, 10, 'mono', slate);
  label(r.us ? 'Modeling limitations' : 'Modelling limitations', h - 120);
  paragraph(r.limitations, L, h - 99, W, 10.8, 14);
}
