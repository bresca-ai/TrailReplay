/**
 * Math.min / Math.max over an array without spreading it into arguments:
 * a spread of a route-sized array (100k+ points) overflows the call stack.
 * Same results as Math.min(...values) / Math.max(...values), including
 * Infinity / -Infinity for an empty array and NaN when any value is NaN.
 */
export function arrayMin(values: ArrayLike<number>): number {
  let result = Infinity;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (Number.isNaN(value)) return NaN;
    if (value < result) result = value;
  }
  return result;
}

export function arrayMax(values: ArrayLike<number>): number {
  let result = -Infinity;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (Number.isNaN(value)) return NaN;
    if (value > result) result = value;
  }
  return result;
}
