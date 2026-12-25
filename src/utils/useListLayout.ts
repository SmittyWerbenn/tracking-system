import { useState } from "react";
import { useMediaQuery } from "./useMediaQuery";

export type ListLayout = "baris" | "kotak";

const LAYOUT_KEY = "gms-shipment-layout";

function readLayout(): ListLayout | null {
  try {
    const v = localStorage.getItem(LAYOUT_KEY);
    return v === "baris" || v === "kotak" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Rows or cards for Data Pengiriman, remembered on this device. Without a choice: rows on a laptop, cards below it.
 * Phones always get cards (`canChoose` false): the table does not fit there.
 */
export function useListLayout() {
  const [chosen, setChosen] = useState<ListLayout | null>(readLayout);
  const canChoose = useMediaQuery("(min-width: 40rem)");
  const isLaptop = useMediaQuery("(min-width: 64rem)");
  const layout: ListLayout = canChoose ? (chosen ?? (isLaptop ? "baris" : "kotak")) : "kotak";

  function setLayout(next: ListLayout) {
    try {
      localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      /* ignore */
    }
    setChosen(next);
  }
  return { layout, setLayout, canChoose };
}
