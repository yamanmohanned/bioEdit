import { useEffect } from 'react';
import { TOUR_STEPS, stepAt } from '../tour';
import { endTour, tourGo, tourSync, useStore } from '../store';

/**
 * The guided tour card: one step at a time, never taking the keyboard away from the grid. The card is a labelled region with a
 * polite live text, so a screen reader hears each new step; all three buttons are ordinary buttons reached with Tab.
 */
export function TourCard() {
  const tour = useStore((x) => x.tour);
  const session = useStore((x) => (x.tour ? x.sessions[x.tour.caseId] : undefined));
  const panel = useStore((x) => x.panel);
  const revision = session?.summary.revision;
  const hasSel = !!session?.sel;
  const hasDraft = !!session?.draft;
  const hasPreview = !!session?.preview;
  useEffect(() => { tourSync(); }, [tour?.step, revision, hasSel, hasDraft, hasPreview, panel, !!session]);
  if (!tour || !session) return null;
  const step = stepAt(tour.step);
  if (!step) return null;
  const last = tour.step === TOUR_STEPS.length - 1;
  return (
    <section className="tourcard" role="region" aria-label="Guided tour" data-testid="tour-card" data-step={step.id} data-index={tour.step}>
      <div className="tourhead">
        <strong data-testid="tour-title">{step.title}</strong>
        <span className="sub" data-testid="tour-count">Step {tour.step + 1} of {TOUR_STEPS.length}</span>
      </div>
      <p aria-live="polite" data-testid="tour-text">{step.text}</p>
      {step.waiting ? <p className="sub" data-testid="tour-waiting">{step.waiting}</p> : null}
      <div className="row">
        <button type="button" onClick={() => tourGo(tour.step - 1)} disabled={tour.step === 0} data-testid="tour-back">Back</button>
        {last
          ? <button type="button" className="primary" onClick={endTour} data-testid="tour-done">Finish</button>
          : <button type="button" className="primary" onClick={() => tourGo(tour.step + 1)} data-testid="tour-next">{step.done ? 'Skip this step' : 'Next'}</button>}
        {last ? null : <button type="button" className="quiet" onClick={endTour} data-testid="tour-end">End the tour</button>}
      </div>
    </section>
  );
}
