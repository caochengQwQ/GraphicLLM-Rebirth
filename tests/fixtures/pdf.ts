function assemblePdf(objects: string[]): Buffer {
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

export function samplePdf(rotation = 0): Buffer {
  const stream1 =
    'BT /F1 20 Tf 40 730 Td (Independent branches) Tj 0 -40 Td /F1 12 Tf (Select this passage and ask a local question.) Tj ET\n0.15 0.6 0.5 rg 40 500 180 120 re f';
  const stream2 =
    'BT /F1 20 Tf 40 730 Td (Second page) Tj 0 -40 Td /F1 12 Tf (A separate source region.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Rotate ${rotation} /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream1.length} >>\nstream\n${stream1}\nendstream`,
    `<< /Length ${stream2.length} >>\nstream\n${stream2}\nendstream`,
  ];
  return assemblePdf(objects);
}

export function multipagePdf(count = 12, size: [number, number] = [600, 800]): Buffer {
  const fontId = count + 3;
  const streams = Array.from(
    { length: count },
    (_, i) =>
      `BT /F1 20 Tf 40 730 Td (Continuous page ${i + 1}) Tj 0 -40 Td /F1 12 Tf (A selected passage on page ${i + 1}.) Tj ET`,
  );
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${streams.map((_, i) => `${i + 3} 0 R`).join(' ')}] /Count ${count} >>`,
    ...streams.map(
      (_, i) =>
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.join(' ')}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${fontId + 1 + i} 0 R >>`,
    ),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...streams.map((stream) => `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`),
  ];
  return assemblePdf(objects);
}

/** 一页连续的正文，每项是一行；以连字符结尾的行会被 PDFium 当作断词。 */
export function linesPdf(lines: string[]): Buffer {
  const stream = `BT /F1 14 Tf 40 730 Td ${lines.map((line) => `(${line}) Tj 0 -18 Td`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  return assemblePdf(objects);
}

/** 需要密码才能打开：加密字典里的口令校验值对不上空密码。 */
export function lockedPdf(): Buffer {
  const key = `<${'5a'.repeat(32)}>`;
  return Buffer.from(
    linesPdf(['Locked'])
      .toString('latin1')
      .replace(
        '/Root 1 0 R',
        `/Root 1 0 R /ID [<00> <00>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O ${key} /U ${key} >>`,
      ),
    'latin1',
  );
}
