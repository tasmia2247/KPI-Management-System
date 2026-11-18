import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { ReportColumn, ReportTable } from './reports.service.js';

const BRAND = '1F3A5F';

function display(value: string | number | null | undefined, col: ReportColumn): string {
  if (value === null || value === undefined || value === '') return col.format ? '—' : '';
  if (typeof value === 'number') {
    if (col.format === 'score') return value.toFixed(1);
    if (col.format === 'percent') return `${Number(value.toFixed(2))}%`;
    return String(value);
  }
  return value;
}

/** Renders a ReportTable to Excel or PDF (FR-9.5, FR-9.8). */
@Injectable()
export class ExportService {
  async toExcel(report: ReportTable): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'KPI Management System';
    wb.created = new Date();
    const ws = wb.addWorksheet(report.title.slice(0, 31), {
      views: [{ state: 'frozen', ySplit: report.context.length + 4 }],
    });

    ws.addRow([report.title]).font = { bold: true, size: 14, color: { argb: BRAND } };
    for (const line of report.context) ws.addRow([line]).font = { italic: true, size: 10 };
    ws.addRow([`Generated: ${report.generatedAt}   |   By: ${report.generatedBy}`]).font = { size: 10 };
    ws.addRow([]);

    const header = ws.addRow(report.columns.map((c) => c.header));
    header.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'thin' } };
    });

    for (const row of report.rows) {
      const added = ws.addRow(report.columns.map((c) => row[c.key] ?? null));
      report.columns.forEach((col, i) => {
        const cell = added.getCell(i + 1);
        if (col.format === 'score') cell.numFmt = '0.0';
        if (col.format === 'percent') cell.numFmt = '0.##"%"';
        cell.alignment = { horizontal: col.align ?? 'left', vertical: 'top', wrapText: true };
      });
    }
    report.columns.forEach((col, i) => {
      ws.getColumn(i + 1).width = Math.max(10, (col.width ?? 12) * 1.6);
    });
    if (!report.rows.length) ws.addRow(['No data for the selected filters.']);

    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  toPdf(report: ReportTable): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margins: { top: 40, bottom: 44, left: 36, right: 36 },
        bufferPages: true,
        info: { Title: report.title, Author: 'KPI Management System' },
      });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const left = doc.page.margins.left;
      const usable = doc.page.width - left - doc.page.margins.right;
      const bottom = () => doc.page.height - doc.page.margins.bottom;
      const totalWidth = report.columns.reduce((s, c) => s + (c.width ?? 12), 0);
      const widths = report.columns.map((c) => ((c.width ?? 12) / totalWidth) * usable);
      const pad = 4;

      doc.font('Helvetica-Bold').fontSize(15).fillColor(`#${BRAND}`).text(report.title, left, doc.y);
      doc.moveDown(0.3).font('Helvetica').fontSize(8.5).fillColor('#333333');
      for (const line of report.context) doc.text(line, { width: usable });
      doc.text(`Generated: ${report.generatedAt}   |   By: ${report.generatedBy}`, { width: usable });
      doc.moveDown(0.6);

      const drawHeader = () => {
        const y = doc.y;
        doc.font('Helvetica-Bold').fontSize(8);
        const height =
          Math.max(...report.columns.map((c, i) => doc.heightOfString(c.header, { width: widths[i] - pad * 2 }))) + pad * 2;
        doc.rect(left, y, usable, height).fill(`#${BRAND}`);
        let x = left;
        doc.fillColor('#FFFFFF');
        report.columns.forEach((c, i) => {
          doc.text(c.header, x + pad, y + pad, { width: widths[i] - pad * 2, align: c.align ?? 'left' });
          x += widths[i];
        });
        doc.y = y + height;
        doc.font('Helvetica').fontSize(8).fillColor('#111111');
      };
      drawHeader();

      if (!report.rows.length) {
        doc.moveDown(0.5).text('No data for the selected filters.', left);
      }
      report.rows.forEach((row, index) => {
        const cells = report.columns.map((c) => display(row[c.key], c));
        const height =
          Math.max(...cells.map((text, i) => doc.heightOfString(text || ' ', { width: widths[i] - pad * 2 }))) + pad * 2;
        if (doc.y + height > bottom()) {
          doc.addPage();
          drawHeader();
        }
        const y = doc.y;
        if (index % 2 === 1) doc.rect(left, y, usable, height).fill('#F3F6FA').fillColor('#111111');
        let x = left;
        cells.forEach((text, i) => {
          doc.text(text, x + pad, y + pad, {
            width: widths[i] - pad * 2,
            align: report.columns[i].align ?? 'left',
          });
          x += widths[i];
        });
        doc.moveTo(left, y + height).lineTo(left + usable, y + height).lineWidth(0.3).strokeColor('#D0D7E2').stroke();
        doc.y = y + height;
      });

      // Footer on every page: confidentiality note and page numbers.
      const range = doc.bufferedPageRange();
      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(range.start + i);
        const y = doc.page.height - 30;
        doc.font('Helvetica').fontSize(7.5).fillColor('#666666');
        doc.text('KPI Management System — Confidential performance data', left, y, { lineBreak: false });
        doc.text(`Page ${i + 1} of ${range.count}`, left, y, { width: usable, align: 'right', lineBreak: false });
      }
      doc.end();
    });
  }
}
