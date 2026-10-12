/**
 * The Lead Magnet's giveaway as a branded document (M10): the checklist or guide the tool wrote, set in the
 * brand kit's fonts and colours with its logo, the business's verified contact facts and the compliance
 * footer, printed to a PDF people get in exchange for their details. Pure: returns HTML whose fonts and
 * logo are data URIs (the renderer refuses every other request).
 */

const escape = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The giveaway section of a Lead Magnet run, and the copy around it. Pure. */
export function giveawayFrom(output = {}) {
  const sections = output.sections ?? [];
  const giveaway = sections.find((section) => /giveaway|itself|checklist|guide/i.test(section.heading ?? ''));
  if (!giveaway) return null;
  const lines = String(giveaway.text ?? '').split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const landing = sections.find((section) => /landing/i.test(section.heading ?? ''));
  const block = (pattern) => landing?.copy?.find((entry) => pattern.test(entry.label ?? ''))?.text ?? null;
  return {
    title: lines[0] ?? giveaway.heading,
    intro: lines.slice(1).join(' ') || null,
    items: (giveaway.bullets ?? []).filter(Boolean).slice(0, 20),
    subtitle: block(/sub-?headline/i),
    footer: block(/compliance/i),
  };
}

/** @returns {string} HTML for an A4 document */
export function magnetDocumentHtml({ doc, brand, kit, assets, facts = [] }) {
  const colors = kit.colors ?? {};
  const primary = colors.primary ?? '#4f46e5';
  const dark = colors.dark ?? '#111827';
  const accent = colors.accent ?? primary;
  const contact = facts.filter((fact) => /phone|e-?mail|website|address|licen[cs]e|registration/i.test(`${fact.key} ${fact.label}`)).slice(0, 5);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Heading'; src: url(${assets.fonts.heading}) format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'Body'; src: url(${assets.fonts.body}) format('woff2'); font-weight: 100 900; }
@page { size: A4; margin: 18mm 16mm 22mm; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; }
body { font-family: 'Body', sans-serif; color: ${dark}; font-size: 11.5pt; line-height: 1.55; }
header { display: flex; align-items: center; justify-content: space-between; border-bottom: 3px solid ${primary}; padding-bottom: 10mm; margin-bottom: 9mm; }
header img { max-height: 16mm; max-width: 55mm; }
header .brand { font-family: 'Heading', sans-serif; font-weight: 700; font-size: 13pt; color: ${primary}; }
h1 { font-family: 'Heading', sans-serif; font-size: 25pt; line-height: 1.15; font-weight: 800; color: ${dark}; margin-bottom: 4mm; }
.subtitle { font-size: 13pt; color: ${primary}; margin-bottom: 6mm; }
.intro { margin-bottom: 7mm; }
ol { list-style: none; counter-reset: item; }
li { counter-increment: item; position: relative; padding: 3.2mm 0 3.2mm 13mm; border-bottom: 1px solid #e5e7eb; break-inside: avoid; }
li::before { content: counter(item); position: absolute; left: 0; top: 2.6mm; width: 8mm; height: 8mm; border-radius: 50%; background: ${accent}; color: #fff; font-family: 'Heading', sans-serif; font-weight: 700; font-size: 10pt; display: flex; align-items: center; justify-content: center; }
.contact { margin-top: 10mm; padding: 5mm 6mm; background: ${colors.light ?? '#f5f5f4'}; border-radius: 3mm; font-size: 10pt; break-inside: avoid; }
.contact strong { color: ${dark}; }
footer { margin-top: 8mm; font-size: 8.5pt; color: #6b7280; break-inside: avoid; }
</style></head><body>
<header>${assets.logo ? `<img src="${assets.logo}" alt="">` : '<span></span>'}<span class="brand">${escape(brand.name)}</span></header>
<h1>${escape(doc.title)}</h1>
${doc.subtitle ? `<p class="subtitle">${escape(doc.subtitle)}</p>` : ''}
${doc.intro ? `<p class="intro">${escape(doc.intro)}</p>` : ''}
<ol>${doc.items.map((item) => `<li>${escape(item)}</li>`).join('')}</ol>
${contact.length ? `<div class="contact">${contact.map((fact) => `<div><strong>${escape(fact.label)}:</strong> ${escape(fact.value)}</div>`).join('')}${brand.domain ? `<div><strong>Website:</strong> ${escape(brand.domain)}</div>` : ''}</div>` : ''}
${doc.footer ? `<footer>${escape(doc.footer)}</footer>` : ''}
</body></html>`;
}
