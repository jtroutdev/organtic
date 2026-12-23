/** What a batch reports when it was asked to stop between changes. */
export const STOPPED = "You stopped the batch.";
/** What a batch reports when it was asked before its first change. */
export const STOPPED_BEFORE = `${STOPPED} Nothing was changed.`;
/** What an undo reports when it was. */
export const UNDO_STOPPED =
  "You stopped the undo part-way. Undo the batch again from History to put back the rest.";
/** Whether something ended because the person asked, which is not a failure. */
export const byPerson = (message: string | undefined) => !!message?.startsWith("You stopped ");

/** A change a batch passed over while it went on with the rest. */
export type Unmade = {
  /** The file's or folder's own name. */
  name: string;
  reason: string;
};

/** What applying a batch came to, once its first change had begun. */
export type BatchResult = {
  id: string;
  /** Changes made. */
  completed: number;
  warnings: Unmade[];
  /** Imported folders that now have a new name. */
  renamed: { from: string; to: string }[];
  /** Why it ended before its last change; `STOPPED` when the person asked. Absent when it finished. */
  stopped?: string;
};
