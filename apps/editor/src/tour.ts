/**
 * The guided tour on the bundled sample alignment. Pure logic: the steps, and which of them finish by themselves when the person
 * does what the step asks. The tour never edits anything for the person; it only watches what they do.
 */
export interface TourContext {
  /** The revision when this step was entered; an edit or an undo is measured against it. */
  base: string;
  revision: string;
  hasSelection: boolean;
  hasDraft: boolean;
  hasPreview: boolean;
  /** The bulk Find panel is open. */
  findOpen: boolean;
}

export interface TourStep {
  id: 'look' | 'select' | 'type' | 'confirm' | 'undo' | 'find' | 'finish';
  title: string;
  text: string;
  /** Does the step finish by itself? Steps without it wait for Next. */
  done?: (c: TourContext) => boolean;
  /** What to do when `done` is not reached yet (also read aloud by the status line). */
  waiting?: string;
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'look', title: 'The sample alignment',
    text: 'Six invented DNA sequences, 72 columns wide. Each row is one record; each column is one position of the alignment. A dash is a gap. The names say "synthetic": none of this is data from a study. Nothing you do here can change a file on your disk.',
  },
  {
    id: 'select', title: 'Choose a place',
    text: 'Click any base in the grid, or move with the arrow keys. The status line shows the alignment column and the position in the sequence of the cell you chose.',
    done: (c) => c.hasSelection, waiting: 'Waiting for you to choose a cell.',
  },
  {
    id: 'type', title: 'Start a change',
    text: 'Type a base, for example A, C, G or T. Nothing is written yet: the change is only drafted, and the right-hand panel describes it.',
    done: (c) => c.hasDraft || c.hasPreview, waiting: 'Waiting for you to type a base.',
  },
  {
    id: 'confirm', title: 'Check it, then write it',
    text: 'Press Enter to see exactly what would change, then Enter again to write it as one revision. Escape drops the draft instead. The original sequence is kept and the revision can be undone.',
    done: (c) => c.revision !== c.base, waiting: 'Waiting for you to confirm the change with Enter.',
  },
  {
    id: 'undo', title: 'Take it back',
    text: 'Press Ctrl+Z. The case returns to the revision before your change; Ctrl+Y brings the change back. Every change in this program can be undone the same way.',
    done: (c) => c.revision === c.base, waiting: 'Waiting for you to press Ctrl+Z.',
  },
  {
    id: 'find', title: 'Find and replace',
    text: 'Press Ctrl+F to search the whole alignment. Ctrl+Alt+H replaces every match after showing them all; one Undo takes back the whole replacement. Press Ctrl+K at any time to search every command by name.',
    done: (c) => c.findOpen, waiting: 'Press Ctrl+F to open Find, or choose Next to skip.',
  },
  {
    id: 'finish', title: 'Keeping your work',
    text: 'Your changes are stored automatically in a local case. Use File > Export to write a reviewed copy to a file you choose, and "Save a backup of this case" to keep the whole history. Press Ctrl+K and type "keyboard" to see every shortcut.',
  },
];

export function stepAt(i: number): TourStep | null {
  return TOUR_STEPS[i] ?? null;
}

/** The step to show now: the current one, or the next ones that the person has already finished by what they did. */
export function advance(step: number, ctx: TourContext): number {
  let i = step;
  for (;;) {
    const s = stepAt(i);
    if (!s || !s.done || !s.done(ctx) || i >= TOUR_STEPS.length - 1) return i;
    i += 1;
  }
}
