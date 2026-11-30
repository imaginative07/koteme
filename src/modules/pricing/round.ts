/** PHP round($v, $precision): half away from zero, with PHP's pre-rounding guard against 1.005-style float error. */
export function phpRound(value: number, precision = 0): number {
  const f = 10 ** precision;
  const scaled = value * f;
  const pre = Number(scaled.toPrecision(15)); // PHP pre-rounds to 15 significant digits
  const r = Math.sign(pre) * Math.floor(Math.abs(pre) + 0.5);
  return r / f;
}
