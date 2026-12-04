import { useState, useEffect } from 'react';
import { CheckCircle2, HelpCircle, MessageSquare, Trash2, XCircle } from 'lucide-react';
import {
  deleteAnalysisFeedback,
  getAnalysisFeedback,
  upsertAnalysisFeedback,
} from '../services/workspaceApi';

/**
 * Private accuracy feedback widget (Section 19).
 * Stores feedback cleanly without mutating the immutable AI prediction or retraining models.
 */
export default function ResultFeedbackCard({
  analysisId,
  accessToken,
  feedbackType = 'authenticity', // 'authenticity' | 'speaker'
  modelVersion = null,
}) {
  const [choice, setChoice] = useState('');
  const [expectedLabel, setExpectedLabel] = useState('');
  const [comment, setComment] = useState('');
  const [savedRecord, setSavedRecord] = useState(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;
    setSavedRecord(null);
    setChoice('');
    setExpectedLabel('');
    setComment('');
    setStatusMsg('');
    setErrorMsg('');

    if (!analysisId || !accessToken) return undefined;
    getAnalysisFeedback(accessToken, analysisId)
      .then((fb) => {
        if (cancelled || !fb) return;
        setSavedRecord(fb);
        setChoice(fb.feedback_choice || '');
        setExpectedLabel(fb.expected_label || '');
        setComment(fb.comment || '');
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [analysisId, accessToken]);

  if (!analysisId || !accessToken) return null;

  const incorrectOptions =
    feedbackType === 'speaker'
      ? [
          { value: 'same_speaker', label: 'Same Speaker' },
          { value: 'different_speaker', label: 'Different Speaker' },
          { value: 'not_sure', label: 'Not Sure' },
        ]
      : [
          { value: 'human_voice', label: 'Human Voice' },
          { value: 'ai_generated_voice', label: 'AI-Generated Voice' },
          { value: 'not_sure', label: 'Not Sure' },
        ];

  const handleSave = async () => {
    if (!choice) return;
    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const saved = await upsertAnalysisFeedback(accessToken, analysisId, {
        feedbackChoice: choice,
        expectedLabel: choice === 'incorrect' ? expectedLabel || 'not_sure' : null,
        comment: comment.trim() || null,
        modelVersion,
      });
      setSavedRecord(saved);
      setStatusMsg('Feedback recorded privately. Original AI prediction preserved.');
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to save feedback right now.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!savedRecord) return;
    setSaving(true);
    setErrorMsg('');
    try {
      await deleteAnalysisFeedback(accessToken, analysisId);
      setSavedRecord(null);
      setChoice('');
      setExpectedLabel('');
      setComment('');
      setStatusMsg('Feedback removed.');
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to remove feedback.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="result-feedback-card"
      className="glass-card p-5 border border-brand-400/35 space-y-4 mt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-brand-300" />
          Is this analysis result correct?
        </h3>
        {savedRecord && (
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-brand-500/20 border border-brand-400/35 text-brand-200">
            Feedback Saved
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        {[
          { id: 'correct', label: 'Correct', Icon: CheckCircle2 },
          { id: 'incorrect', label: 'Incorrect', Icon: XCircle },
          { id: 'not_sure', label: 'Not Sure', Icon: HelpCircle },
        ].map(({ id, label, Icon }) => {
          const active = choice === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setChoice(id);
                if (id !== 'incorrect') setExpectedLabel('');
              }}
              data-testid={`feedback-choice-${id}`}
              className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition ${
                active
                  ? 'bg-brand-500/30 border-brand-400 text-white shadow-glow'
                  : 'bg-black/25 border-white/15 text-white/80 hover:border-white/30'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {choice === 'incorrect' && (
        <div className="p-3 rounded-xl bg-black/30 border border-white/15 space-y-2">
          <div className="text-xs font-medium text-white/85">
            What did you observe? (optional reviewed label)
          </div>
          <div className="flex flex-wrap gap-2">
            {incorrectOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setExpectedLabel(opt.value)}
                className={`px-3 py-1.5 rounded-lg text-xs border transition ${
                  expectedLabel === opt.value
                    ? 'bg-brand-500/30 border-brand-400 text-white font-semibold'
                    : 'bg-white/[0.06] border-white/15 text-white/75 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {choice && (
        <div className="space-y-2.5">
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
            rows={2}
            placeholder="Optional notes for reviewed evaluation (never alters AI model weights automatically)..."
            className="input-field text-xs py-2 resize-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              data-testid="feedback-submit-btn"
              className="btn-primary py-2 px-4 text-xs"
            >
              {saving ? 'Saving...' : savedRecord ? 'Update Feedback' : 'Submit Feedback'}
            </button>
            {savedRecord && (
              <button
                type="button"
                onClick={handleRemove}
                disabled={saving}
                className="btn-secondary py-2 px-3 text-xs text-red-200 border-red-400/30 hover:bg-red-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove Feedback
              </button>
            )}
          </div>
        </div>
      )}

      {statusMsg && <div className="text-xs text-brand-200">{statusMsg}</div>}
      {errorMsg && <div className="text-xs text-red-300">{errorMsg}</div>}
      <p className="text-[11px] text-white/55">
        Stored privately for future reviewed evaluation. Your feedback never overwrites original
        model predictions or retrains models automatically.
      </p>
    </div>
  );
}
