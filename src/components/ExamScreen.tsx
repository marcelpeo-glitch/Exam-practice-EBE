import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { courseShortName, examLabel, resolveImage } from '../lib/exams';
import { clearHighlights, highlightSupported, showHighlights } from '../lib/highlight';
import { fmtClock } from '../lib/format';
import { isAnswered, questionsById } from '../lib/scoring';
import { KEY_SESSION, loadDisplay, loadNotes, loadSession, newId, saveDisplay, saveNotes, saveSession, type Display } from '../lib/storage';
import type { AnswerValue, Exam, Question, Session } from '../types';
import { AnswerInput } from './AnswerInput';
import { Calculator } from './Calculator';
import { BookIcon, BoxIcon, CalcIcon, ClockIcon, ContrastIcon, FlagIcon, HighlighterIcon, NotesIcon } from './Icons';
import { LanguageSwitcher } from './LanguageSwitcher';
import { Modal } from './Modal';
import { QuestionStem } from './QuestionContent';

interface Props {
  exam: Exam;
  session: Session;
  onHandIn: (s: Session, auto: boolean) => void;
}

export function ExamScreen({ exam, session: initial, onHandIn }: Props) {
  const { t, tn, rich } = useI18n();
  // Start from the latest autosave for this attempt (the prop can be stale after Back/Forward or Resume).
  const [s, setS] = useState<Session>(() => {
    const saved = loadSession();
    return saved && saved.attemptId === initial.attemptId ? saved : initial;
  });
  const [remaining, setRemaining] = useState(() => s.remainingSec);
  const [calcOpen, setCalcOpen] = useState(false);
  const [resOpen, setResOpen] = useState(false);
  const [resTab, setResTab] = useState(0);
  const [overview, setOverview] = useState(false); // the hand-in dialog
  const [allQuestions, setAllQuestions] = useState(false);
  const [help, setHelp] = useState(false);
  const [instruction, setInstruction] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [highlighting, setHighlighting] = useState(false);
  // Text size, contrast and hidden clock are remembered for the next exam; notes belong to this attempt.
  const [display, setDisplay] = useState<Display>(loadDisplay);
  useEffect(() => saveDisplay(display), [display]);
  const [notes, setNotes] = useState(() => loadNotes(initial.attemptId));
  useEffect(() => saveNotes(initial.attemptId, notes), [notes, initial.attemptId]);
  const blockRef = useRef<HTMLDivElement>(null);
  const marks = useRef<Range[]>([]);
  const [confirm, setConfirm] = useState(false);
  const handedIn = useRef(false);
  // Time warnings at 10 minutes and 1 minute left (only when the countdown passes them while the exam is open).
  const [warning, setWarning] = useState<10 | 1 | null>(null);
  const lastRemaining = useRef(remaining);
  const scrollRef = useRef<HTMLDivElement>(null);
  // One tab owns the saved exam: the tab that opened it last. `owner` is this tab's token, stored inside the
  // saved session. When another tab or window takes the exam over (opens it, hands it in, discards or clears it),
  // this tab is `claimed`: it stops saving and cannot hand in, so it never overwrites or resurrects the other
  // tab's exam.
  const [owner] = useState(newId);
  const [claimed, setClaimed] = useState(false);
  useEffect(() => {
    // Take ownership when this screen opens. If the exam is no longer the saved one (handed in or replaced
    // elsewhere), do not bring it back.
    const cur = loadSession();
    if (cur && cur.attemptId === initial.attemptId) saveSession({ ...cur, owner });
    else setClaimed(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.storageArea !== window.localStorage) return;
      if (e.key === null) return setClaimed(true); // storage cleared
      if (e.key !== KEY_SESSION) return;
      let by: string | undefined;
      try {
        by = e.newValue ? (JSON.parse(e.newValue) as Session).owner : undefined;
      } catch {
        /* unreadable value: treat as taken over */
      }
      if (!e.newValue || by !== owner) setClaimed(true);
    };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, [owner]);
  // Taking over closes this tab's other dialogs so the notice below is never hidden behind one.
  useEffect(() => {
    if (claimed) {
      setOverview(false);
      setConfirm(false);
      setResOpen(false);
      setAllQuestions(false);
      setHelp(false);
      setInstruction(false);
    }
  }, [claimed]);

  const byId = useMemo(() => questionsById(exam), [exam]);
  const questions = useMemo(() => s.questionIds.map((id) => byId.get(id)).filter((q): q is Question => !!q), [s.questionIds, byId]);
  const idx = Math.min(s.currentIndex, questions.length - 1);
  const q = questions[idx];
  const totalPoints = questions.reduce((sum, qq) => sum + qq.points, 0);

  // Highlighter: marks belong to the question on screen and disappear when you leave it.
  useEffect(() => {
    marks.current = [];
    clearHighlights();
    return clearHighlights;
  }, [q.id]);
  const markSelection = () => {
    if (!highlighting) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (!blockRef.current?.contains(range.commonAncestorContainer)) return;
    marks.current.push(range.cloneRange());
    showHighlights(marks.current);
    sel.removeAllRanges();
  };

  // Countdown based on elapsed wall-clock time (robust against throttled timers in background tabs).
  useEffect(() => {
    let last = performance.now();
    let acc = 0;
    const id = window.setInterval(() => {
      const now = performance.now();
      acc += (now - last) / 1000;
      last = now;
      if (acc >= 1) {
        const whole = Math.floor(acc);
        acc -= whole;
        setRemaining((r) => Math.max(0, r - whole));
      }
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  // Autosave answers, flags, position and remaining time on every change (and every second).
  useEffect(() => {
    if (handedIn.current || claimed) return;
    const cur = loadSession();
    if (!cur || cur.attemptId !== s.attemptId || cur.owner !== owner) {
      setClaimed(true); // another tab took over before its storage event reached us
      return;
    }
    saveSession({ ...s, remainingSec: remaining, owner });
  }, [s, remaining, claimed, owner]);

  const handIn = useCallback(
    (auto: boolean) => {
      if (handedIn.current || claimed) return;
      const cur = loadSession();
      if (!cur || cur.attemptId !== s.attemptId || cur.owner !== owner) {
        setClaimed(true);
        return;
      }
      handedIn.current = true;
      onHandIn({ ...s, remainingSec: remaining }, auto);
    },
    [s, remaining, onHandIn, claimed, owner],
  );

  useEffect(() => {
    if (remaining <= 0) handIn(true);
  }, [remaining, handIn]);

  useEffect(() => {
    const prev = lastRemaining.current;
    lastRemaining.current = remaining;
    if (prev > 60 && remaining <= 60 && remaining > 0) setWarning(1);
    else if (prev > 600 && remaining <= 600 && remaining > 60) setWarning(10);
  }, [remaining]);
  useEffect(() => {
    if (warning === null) return;
    const id = window.setTimeout(() => setWarning(null), 12000);
    return () => window.clearTimeout(id);
  }, [warning]);

  const goTo = (i: number) => {
    setS((x) => ({ ...x, currentIndex: Math.max(0, Math.min(questions.length - 1, i)) }));
    scrollRef.current?.scrollTo({ top: 0 });
  };
  const setAnswer = (qid: string, v: AnswerValue | undefined) =>
    setS((x) => {
      const answers = { ...x.answers };
      if (v === undefined) delete answers[qid];
      else answers[qid] = v;
      return { ...x, answers };
    });
  const toggleFlag = (qid: string) => setS((x) => ({ ...x, flags: x.flags.includes(qid) ? x.flags.filter((f) => f !== qid) : [...x.flags, qid] }));

  const answeredCount = questions.filter((qq) => isAnswered(qq, s.answers[qq.id])).length;
  const unanswered = questions.map((qq, i) => ({ qq, i })).filter(({ qq }) => !isAnswered(qq, s.answers[qq.id]));
  const flagged = questions.map((qq, i) => ({ qq, i })).filter(({ qq }) => s.flags.includes(qq.id));
  const isFlagged = s.flags.includes(q.id);
  const low = remaining <= 300;
  const baseLabel = exam.prediction
    ? `${courseShortName(exam.courseName)} · ${t('predict.label')}`
    : exam.practice
      ? `${courseShortName(exam.courseName)} · ${t('practice.label', { topic: exam.practice.topic })}`
      : examLabel(exam);
  const label = s.mode === 'retry' ? `${baseLabel} · ${tn('common.retryOfN', questions.length)}` : baseLabel;
  // Overview tiles grouped by section (e.g. Mathematics 1–14, Statistics 15–28) when the exam has several.
  const groups: { section: string; items: { qq: Question; i: number }[] }[] = [];
  questions.forEach((qq, i) => {
    const sec = qq.section ?? '';
    if (groups.length && groups[groups.length - 1].section === sec) groups[groups.length - 1].items.push({ qq, i });
    else groups.push({ section: sec, items: [{ qq, i }] });
  });

  const tileState = (qq: Question) => {
    const ans = isAnswered(qq, s.answers[qq.id]);
    const fl = s.flags.includes(qq.id);
    return {
      ans,
      fl,
      state: `${ans ? 'answered' : 'unanswered'}${fl ? ', flagged' : ''}`,
      text: [t(ans ? 'exam.state.answered' : 'exam.state.unanswered'), ...(fl ? [t('exam.state.flagged')] : [])].join(', '),
    };
  };
  const cls = (...c: (string | false)[]) => c.filter(Boolean).join(' ');

  return (
    <div className={cls('exam tv', `fs-${display.fs}`, display.hc && 'hc')}>
      <div className="exam-top">
        <header className="exam-header">
          <div className="exam-title" title={label}>
            {label}
          </div>
          {exam.prediction && (
            <span className="pill predicted" title={t('predict.note')} data-testid="predicted-pill">
              {t('predict.label')}
            </span>
          )}
          <div className="spacer" />
          <button
            className="tv-icon text-size"
            onClick={() => setDisplay((d) => ({ ...d, fs: ((d.fs + 1) % 3) as Display['fs'] }))}
            aria-label={t('exam.textSize')}
            title={t('exam.textSize')}
            data-testid="text-size"
          >
            <span className="small-a">a</span>
            <span className="big-a">a</span>
          </button>
          <button
            className={cls('tv-icon', display.hc && 'active')}
            onClick={() => setDisplay((d) => ({ ...d, hc: !d.hc }))}
            aria-pressed={display.hc}
            aria-label={t('exam.contrast')}
            title={t('exam.contrast')}
            data-testid="contrast"
          >
            <ContrastIcon />
          </button>
          <LanguageSwitcher />
        </header>
        {exam.prediction && (
          <div className="predict-strip" data-testid="predicted-note">
            {t('predict.note')}
          </div>
        )}
      </div>
      {warning !== null && (
        <div className="time-warning" role="alert" data-testid="time-warning">
          <ClockIcon /> <span>{warning === 10 ? t('exam.warn10') : t('exam.warn1')}</span>
          <button className="btn small" onClick={() => setWarning(null)} aria-label={t('common.close')}>
            ✕
          </button>
        </div>
      )}

      <main className="qpane">
        <div className="qscroll" ref={scrollRef}>
          <div className="qblock" ref={blockRef} onMouseUp={markSelection} data-highlighting={highlighting || undefined}>
            <div className="qpoints" data-testid="question-points">
              {s.mode === 'retry' && <span className="muted small">{t('exam.originalNumber', { n: q.number })} · </span>}
              {tn('exam.points', q.points)}
            </div>
            <QuestionStem q={q} />
            <div className="answer-box">
              <AnswerInput key={q.id} q={q} value={s.answers[q.id]} onChange={(v) => setAnswer(q.id, v)} />
            </div>
          </div>
        </div>

        <footer className="tv-bar">
          <div className="tv-progress" aria-label={t('exam.questions')} role="group">
            {questions.map((qq, i) => {
              const st = tileState(qq);
              return (
                <button
                  key={qq.id}
                  className={cls('seg', st.ans && 'answered', st.fl && 'flagged', i === idx && 'current')}
                  onClick={() => goTo(i)}
                  aria-label={t('exam.tileAria', { n: i + 1, state: st.text })}
                  aria-current={i === idx ? 'step' : undefined}
                  title={`${i + 1}`}
                  data-testid={`tile-${i + 1}`}
                  data-state={st.state}
                />
              );
            })}
          </div>
          <div className="tv-row">
            <div className="tv-left">
              <button className="tv-btn light" onClick={() => setHelp(true)} data-testid="help">
                {t('exam.help')}
              </button>
              <button className="tv-btn light" onClick={() => setInstruction(true)} data-testid="instruction">
                {t('exam.instruction')}
              </button>
              <div className={low ? 'timer low' : 'timer'} role="timer" aria-live="off" data-testid="timer">
                <button
                  className="tv-icon tiny"
                  onClick={() => setDisplay((d) => ({ ...d, hideTime: !d.hideTime }))}
                  aria-pressed={display.hideTime}
                  aria-label={t(display.hideTime ? 'exam.showTime' : 'exam.hideTime')}
                  title={t(display.hideTime ? 'exam.showTime' : 'exam.hideTime')}
                  data-testid="timer-toggle"
                >
                  <BoxIcon on={display.hideTime} />
                </button>
                <span className="lbl">{t('exam.time')}</span>
                {/* The last five minutes are always shown. */}
                <span data-testid="timer-value" className={display.hideTime && !low ? 'hidden-time' : undefined}>
                  {fmtClock(remaining)}
                </span>
              </div>
            </div>
            <div className="spacer" />
            <div className="tv-tools">
              <button className={cls('tv-icon', calcOpen && 'active')} onClick={() => setCalcOpen((o) => !o)} aria-pressed={calcOpen} aria-label={t('exam.calculator')} title={t('exam.calculator')} data-testid="calc-toggle">
                <CalcIcon />
              </button>
              <button className={cls('tv-icon', notesOpen && 'active')} onClick={() => setNotesOpen((o) => !o)} aria-pressed={notesOpen} aria-label={t('exam.notes')} title={t('exam.notes')} data-testid="notes-toggle">
                <NotesIcon />
              </button>
              {highlightSupported && (
                <button className={cls('tv-icon', highlighting && 'active')} onClick={() => setHighlighting((o) => !o)} aria-pressed={highlighting} aria-label={t('exam.highlighter')} title={t('exam.highlighter')} data-testid="highlighter">
                  <HighlighterIcon />
                </button>
              )}
              {!!exam.resources?.length && (
                <button className="tv-icon" onClick={() => setResOpen(true)} aria-label={t('exam.formulaSheets')} title={t('exam.formulaSheets')} data-testid="resources">
                  <BookIcon />
                </button>
              )}
              <button className={cls('tv-icon', isFlagged && 'flagged')} onClick={() => toggleFlag(q.id)} aria-pressed={isFlagged} aria-label={t(isFlagged ? 'exam.flagged' : 'exam.flag')} title={t(isFlagged ? 'exam.flagged' : 'exam.flag')} data-testid="flag">
                <FlagIcon filled={isFlagged} />
              </button>
            </div>
            <span className="tv-count" data-testid="question-heading">
              {t('exam.questionOfTotal', { n: idx + 1, total: questions.length })}
            </span>
            <div className="tv-nav">
              <button className="tv-btn" onClick={() => setAllQuestions(true)} data-testid="overview">
                {t('exam.overview')}
              </button>
              <button className="tv-btn" onClick={() => setOverview(true)} data-testid="ready">
                {t('exam.endTest')}
              </button>
              <button className="tv-btn" onClick={() => goTo(idx - 1)} disabled={idx === 0} data-testid="prev">
                {t('exam.previous')}
              </button>
              <button className="tv-btn" onClick={() => goTo(idx + 1)} disabled={idx === questions.length - 1} data-testid="next">
                {t('exam.next')}
              </button>
            </div>
          </div>
        </footer>
      </main>

      {notesOpen && (
        <div className="notes-pad" role="dialog" aria-label={t('exam.notes')} data-testid="notes">
          <div className="calc-head">
            <span style={{ flex: 1 }}>{t('exam.notes')}</span>
            <button onClick={() => setNotesOpen(false)} aria-label={t('common.close')}>
              ✕
            </button>
          </div>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('exam.notesHint')} aria-label={t('exam.notes')} />
        </div>
      )}

      {allQuestions && (
        <Modal
          title={t('exam.overview')}
          onClose={() => setAllQuestions(false)}
          testId="question-overview"
          footer={
            <>
              <button className="btn" onClick={() => setAllQuestions(false)}>
                {t('handin.backToExam')}
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  setAllQuestions(false);
                  setOverview(true);
                }}
              >
                {t('exam.endTest')}
              </button>
            </>
          }
        >
          <div className="nav">
            {groups.map((grp) => (
              <div key={`${grp.section}-${grp.items[0].i}`} className="tile-group">
                {groups.length > 1 && grp.section && (
                  <div className="tile-group-label" lang="en">
                    {grp.section}
                  </div>
                )}
                <div className="tiles">
                  {grp.items.map(({ qq, i }) => {
                    const st = tileState(qq);
                    return (
                      <button
                        key={qq.id}
                        className={cls('tile', st.ans && 'answered', i === idx && 'current')}
                        onClick={() => {
                          setAllQuestions(false);
                          goTo(i);
                        }}
                        aria-label={t('exam.tileAria', { n: i + 1, state: st.text })}
                        aria-current={i === idx ? 'step' : undefined}
                        data-testid={`ov-tile-${i + 1}`}
                      >
                        {i + 1}
                        {st.fl && (
                          <span className="flagmark" aria-hidden="true">
                            <svg viewBox="0 0 10 10">
                              <path d="M2 9V1h6L7 3l1 2H2" fill="currentColor" />
                            </svg>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="legend">
              <div>
                <span className="sw answered" />
                {t('exam.legend.answered')}
              </div>
              <div>
                <span className="sw" />
                {t('exam.legend.unanswered')}
              </div>
              <div>
                <span className="sw flag" />
                {t('exam.legend.flagged')}
              </div>
            </div>
            <div className="counts">
              {t('exam.countAnswered', { answered: answeredCount, total: questions.length })}
              <br />
              {tn('exam.countFlagged', flagged.length)}
            </div>
          </div>
        </Modal>
      )}

      {help && (
        <Modal title={t('exam.help')} onClose={() => setHelp(false)} testId="help-modal">
          <p>{t('exam.helpBody')}</p>
          {highlightSupported && <p className="muted">{t('exam.highlightHint')}</p>}
        </Modal>
      )}

      {instruction && (
        <Modal title={t('exam.instruction')} onClose={() => setInstruction(false)} testId="instruction-modal">
          <p>{t('exam.instructionBody', { n: questions.length, points: totalPoints, minutes: Math.round(s.durationSec / 60) })}</p>
          <p className="muted">{t('exam.instructionSave')}</p>
        </Modal>
      )}

      {calcOpen && <Calculator onClose={() => setCalcOpen(false)} />}

      {resOpen && exam.resources && (
        <Modal title={t('exam.resourcesTitle')} onClose={() => setResOpen(false)} wide>
          <div className="tabs">
            {exam.resources.map((r, i) => (
              <button key={r.src} className={i === resTab ? 'btn small active' : 'btn small'} onClick={() => setResTab(i)}>
                {r.title}
              </button>
            ))}
          </div>
          <img className="resource-img" src={resolveImage(exam.resources[resTab].src)} alt={exam.resources[resTab].title} />
        </Modal>
      )}

      {overview && (
        <Modal
          title={t('handin.title')}
          onClose={() => setOverview(false)}
          testId="handin-overview"
          footer={
            <>
              <button className="btn" onClick={() => setOverview(false)}>
                {t('handin.backToExam')}
              </button>
              <button
                className="btn primary"
                data-testid="handin-continue"
                onClick={() => {
                  setOverview(false);
                  setConfirm(true);
                }}
              >
                {t('handin.handIn')}
              </button>
            </>
          }
        >
          <p>{rich('handin.summary', { answered: answeredCount, total: questions.length, time: fmtClock(remaining) })}</p>
          <div>
            <strong>{t('handin.notAnswered', { n: unanswered.length })}</strong>
            {unanswered.length === 0 ? (
              <p className="muted">{t('handin.allAnswered')}</p>
            ) : (
              <div className="chips" data-testid="unanswered-list">
                {unanswered.map(({ i }) => (
                  <button
                    key={i}
                    className="chip"
                    onClick={() => {
                      setOverview(false);
                      goTo(i);
                    }}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div>
            <strong>{t('handin.flagged', { n: flagged.length })}</strong>
            {flagged.length === 0 ? (
              <p className="muted">{t('handin.noneFlagged')}</p>
            ) : (
              <div className="chips" data-testid="flagged-list">
                {flagged.map(({ i }) => (
                  <button
                    key={i}
                    className="chip flag"
                    onClick={() => {
                      setOverview(false);
                      goTo(i);
                    }}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="small muted">{t('handin.clickNumber')}</p>
        </Modal>
      )}

      {confirm && (
        <Modal
          title={t('handin.sure')}
          onClose={() => setConfirm(false)}
          testId="handin-confirm"
          footer={
            <>
              <button className="btn" onClick={() => setConfirm(false)}>
                {t('common.cancel')}
              </button>
              <button className="btn primary" onClick={() => handIn(false)} data-testid="handin-confirm-yes">
                {t('handin.yes')}
              </button>
            </>
          }
        >
          <p>{t('handin.final')}</p>
          {unanswered.length > 0 && <p className="muted">{tn('handin.stillUnanswered', unanswered.length)}</p>}
        </Modal>
      )}

      {claimed && (
        <Modal
          title={t('claimed.title')}
          testId="claimed-modal"
          footer={
            <a className="btn primary" href="#/" data-testid="claimed-leave">
              {t('claimed.leave')}
            </a>
          }
        >
          <p>{t('claimed.body')}</p>
          <p className="muted">{t('claimed.hint', { resume: t('common.resume') })}</p>
        </Modal>
      )}
    </div>
  );
}
