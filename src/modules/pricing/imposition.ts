import { PricingError, floatval } from "./types";

/** "23X36" / "23x36" → [23, 36] (floats, like PHP explode + floatval). */
export function parseSize(size: string): [number, number] {
  const [w, h] = String(size).trim().split(/x/i);
  if (w === undefined || h === undefined) throw new PricingError(`Invalid size "${size}"`);
  return [floatval(w), floatval(h)];
}

/**
 * Printable pages for a job: quantity × pages, halved when the item has more than one page
 * (two pages print on one sheet: side one and side two). Estimate.php sheets_calculation.
 */
export function totalPages(quantity: number, pagesInItem: number): number {
  const pages = !pagesInItem || pagesInItem === 1 ? 1 : pagesInItem;
  const total = pages * quantity;
  return pages === 1 ? total / 1 : total / 2;
}

/**
 * How many pieces of (itemW × itemH) fit on (sheetW × sheetH), trying both orientations.
 * `zeroAsOne` reproduces offset_pricing(), which replaces each 0 count with 1.
 */
export function piecesPerSheet(sheetW: number, sheetH: number, itemW: number, itemH: number, zeroAsOne = false): number {
  const f = (n: number) => {
    const v = Math.floor(n);
    return zeroAsOne && v === 0 ? 1 : v;
  };
  const widthByWidth = f(sheetW / itemW);
  const widthByHeight = f(sheetH / itemW);
  const heightByWidth = f(sheetW / itemH);
  const heightByHeight = f(sheetH / itemH);
  return Math.max(widthByWidth * heightByHeight, widthByHeight * heightByWidth);
}

/** Standard sizes are stored as "label/ups", e.g. "1/16" = 16 pieces per parent sheet. */
export function standardUps(itemSize: string): number {
  const ups = floatval(String(itemSize).split("/")[1]);
  if (!ups) throw new PricingError(`Invalid standard item size "${itemSize}"`);
  return ups;
}

/** Parent sheets needed (Estimate.php sheets_calculation). */
export function sheetsRequired(pages: number, piecesOnSheet: number): number {
  if (piecesOnSheet <= 0) throw new PricingError("Item size is greater than sheet size");
  return Math.ceil(pages / piecesOnSheet);
}

export const MM_PER_INCH = 25.4;
export const CM_PER_INCH = 2.54;

/** A user-typed parent sheet (inch or cm) in inches. */
export function customSheetInches(c: { width: number; height: number; unit: "inch" | "cm" }): [number, number] {
  return c.unit === "cm" ? [c.width / CM_PER_INCH, c.height / CM_PER_INCH] : [c.width, c.height];
}

/** Label for a custom sheet in inches, e.g. "20X30" or "7.87X11.81". */
export function customSheetLabel(c: { width: number; height: number; unit: "inch" | "cm" }): string {
  const f = (n: number) => String(Math.round(n * 100) / 100);
  const [w, h] = customSheetInches(c);
  return `${f(w)}X${f(h)}`;
}

export type ItemSizeInput = { kind: "standard"; value: string } | { kind: "custom"; width: number; height: number; unit: "mm" | "inch" };

/**
 * Parent sheets for an item on a sheet of (sheetW × sheetH) inches (Estimate.php sheets_calculation /
 * digital_sheets_calculation). Standard sizes use their stored ups; custom sizes are imposed.
 * Shared by the pricing engine and the builder's sheet-size dropdown so both show the same count.
 */
export function sheetsForItem(quantity: number, pagesInItem: number, itemSize: ItemSizeInput, sheetW: number, sheetH: number): number {
  const pages = totalPages(quantity, pagesInItem);
  if (itemSize.kind === "standard") return sheetsRequired(pages, standardUps(itemSize.value));
  let w = itemSize.width;
  let h = itemSize.height;
  if (itemSize.unit === "mm") {
    w = w / MM_PER_INCH;
    h = h / MM_PER_INCH;
  }
  return sheetsRequired(pages, piecesPerSheet(sheetW, sheetH, w, h));
}
