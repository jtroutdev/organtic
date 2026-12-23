/** A typed number as a number: empty is null, and anything but digits is NaN, which the rules refuse. */
export function typed(value: string | number): number | null {
  const text = String(value).trim();
  if (text === "") return null;
  return /^\d+$/.test(text) ? Number(text) : Number.NaN;
}

/**
 * Whether a field holds something that is not a number, such as "-". The browser gives its value
 * as empty then, which would pass for a field left empty on purpose.
 */
export const unreadable = (field: { validity: Pick<ValidityState, "badInput"> }) => field.validity.badInput;
