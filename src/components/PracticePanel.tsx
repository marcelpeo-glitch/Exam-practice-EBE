import { useState } from 'react';
import { useI18n } from '../i18n';
import type { Blueprint } from '../predict/blueprint';
import { PRACTICE_FORMAT } from '../predict/courses';

interface Props {
  blueprint: Blueprint;
  generating: boolean;
  error: boolean;
  onStart: (topic: string) => void;
}

/** "Practise one topic": pick a topic and get a short set of new questions on it. */
export function PracticePanel({ blueprint: bp, generating, error, onStart }: Props) {
  const { t } = useI18n();
  const [topic, setTopic] = useState(bp.topics.find((x) => x.section === bp.sectionOrder[0])?.topic ?? '');
  return (
    <div className="practice-panel" data-testid="practice-panel">
      <div className="predict-text">
        <h3>{t('practice.title')}</h3>
        <p>{t('practice.intro', { n: PRACTICE_FORMAT.questions })}</p>
      </div>
      <div className="practice-pick">
        <select value={topic} onChange={(e) => setTopic(e.target.value)} aria-label={t('results.col.topic')} data-testid="practice-topic" lang="en">
          {bp.sectionOrder.map((s) => (
            <optgroup key={s} label={s}>
              {bp.topics
                .filter((x) => x.section === s)
                .map((x) => (
                  <option key={x.topic}>{x.topic}</option>
                ))}
            </optgroup>
          ))}
        </select>
        <button className="btn primary" onClick={() => onStart(topic)} disabled={generating || !topic} data-testid="practice-start">
          {t('practice.start')}
        </button>
      </div>
      {error && <div className="banner bad">{t('practice.error')}</div>}
    </div>
  );
}
