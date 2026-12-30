import { describe, expect, it } from 'vitest';
import { blueprintFor } from '../predict/courses';
import { ALL_TEMPLATES, generatePredictedExam, generateTopicPractice } from '../predict/generate';
import type { Answers, Exam } from '../types';
import { loadExams } from './exams';
import { scoreExam, withBonus } from './scoring';

const exams = loadExams().exams;
const byId = (id: string) => exams.find((e) => e.id === id)!;
const bp = blueprintFor('EBC1005/EBC1006/EBC1007')!;
const pastStems = exams.flatMap((e) => e.questions.map((q) => q.stem));

/** Answer the first `m` maths and `s` statistics questions correctly (single-choice papers). */
function answers(e: Exam, m: number, s: number): Answers {
  const out: Answers = {};
  const left: Record<string, number> = { Mathematics: m, Statistics: s };
  for (const q of e.questions) if (left[q.section!]-- > 0) out[q.id] = q.correctAnswer as string;
  return out;
}
const score = (e: Exam, m: number, s: number) => scoreExam(e, e.questions.map((q) => q.id), answers(e, m, s), {}, 'full');

describe('minimum per subject', () => {
  const e = byId('qm1-2021-2022-first-sit');
  it('fails 12 + 4 although the grade is above 5.5', () => {
    const r = score(e, 12, 4);
    expect(r.grade).toBe(5.7);
    expect(r.passed).toBe(false);
    expect(r.passCheck).toEqual({ kind: 'rule', failures: [{ kind: 'minSection', min: 6, section: 'Statistics' }] });
  });
  it('passes 10 + 6 and fails 6 + 6 on the grade only', () => {
    expect(score(e, 10, 6).passed).toBe(true);
    expect(score(e, 6, 6).passCheck).toEqual({ kind: 'rule', failures: [{ kind: 'minGrade', min: 5.5 }] });
  });
  it('applies to every past paper and to predicted exams', () => {
    for (const x of exams) expect(x.grading?.passRule?.minSectionPoints, x.id).toBeTruthy();
    const p = generatePredictedExam({ blueprint: bp, seed: 7, pastStems });
    expect(p.grading?.passRule?.minSectionPoints).toEqual({ Mathematics: 6, Statistics: 6 });
  });
});

describe('bonus points', () => {
  const e = byId('qm1-2021-2022-first-sit');
  it('lifts the total but not a subject minimum', () => {
    const a = score(e, 8, 7); // 15 / 28
    expect(a.passed).toBe(false);
    expect(withBonus(e, a, 1.14)).toEqual({ points: 16.14, grade: 5.8, passed: true });
    expect(withBonus(e, score(e, 14, 5), 2).passed).toBe(false);
  });
  it('is capped, and never shows 5.5 for a fail', () => {
    expect(withBonus(e, score(e, 14, 14), 2)).toEqual({ points: 28, grade: 10, passed: true });
    expect(withBonus(e, score(e, 8, 7), 0.3)).toEqual({ points: 15.3, grade: 5.4, passed: false });
  });
});

describe('topic practice', () => {
  for (const t of bp.topics)
    it(`generates distinct questions on ${t.topic}`, () => {
      for (let seed = 1; seed <= 12; seed++) {
        const x = generateTopicPractice({ blueprint: bp, seed: seed * 7919, pastStems, topic: t.topic });
        expect(x.questions.length, `seed ${seed}`).toBeGreaterThanOrEqual(8);
        expect(x.questions.every((q) => q.topic === t.topic)).toBe(true);
        expect(new Set(x.questions.map((q) => q.stem)).size).toBe(x.questions.length);
      }
    });
  it('has templates for every topic', () => expect(bp.topics.every((t) => ALL_TEMPLATES.some((x) => x.topic === t.topic))).toBe(true));
});
