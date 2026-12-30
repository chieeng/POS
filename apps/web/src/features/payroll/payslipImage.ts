import { netText, paidText, payslipRows, periodText, type PayslipDoc, WITH_YEAR } from './data';

const WIDTH = 720;
const PAD = 40;
const LINE = 44;

/**
 * PAY-08: the payslip drawn as a PNG, plain black on white so it reads the same in any chat app.
 * No library: a canvas the size of a phone screenshot. Null when the phone can't draw one.
 */
export async function payslipImage(doc: PayslipDoc, storeName: string): Promise<Blob | null> {
  const rows = payslipRows(doc);
  const height = PAD * 2 + LINE * (rows.length + 7);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = '#111111';
  ctx.textBaseline = 'middle';
  let y = PAD + LINE / 2;
  const left = (text: string, font: string) => {
    ctx.font = font;
    ctx.textAlign = 'left';
    ctx.fillText(text, PAD, y, WIDTH - PAD * 2);
  };
  const right = (text: string, font: string) => {
    ctx.font = font;
    ctx.textAlign = 'right';
    ctx.fillText(text, WIDTH - PAD, y);
  };
  const rule = () => {
    ctx.fillRect(PAD, y - LINE / 2, WIDTH - PAD * 2, 2);
  };

  left(storeName ? `${storeName} · Payslip` : 'Payslip', 'bold 26px sans-serif');
  y += LINE;
  left(doc.userName, 'bold 32px sans-serif');
  y += LINE;
  left(periodText(doc.periodStart, doc.periodEnd, WITH_YEAR), '24px sans-serif');
  y += LINE;
  rule();
  for (const row of rows) {
    ctx.font = '24px sans-serif';
    const width = ctx.measureText(row.amount).width;
    ctx.textAlign = 'left';
    ctx.fillText(row.label, PAD, y, WIDTH - PAD * 2 - width - 24);
    right(row.amount, '24px sans-serif');
    y += LINE;
  }
  rule();
  y += LINE / 2;
  left('Net pay', 'bold 30px sans-serif');
  right(netText(doc.net), 'bold 34px sans-serif');
  y += LINE * 1.5;
  left(paidText(doc, WITH_YEAR), '22px sans-serif');

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

/** Shares the image where the phone can (Android share sheet), otherwise downloads it. */
export async function shareOrDownload(blob: Blob, fileName: string): Promise<void> {
  const file = new File([blob], fileName, { type: 'image/png' });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file], title: fileName });
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
