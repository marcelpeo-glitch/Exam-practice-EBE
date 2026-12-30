// Courses that can generate a predicted exam: a stored blueprint plus question templates for its topics.
import type { PassRule } from '../types';
import type { Blueprint } from './blueprint';

const stored = import.meta.glob('/data/blueprints/*.json', { eager: true, import: 'default' }) as Record<string, Blueprint>;

/** "EBC1005/EBC1006/EBC1007" → "ebc1005-ebc1006-ebc1007.json" */
export const blueprintFileName = (courseCode: string) => `${courseCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;

export function blueprintFor(courseCode: string): Blueprint | undefined {
  return stored[`/data/blueprints/${blueprintFileName(courseCode)}`];
}

/** Fixed format of every predicted exam: 28 questions in 2 hours. */
export const PREDICTED_FORMAT = { questions: 28, durationMinutes: 120 } as const;

/** QM1 course manual: at least 6 points in each subject. The overall pass mark (5.5 on a straight percentage) is an estimate. */
export const PREDICTED_PASS_RULE: PassRule = {
  minGrade: 5.5,
  minSectionPoints: { Mathematics: 6, Statistics: 6 },
  description:
    'QM1 course manual: at least 6 points in both mathematics and statistics. The overall pass mark used here (5.5 as a straight percentage) is an estimate; check the official conversion on Canvas.',
};

/** Practice on one topic: 10 questions at the pace of the predicted exam. */
export const PRACTICE_FORMAT = { questions: 10, durationMinutes: 43 } as const;
