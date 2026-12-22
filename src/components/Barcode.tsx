import { useEffect, useRef } from "react";
import JsBarcode from "jsbarcode";

interface BarcodeProps {
  data: string;
  /** Bar height in px. */
  height?: number;
  /** Width of the narrowest bar in px. */
  barWidth?: number;
  className?: string;
}

/** Code 128 barcode drawn client-side as SVG (sharp in the PDF, no network call). Text is not drawn under the
 * bars: the AWB number is already printed above it. */
export function Barcode({ data, height = 40, barWidth = 1.4, className = "" }: BarcodeProps) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current || !data) return;
    try {
      JsBarcode(ref.current, data, { format: "CODE128", height, width: barWidth, margin: 0, displayValue: false, background: "#ffffff", lineColor: "#000000" });
    } catch {
      // Characters Code 128 cannot encode: leave the barcode empty rather than break the resi.
    }
  }, [data, height, barWidth]);
  return <svg ref={ref} role="img" aria-label={`Barcode ${data}`} className={className} />;
}
