import { jsPDF } from 'jspdf';

export interface TranscriptEntry {
  id: string;
  direction: 'A_TO_B' | 'B_TO_A';
  sourceLang: string;
  targetLang: string;
  sourceText: string;
  translatedText: string;
  timestamp: string;
}

export interface TranscriptExportOptions {
  langALabel: string;
  langBLabel: string;
  exportedAt?: Date;
  entries: TranscriptEntry[];
  liveEntry?: {
    sourceLang: string;
    targetLang: string;
    sourceText: string;
    translatedText: string;
  };
}

export function collectTranscriptEntries(opts: TranscriptExportOptions): TranscriptEntry[] {
  const rows = [...opts.entries];
  if (
    opts.liveEntry &&
    (opts.liveEntry.sourceText.trim() || opts.liveEntry.translatedText.trim())
  ) {
    rows.push({
      id: 'live-turn',
      direction: 'A_TO_B',
      sourceLang: opts.liveEntry.sourceLang,
      targetLang: opts.liveEntry.targetLang,
      sourceText: opts.liveEntry.sourceText.trim() || '...',
      translatedText: opts.liveEntry.translatedText.trim() || '...',
      timestamp: 'Live',
    });
  }
  return rows;
}

export function formatTranscriptText(
  opts: TranscriptExportOptions,
  getLangLabel: (code: string) => string,
): string {
  const stamp = (opts.exportedAt ?? new Date()).toLocaleString();
  const rows = collectTranscriptEntries(opts);

  const lines: string[] = [
    'Passlingo — Live Conversation Transcript',
    `Languages: ${opts.langALabel} <-> ${opts.langBLabel}`,
    `Exported: ${stamp}`,
    `Turns: ${rows.length}`,
    '='.repeat(56),
    '',
  ];

  rows.forEach((entry, index) => {
    lines.push(
      `[${index + 1}] ${entry.timestamp} · ${getLangLabel(entry.sourceLang)} -> ${getLangLabel(entry.targetLang)}`,
    );
    lines.push(`Spoken:     ${entry.sourceText}`);
    lines.push(`Translated: ${entry.translatedText}`);
    lines.push('');
  });

  if (rows.length === 0) {
    lines.push('No conversation turns recorded yet.');
  }

  return lines.join('\n');
}

function buildFilename(ext: 'txt' | 'pdf'): string {
  const datePart = new Date().toISOString().slice(0, 10);
  return `passlingo-transcript-${datePart}.${ext}`;
}

export function downloadTranscriptTxt(
  opts: TranscriptExportOptions,
  getLangLabel: (code: string) => string,
): void {
  const content = formatTranscriptText(opts, getLangLabel);
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = buildFilename('txt');
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function downloadTranscriptPdf(
  opts: TranscriptExportOptions,
  getLangLabel: (code: string) => string,
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 48;
  const maxWidth = pageWidth - margin * 2;
  const rows = collectTranscriptEntries(opts);
  const stamp = (opts.exportedAt ?? new Date()).toLocaleString();

  // Header band
  doc.setFillColor(17, 17, 17);
  doc.rect(0, 0, pageWidth, 88, 'F');
  doc.setFillColor(217, 56, 41);
  doc.rect(0, 84, pageWidth, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('Passlingo', margin, 44);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(212, 212, 216);
  doc.text(
    `Conversation Transcript  ·  ${opts.langALabel} <-> ${opts.langBLabel}  ·  ${stamp}`,
    margin,
    66,
  );

  let y = 122;

  if (rows.length === 0) {
    doc.setTextColor(82, 82, 91);
    doc.setFontSize(11);
    doc.text('No conversation turns recorded yet.', margin, y);
  } else {
    rows.forEach((entry, index) => {
      const sourceLines = doc.splitTextToSize(entry.sourceText, maxWidth - 20) as string[];
      const targetLines = doc.splitTextToSize(entry.translatedText, maxWidth - 20) as string[];
      const blockHeight = 36 + sourceLines.length * 14 + targetLines.length * 14 + 26;

      if (y + blockHeight > pageHeight - margin) {
        doc.addPage();
        y = margin;
      }

      doc.setFillColor(248, 248, 249);
      doc.roundedRect(margin, y, maxWidth, blockHeight - 10, 8, 8, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(217, 56, 41);
      doc.text(
        `Turn ${index + 1}  ·  ${getLangLabel(entry.sourceLang)} -> ${getLangLabel(entry.targetLang)}  ·  ${entry.timestamp}`,
        margin + 12,
        y + 18,
      );

      let lineY = y + 34;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(82, 82, 91);
      doc.text('Spoken:', margin + 12, lineY);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(17, 17, 17);
      doc.text(sourceLines, margin + 12, lineY + 13);
      lineY += 13 + sourceLines.length * 13 + 4;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(82, 82, 91);
      doc.text('Translated:', margin + 12, lineY);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(17, 17, 17);
      doc.text(targetLines, margin + 12, lineY + 13);

      y += blockHeight;
    });
  }

  doc.save(buildFilename('pdf'));
}
