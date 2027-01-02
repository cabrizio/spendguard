// Local PDF diagnosis for the import reader's checks. Prints counts and
// flags only, never text, amounts or file names. Usage:
//   node scripts/pdf-diagnose.mjs <file.pdf> [...]
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const currency = {
  usd: /\bUSD\b|\$/,
  other: /\b(?:EUR|GBP|CAD|AUD|NZD|JPY|CHF|INR|CNY)\b|[€£¥₹]/i,
};

for (const [index, file] of process.argv.slice(2).entries()) {
  const data = new Uint8Array(await readFile(file));
  const task = getDocument({ data, isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const report = { file: `#${index + 1}`, pages: doc.numPages, perPage: [] };
  let text = "";
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    let horizontal = 0;
    let rotated = 0;
    for (const item of items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const [a, b, c, d] = item.transform;
      if (b || c || a <= 0 || d <= 0) rotated++;
      else horizontal++;
      text += item.str + "\n";
    }
    report.perPage.push({ page: n, rotate: page.rotate, horizontal, rotated });
  }
  report.mentionsUsd = currency.usd.test(text);
  report.mentionsOtherCurrency = currency.other.test(text);
  console.log(JSON.stringify(report));
  await task.destroy();
}
