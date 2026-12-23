import { jsPDF } from "jspdf";

/** A4 width in mm - the resi page is always this wide; its height follows the content. */
const PAGE_W_MM = 210;
/** Render scale: 3 x 96dpi ≈ 288dpi, sharp on paper while keeping the file small. */
const RENDER_SCALE = 3;
/** JPEG quality for the image download: small text and the barcode stay clean. */
const JPG_QUALITY = 0.92;

export interface PodPhotoPage {
  title: string;
  awb: string;
  urls: string[];
}

async function waitForImages(root: HTMLElement) {
  if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(imgs.map((img) => (img.complete && img.naturalWidth ? Promise.resolve() : img.decode().catch(() => {}))));
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Rules of a stylesheet, or null when it did not load or is cross-origin (Google Fonts). */
function readRules(sheet: CSSStyleSheet | null): CSSRule[] | null {
  try {
    return sheet ? Array.from(sheet.cssRules) : null;
  } catch {
    return null;
  }
}

/**
 * html2canvas renders a copy of the page in an iframe, which downloads the stylesheet again. In a tab opened
 * before the latest deploy that file no longer exists, so the resi came out as plain unstyled text. Any app
 * stylesheet missing from the copy is filled in from the rules this tab already has in memory.
 */
async function restoreStyles(copy: Document) {
  const copies = Array.from(copy.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
  let restored = false;
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
    const rules = readRules(link.sheet);
    if (!rules?.length) continue;
    const target = copies.find((c) => c.href === link.href);
    if (readRules(target?.sheet ?? null)?.length) continue;
    const style = copy.createElement("style");
    style.textContent = rules.map((r) => r.cssText).join("\n");
    if (target) target.replaceWith(style);
    else copy.head.appendChild(style);
    restored = true;
  }
  if (!restored) return;
  // The fonts are only requested once the restored rules use them; reading a size applies those rules now.
  void copy.body.offsetHeight;
  await copy.fonts?.ready.catch(() => {});
}

/** Rasterises a rendered <ResiDocument>; the PDF and JPG downloads share this so both look the same. */
async function renderResiCanvas(el: HTMLElement): Promise<HTMLCanvasElement> {
  await waitForImages(el);
  const { default: html2canvas } = await import("html2canvas-pro");
  return html2canvas(el, {
    scale: RENDER_SCALE,
    useCORS: true,
    backgroundColor: "#ffffff",
    logging: false,
    width: el.offsetWidth,
    height: el.offsetHeight,
    windowWidth: el.offsetWidth,
    onclone: restoreStyles,
  });
}

/** Builds the resi as one JPG image, the same render as the first page of buildResiPdf. */
export async function buildResiJpg(el: HTMLElement): Promise<Blob> {
  const canvas = await renderResiCanvas(el);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPG_QUALITY));
  // Free the bitmap right away: phones run out of canvas memory on long exports.
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("gagal membuat JPG");
  return blob;
}

/**
 * Builds the resi PDF from a rendered <ResiDocument>: one page 210mm wide and exactly as tall as the resi
 * (no blank space under it, no shrink-to-fit - long text simply makes the page longer). POD photo pages,
 * when given, follow on their own A4 pages.
 */
export async function buildResiPdf(el: HTMLElement, opts: { title: string; podPages?: PodPhotoPage[] }): Promise<jsPDF> {
  const canvas = await renderResiCanvas(el);
  const heightMm = Math.max(1, (canvas.height / canvas.width) * PAGE_W_MM);
  // jsPDF swaps [w, h] to match `orientation`, so it must agree with the page shape.
  const pdf = new jsPDF({ unit: "mm", format: [PAGE_W_MM, heightMm], orientation: heightMm >= PAGE_W_MM ? "portrait" : "landscape", compress: true });
  // PNG keeps the text crisp and is smaller than JPEG for this mostly-white page (~150 KB for a normal resi).
  pdf.addImage(canvas, "PNG", 0, 0, PAGE_W_MM, heightMm, undefined, "FAST");
  pdf.setProperties({ title: opts.title, creator: "GMS Logistics" });

  for (const page of opts.podPages ?? []) {
    const imgs = (await Promise.all(page.urls.map(loadImage))).filter((x): x is HTMLImageElement => !!x);
    pdf.addPage("a4", "portrait");
    const margin = 10;
    pdf.setFontSize(9);
    pdf.setTextColor(100);
    pdf.text(page.title.toUpperCase(), margin, margin + 3);
    pdf.setFontSize(14);
    pdf.setTextColor(15);
    pdf.text(page.awb, margin, margin + 10);
    const top = margin + 15;
    const areaW = PAGE_W_MM - margin * 2;
    const areaH = 297 - top - margin;
    const cols = imgs.length > 1 ? 2 : 1;
    const rows = Math.max(1, Math.ceil(imgs.length / cols));
    const gap = 4;
    const cellW = (areaW - gap * (cols - 1)) / cols;
    const cellH = (areaH - gap * (rows - 1)) / rows;
    imgs.forEach((img, i) => {
      const ratio = Math.min(cellW / img.naturalWidth, cellH / img.naturalHeight);
      const w = img.naturalWidth * ratio;
      const h = img.naturalHeight * ratio;
      const x = margin + (i % cols) * (cellW + gap);
      const y = top + Math.floor(i / cols) * (cellH + gap);
      pdf.addImage(img, "JPEG", x, y, w, h, undefined, "FAST");
    });
  }
  return pdf;
}

/** Desktop Chrome / Edge / Firefox print a PDF from a hidden iframe; phones and Safari get the PDF in a new tab
 * (their own viewer has Print / Share). */
function canPrintPdfInIframe(): boolean {
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|CriOS|Edg|FxiOS|Firefox/.test(ua);
  return !mobile && !safari;
}

/** Call synchronously inside the click handler (before any await) so the new tab is not blocked as a pop-up. */
export function preparePrintWindow(): Window | null {
  return canPrintPdfInIframe() ? null : window.open("", "_blank");
}

export function printResiPdf(pdf: jsPDF, win: Window | null) {
  const url = URL.createObjectURL(pdf.output("blob"));
  if (win) {
    win.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  iframe.src = url;
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.open(url, "_blank");
    }
    setTimeout(() => {
      iframe.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  document.body.appendChild(iframe);
}

export function downloadResiPdf(pdf: jsPDF, filename: string) {
  pdf.save(filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`);
}
