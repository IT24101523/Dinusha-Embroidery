import { jsPDF } from 'jspdf';
import {
  PayrollCalculationBreakdown,
  isNonEpfEmployee,
} from '@/modules/payroll/domain/entities';

const FONT_SANS = '"Nirmala UI", "Iskoola Pota", "Segoe UI", Arial, sans-serif';
const FONT_NUM = '"Segoe UI", Arial, sans-serif';

function fmtLkr(num: number): string {
  return (num || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return clipped === text ? text : `${clipped}…`;
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    font: string;
    color?: string;
    align?: CanvasTextAlign;
    maxWidth?: number;
  }
) {
  ctx.save();
  ctx.font = options.font;
  ctx.fillStyle = options.color || '#000000';
  ctx.textAlign = options.align || 'left';
  ctx.textBaseline = 'middle';
  const finalStr =
    options.maxWidth !== undefined ? fitText(ctx, text, options.maxWidth) : text;
  ctx.fillText(finalStr, x, y);
  ctx.restore();
}

function drawPayslipQuadrant(
  ctx: CanvasRenderingContext2D,
  record: PayrollCalculationBreakdown,
  x0: number,
  y0: number,
  w: number,
  h: number
) {
  // Outer thick payslip border
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x0, y0, w, h);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 3.2;
  ctx.strokeRect(x0 + 1.6, y0 + 1.6, w - 3.2, h - 3.2);

  const pad = 24;
  const innerX = x0 + pad;
  const innerW = w - pad * 2;
  const cx = x0 + w / 2;

  // Company Title + Sinhala Payslip Heading
  drawText(ctx, 'DINUSHA EMBROIDERY', cx, y0 + 40, {
    font: `900 30px ${FONT_NUM}`,
    align: 'center',
  });
  drawText(ctx, `වැටුප් පත්‍රිකාව (${record.month})`, cx, y0 + 82, {
    font: `800 32px ${FONT_SANS}`,
    align: 'center',
    maxWidth: innerW,
  });

  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(innerX, y0 + 106);
  ctx.lineTo(innerX + innerW, y0 + 106);
  ctx.stroke();

  // Top Meta Info Grid (6 rows × 43px = 258px)
  const metaY = y0 + 120;
  const rowH = 43;
  const metaH = rowH * 6;
  const c1W = Math.round(innerW * 0.21);
  const c2W = Math.round(innerW * 0.41);
  const c3W = Math.round(innerW * 0.19);
  const c4W = innerW - c1W - c2W - c3W;

  const col1X = innerX;
  const col2X = col1X + c1W;
  const col3X = col2X + c2W;
  const col4X = col3X + c3W;

  // Shaded label backgrounds
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(col1X, metaY, c1W, metaH); // Col 1 labels
  ctx.fillRect(col3X, metaY, c3W + c4W, rowH); // Row 1 Col 3+4 header
  ctx.fillRect(col3X, metaY + rowH, c3W, rowH * 2); // Row 2-3 Col 3
  ctx.fillRect(col3X, metaY + rowH * 4, c3W, rowH * 2); // Row 5-6 Col 3

  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2;
  ctx.strokeRect(innerX, metaY, innerW, metaH);

  // Horizontal grid lines
  for (let r = 1; r < 6; r++) {
    const ry = metaY + r * rowH;
    ctx.beginPath();
    ctx.moveTo(innerX, ry);
    ctx.lineTo(innerX + innerW, ry);
    ctx.stroke();
  }

  // Vertical grid lines
  ctx.beginPath();
  ctx.moveTo(col2X, metaY);
  ctx.lineTo(col2X, metaY + metaH);
  ctx.stroke();

  const drawVerticalSegment = (x: number, rStart: number, rEnd: number) => {
    ctx.beginPath();
    ctx.moveTo(x, metaY + rStart * rowH);
    ctx.lineTo(x, metaY + rEnd * rowH);
    ctx.stroke();
  };
  drawVerticalSegment(col3X, 0, 3);
  drawVerticalSegment(col3X, 4, 6);
  drawVerticalSegment(col4X, 1, 3);
  drawVerticalSegment(col4X, 4, 6);

  const labelFont = `700 23px ${FONT_SANS}`;
  const valFont = `700 22px ${FONT_SANS}`;
  const numFont = `700 22px ${FONT_NUM}`;

  const rowCenter = (r: number) => metaY + r * rowH + rowH / 2;

  // Row 0
  drawText(ctx, 'නම', col1X + 10, rowCenter(0), { font: labelFont, maxWidth: c1W - 18 });
  drawText(ctx, record.name, col2X + 10, rowCenter(0), {
    font: `800 23px ${FONT_SANS}`,
    maxWidth: c2W - 18,
  });
  drawText(ctx, 'ආයතනය වෙතින් ගෙවීම්', col3X + (c3W + c4W) / 2, rowCenter(0), {
    font: `700 21px ${FONT_SANS}`,
    align: 'center',
    maxWidth: c3W + c4W - 10,
  });

  // Row 1
  drawText(ctx, 'මාසය', col1X + 10, rowCenter(1), { font: labelFont, maxWidth: c1W - 18 });
  drawText(ctx, record.month, col2X + 10, rowCenter(1), {
    font: valFont,
    maxWidth: c2W - 18,
  });
  drawText(ctx, 'සේ.භා.අ 3%', col3X + 8, rowCenter(1), {
    font: `700 21px ${FONT_SANS}`,
    maxWidth: c3W - 12,
  });
  drawText(ctx, fmtLkr(record.etf3), col4X + c4W - 10, rowCenter(1), {
    font: numFont,
    align: 'right',
    maxWidth: c4W - 14,
  });

  // Row 2
  drawText(ctx, 'සේ.අ.අ අංකය', col1X + 10, rowCenter(2), {
    font: `700 22px ${FONT_SANS}`,
    maxWidth: c1W - 14,
  });
  drawText(
    ctx,
    isNonEpfEmployee(record) ? 'Non-EPF' : String(record.epfNo),
    col2X + 10,
    rowCenter(2),
    { font: `800 24px ${FONT_NUM}`, maxWidth: c2W - 18 }
  );
  drawText(ctx, 'සේ.අ.අ 12%', col3X + 8, rowCenter(2), {
    font: `700 21px ${FONT_SANS}`,
    maxWidth: c3W - 12,
  });
  drawText(ctx, fmtLkr(record.epf12), col4X + c4W - 10, rowCenter(2), {
    font: numFont,
    align: 'right',
    maxWidth: c4W - 14,
  });

  // Row 3 (Role spans cols 2..4)
  drawText(ctx, 'තනතුර', col1X + 10, rowCenter(3), { font: labelFont, maxWidth: c1W - 18 });
  drawText(ctx, record.role, col2X + 10, rowCenter(3), {
    font: valFont,
    maxWidth: innerW - c1W - 18,
  });

  // Row 4
  drawText(ctx, 'අංශය', col1X + 10, rowCenter(4), { font: labelFont, maxWidth: c1W - 18 });
  drawText(ctx, record.department || 'නිෂ්පාදන අංශය', col2X + 10, rowCenter(4), {
    font: valFont,
    maxWidth: c2W - 18,
  });
  drawText(ctx, 'ශ්‍රේණිය', col3X + 8, rowCenter(4), {
    font: `700 21px ${FONT_SANS}`,
    maxWidth: c3W - 12,
  });
  drawText(ctx, record.grade || '-', col3X + c3W + c4W / 2, rowCenter(4), {
    font: valFont,
    align: 'center',
    maxWidth: c4W - 14,
  });

  // Row 5
  drawText(ctx, 'බැංකුව', col1X + 10, rowCenter(5), { font: labelFont, maxWidth: c1W - 18 });
  drawText(ctx, record.bankName || '-', col2X + 10, rowCenter(5), {
    font: valFont,
    maxWidth: c2W - 18,
  });
  drawText(ctx, 'ගිණුම', col3X + 8, rowCenter(5), {
    font: `700 21px ${FONT_SANS}`,
    maxWidth: c3W - 12,
  });
  drawText(ctx, record.accountNo || '-', col4X + 8, rowCenter(5), {
    font: `700 21px ${FONT_NUM}`,
    maxWidth: c4W - 14,
  });

  // Middle Section: Earnings (Left) & Deductions (Right)
  const midTop = metaY + metaH + 22;
  const colGap = 28;
  const halfColW = (innerW - colGap) / 2;
  const leftColX = innerX;
  const rightColX = innerX + halfColW + colGap;
  const dividerX = innerX + halfColW + colGap / 2;

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(dividerX, midTop);
  ctx.lineTo(dividerX, y0 + h - 182);
  ctx.stroke();

  // Sub-headers
  drawText(ctx, 'එකතු කිරීම්', leftColX + halfColW / 2, midTop + 18, {
    font: `800 26px ${FONT_SANS}`,
    align: 'center',
  });
  drawText(ctx, 'අඩුකිරීම්', rightColX + halfColW / 2, midTop + 18, {
    font: `800 26px ${FONT_SANS}`,
    align: 'center',
  });

  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(leftColX, midTop + 40);
  ctx.lineTo(leftColX + halfColW, midTop + 40);
  ctx.moveTo(rightColX, midTop + 40);
  ctx.lineTo(rightColX + halfColW, midTop + 40);
  ctx.stroke();

  const itemFont = `700 24px ${FONT_SANS}`;
  const amtFont = `700 22px ${FONT_NUM}`;
  const badgeFont = `700 19px ${FONT_NUM}`;

  const drawRowItem = (
    rx: number,
    rw: number,
    ry: number,
    label: string,
    amount: string,
    badge?: string
  ) => {
    const amtWidth = 138;
    const badgeW = badge !== undefined ? 60 : 0;
    const labelMax = rw - amtWidth - badgeW - 12;
    drawText(ctx, label, rx, ry, { font: itemFont, maxWidth: labelMax });

    if (badge !== undefined) {
      const bx = rx + rw - amtWidth - badgeW - 8;
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(bx, ry - 14, badgeW, 28);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(bx, ry - 14, badgeW, 28);
      drawText(ctx, badge, bx + badgeW / 2, ry, {
        font: badgeFont,
        align: 'center',
        maxWidth: badgeW - 6,
      });
    }

    drawText(ctx, amount, rx + rw, ry, {
      font: amtFont,
      align: 'right',
      maxWidth: amtWidth,
    });
  };

  const earningsRows: Array<{ label: string; amt: number; badge?: string }> = [
    { label: 'මූලික වැටුප', amt: record.basic },
    { label: 'නිෂ්පාදන දීමනාව', amt: record.prodAllow },
    { label: 'ශ්‍රේණිගත දීමනාව', amt: record.gradeAllow },
    { label: 'පැමිණීමේ දීමනාව', amt: record.attAllow },
    { label: 'ප්‍රවාහන දීමනාව', amt: record.transAllow },
    { label: 'රාත්‍රී දීමනාව', amt: record.nightAllow },
    { label: 'සාමාන්‍ය OT', amt: record.otAmt, badge: String(record.otHours) },
    { label: 'ද්විත්ව OT', amt: record.sotAmt, badge: String(record.sotHours) },
    { label: 'ත්‍රිත්ව OT', amt: record.totAmt },
    { label: 'පොහෝය දින', amt: record.poyaDayAmt },
    { label: 'ඉරිදා ගෙවීම්', amt: record.sundayAmt },
    { label: 'විශේෂ නිවාඩු', amt: record.specialLeaveAmt },
  ];

  const listStartY = midTop + 68;
  const earnStep = 55;
  earningsRows.forEach((item, idx) => {
    drawRowItem(
      leftColX,
      halfColW,
      listStartY + idx * earnStep,
      item.label,
      fmtLkr(item.amt),
      item.badge
    );
  });

  const deductionRows: Array<{ label: string; amt: number; badge?: string; bold?: boolean }> = [
    { label: 'දළ වැටුප', amt: record.gross, bold: true },
    { label: 'සේ.අ.අ 8%', amt: record.epf8 },
    {
      label: 'ප්‍රමාද පිටවීම',
      amt: record.lateDeduction,
      badge: String(Number((record.lateHours || 0).toFixed(2))),
    },
    {
      label: 'නිවාඩු (දින)',
      amt: record.unpaidDeduction,
      badge: String(Number((record.unpaidDays || 0).toFixed(2))),
    },
    { label: 'වැටුප් අත්තිකාරම්', amt: record.advance },
  ];

  const dedStep = 64;
  deductionRows.forEach((item, idx) => {
    const ry = listStartY + idx * dedStep;
    if (item.bold) {
      drawText(ctx, item.label, rightColX, ry, {
        font: `700 21px ${FONT_SANS}`,
        maxWidth: halfColW - 156,
      });
      drawText(ctx, fmtLkr(item.amt), rightColX + halfColW, ry, {
        font: amtFont,
        align: 'right',
        maxWidth: 148,
      });
    } else {
      drawRowItem(rightColX, halfColW, ry, item.label, fmtLkr(item.amt), item.badge);
    }
  });

  // Gross & Total Deductions Summary Bars (aligned horizontally)
  const summaryTop = y0 + h - 226;
  const summaryH = 44;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(leftColX, summaryTop);
  ctx.lineTo(leftColX + halfColW, summaryTop);
  ctx.moveTo(leftColX, summaryTop + summaryH);
  ctx.lineTo(leftColX + halfColW, summaryTop + summaryH);
  ctx.moveTo(rightColX, summaryTop);
  ctx.lineTo(rightColX + halfColW, summaryTop);
  ctx.moveTo(rightColX, summaryTop + summaryH);
  ctx.lineTo(rightColX + halfColW, summaryTop + summaryH);
  ctx.stroke();

  drawText(ctx, 'දළ වැටුප', leftColX, summaryTop + summaryH / 2, {
    font: `800 24px ${FONT_SANS}`,
  });
  drawText(ctx, fmtLkr(record.gross), leftColX + halfColW, summaryTop + summaryH / 2, {
    font: `800 24px ${FONT_NUM}`,
    align: 'right',
  });

  drawText(ctx, 'මුළු අඩුකිරීම්', rightColX, summaryTop + summaryH / 2, {
    font: `800 24px ${FONT_SANS}`,
  });
  drawText(ctx, fmtLkr(record.totalDeductions), rightColX + halfColW, summaryTop + summaryH / 2, {
    font: `800 24px ${FONT_NUM}`,
    align: 'right',
  });

  // Bottom Net Pay Section
  const netTop = y0 + h - 160;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(innerX, netTop);
  ctx.lineTo(innerX + innerW, netTop);
  ctx.stroke();

  const netRowY = netTop + 44;
  drawText(ctx, 'දළ:', innerX, netRowY, { font: `700 24px ${FONT_SANS}` });
  drawText(ctx, fmtLkr(record.gross), innerX + 68, netRowY, {
    font: `700 23px ${FONT_NUM}`,
  });

  const netStr = fmtLkr(record.net);
  ctx.save();
  ctx.font = `900 31px ${FONT_NUM}`;
  const netWidth = ctx.measureText(netStr).width;
  ctx.restore();

  drawText(ctx, netStr, innerX + innerW, netRowY, {
    font: `900 31px ${FONT_NUM}`,
    align: 'right',
  });
  drawText(ctx, 'ශුද්ධ වැටුප:', innerX + innerW - netWidth - 18, netRowY, {
    font: `800 26px ${FONT_SANS}`,
    align: 'right',
  });

  // Double underline under net pay
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(innerX + innerW - netWidth, netRowY + 20);
  ctx.lineTo(innerX + innerW, netRowY + 20);
  ctx.moveTo(innerX + innerW - netWidth, netRowY + 25);
  ctx.lineTo(innerX + innerW, netRowY + 25);
  ctx.stroke();

  // Bottom Footer
  const footerLineY = y0 + h - 72;
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, footerLineY);
  ctx.lineTo(innerX + innerW, footerLineY);
  ctx.stroke();

  drawText(
    ctx,
    'ඔබගේ සේවය සඳහා ස්තූතියි — දුරකථන - 0760958645 / 0332258961',
    cx,
    y0 + h - 38,
    {
      font: `700 21px ${FONT_SANS}`,
      align: 'center',
      maxWidth: innerW,
    }
  );

  ctx.restore();
}

/**
 * Generates an A4 Portrait (210mm x 297mm) multi-page PDF with 4 payslips per sheet
 * (2x2 grid + dashed cut guides) using native browser Unicode shaping so Sinhala
 * renders crisply with zero broken glyphs.
 */
export async function downloadPayslipsA4Pdf(
  slips: PayrollCalculationBreakdown[],
  monthLabel: string
): Promise<number> {
  if (slips.length === 0) return 0;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  // Exact 12px per mm (305 DPI: 2520 x 3564 px for A4 210mm x 297mm)
  const scale = 1.2;
  const canvasW = 2100;
  const canvasH = 2970;
  const margin = 40; // 4mm
  const gap = 40; // 4mm
  const slotW = (canvasW - margin * 2 - gap) / 2; // 990px (99mm)
  const slotH = (canvasH - margin * 2 - gap) / 2; // 1425px (142.5mm)

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(canvasW * scale);
  canvas.height = Math.round(canvasH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for PDF generation.');
  }
  ctx.scale(scale, scale);

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const totalPages = Math.ceil(slips.length / 4);

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    if (pageIdx > 0) {
      pdf.addPage('a4', 'portrait');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Subtle dashed A4 cut guides across center lines
    ctx.save();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.moveTo(canvasW / 2, margin / 2);
    ctx.lineTo(canvasW / 2, canvasH - margin / 2);
    ctx.moveTo(margin / 2, canvasH / 2);
    ctx.lineTo(canvasW - margin / 2, canvasH / 2);
    ctx.stroke();
    ctx.restore();

    for (let slot = 0; slot < 4; slot++) {
      const record = slips[pageIdx * 4 + slot];
      if (!record) continue;

      const col = slot % 2;
      const row = Math.floor(slot / 2);
      const sx = margin + col * (slotW + gap);
      const sy = margin + row * (slotH + gap);

      drawPayslipQuadrant(ctx, record, sx, sy, slotW, slotH);
    }

    const imgData = canvas.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', 0, 0, 210, 297, undefined, 'FAST');
  }

  const safeMonth = (monthLabel || 'Month').replace(/[^a-zA-Z0-9_-]/g, '_');
  pdf.save(`Dinusha_Salary_Slips_A4_${safeMonth}.pdf`);
  return totalPages;
}
