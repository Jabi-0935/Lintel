import crypto from 'node:crypto';

/**
 * Valid 1x1 RGB PNG binary buffer (created cleanly without external assets).
 */
export function createTinyPngBuffer(): Buffer {
  // Valid 1x1 PNG (#4F46E5) generated with standard PNG chunks (IHDR, IDAT, IEND)
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGBgAAAABAABJzQnCgAAAABJRU5ErkJggg==',
    'base64'
  );
}

/**
 * Valid minimal PDF binary buffer (%PDF-1.4).
 */
export function createTinyPdfBuffer(label = 'House E2E Bill Copy'): Buffer {
  const safe = label.replace(/[()\\]/g, '');
  const contentStream = `BT /F1 12 Tf 72 720 Td (${safe}) Tj ET`;
  const pdf = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length ${contentStream.length} >>
stream
${contentStream}
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000340 00000 n 
trailer
<< /Size 6 /Root 1 0 R >>
startxref
408
%%EOF
`;
  return Buffer.from(pdf, 'utf8');
}

export function uniqueRunId(prefix = 'e2e'): string {
  const rand = crypto.randomBytes(3).toString('hex');
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

