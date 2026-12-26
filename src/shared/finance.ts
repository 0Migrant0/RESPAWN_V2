// Shared money and inventory-cost math. Both the Worker (authoritative
// calculations on writes and reports) and the portal (live package calculator)
// import these functions, so a preview and the saved figure can never disagree.
//
// Money is stored in INTEGER minor units (piastres). A unit cost can be a
// fraction of one minor unit (24 units for 120 EGP = exactly 5, but 1 unit for
// 100 piastres is 4.166…), so unit costs are stored in micro-minor units:
// 1 minor unit = 1_000_000 micros. All products use BigInt so a large package
// cannot lose precision.

export const COST_SCALE = 1_000_000
const SCALE_BIG = BigInt(COST_SCALE)

/** Round half away from zero for a fraction of two BigInt values. */
export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) return 0n
  const negative = (numerator < 0n) !== (denominator < 0n)
  const absNum = numerator < 0n ? -numerator : numerator
  const absDen = denominator < 0n ? -denominator : denominator
  const rounded = (absNum * 2n + absDen) / (absDen * 2n)
  return negative ? -rounded : rounded
}

/** Cost per single unit in micro-minor units: package price ÷ units per package. */
export function unitCostMicros(packagePriceMinor: number, unitsPerPackage: number): number {
  if (!Number.isFinite(packagePriceMinor) || !Number.isFinite(unitsPerPackage)) return 0
  if (packagePriceMinor < 0 || unitsPerPackage <= 0) return 0
  const price = BigInt(Math.round(packagePriceMinor))
  const units = BigInt(Math.round(unitsPerPackage))
  if (units <= 0n) return 0
  return Number(roundDiv(price * SCALE_BIG, units))
}

/** A quantity times a unit cost (micros), rounded to whole minor units. */
export function microsToMinor(qty: number, costMicros: number): number {
  if (!Number.isFinite(qty) || !Number.isFinite(costMicros)) return 0
  if (qty === 0 || costMicros === 0) return 0
  const product = BigInt(Math.round(qty)) * BigInt(Math.round(costMicros))
  return Number(roundDiv(product, SCALE_BIG))
}

/** Weighted-average unit cost after adding `addQty` units at `addCostMicros`. */
export function weightedAverageMicros(
  oldQty: number,
  oldAvgMicros: number,
  addQty: number,
  addCostMicros: number,
): number {
  if (addQty <= 0) return oldAvgMicros
  if (oldQty <= 0) return addCostMicros
  const totalQty = BigInt(Math.round(oldQty + addQty))
  if (totalQty <= 0n) return addCostMicros
  const oldValue = BigInt(Math.round(oldQty)) * BigInt(Math.round(oldAvgMicros))
  const addValue = BigInt(Math.round(addQty)) * BigInt(Math.round(addCostMicros))
  return Number(roundDiv(oldValue + addValue, totalQty))
}

/** Unit cost after taking `removeQty` units out at `removeCostMicros` each. */
export function removedAverageMicros(
  oldQty: number,
  oldAvgMicros: number,
  removeQty: number,
  removeCostMicros: number,
): number {
  const remaining = oldQty - removeQty
  if (remaining <= 0) return 0
  const oldValue = BigInt(Math.round(oldQty)) * BigInt(Math.round(oldAvgMicros))
  const outValue = BigInt(Math.round(removeQty)) * BigInt(Math.round(removeCostMicros))
  const next = roundDiv(oldValue - outValue, BigInt(Math.round(remaining)))
  return Number(next < 0n ? 0n : next)
}

/** The whole package calculation shown in the purchase form and saved on a purchase. */
export function packageCost(packagePriceMinor: number, unitsPerPackage: number, packages: number) {
  const units = Math.max(0, Math.round(unitsPerPackage))
  const count = Math.max(0, Math.round(packages))
  const price = Math.max(0, Math.round(packagePriceMinor))
  return {
    unitCostMicros: unitCostMicros(price, units),
    totalUnits: units * count,
    totalCostMinor: price * count,
  }
}

/** Profit of one sold unit: selling price − unit cost, in whole minor units. */
export function profitPerUnitMinor(sellingPriceMinor: number, costMicros: number): number {
  const priceMicros = BigInt(Math.round(sellingPriceMinor)) * SCALE_BIG
  return Number(roundDiv(priceMicros - BigInt(Math.round(costMicros)), SCALE_BIG))
}

/**
 * Profit margin in basis points (10000 = 100%). Null when the selling price is
 * zero, because a margin on a free item is undefined, not zero.
 */
export function marginBp(sellingPriceMinor: number, costMicros: number): number | null {
  if (!Number.isFinite(sellingPriceMinor) || sellingPriceMinor <= 0) return null
  const priceMicros = BigInt(Math.round(sellingPriceMinor)) * SCALE_BIG
  const profitMicros = priceMicros - BigInt(Math.round(costMicros))
  return Number(roundDiv(profitMicros * 10000n, priceMicros))
}

/** Stock value: quantity × weighted-average unit cost, in whole minor units. */
export function inventoryValueMinor(qty: number, avgCostMicros: number): number {
  return microsToMinor(qty, avgCostMicros)
}

/** A percentage change from previous to current, null when previous is zero. */
export function changeBp(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null
  return Number(roundDiv(BigInt(Math.round(current - previous)) * 10000n, BigInt(Math.round(Math.abs(previous)))))
}
