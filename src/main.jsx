import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/dm-sans';
import { getStackSizes, LatkeScene } from './LatkeScene';
import { questions } from './poll.mjs';
import { ballotContentType, deviceOnly, requestPoll } from './poll-client';
import { LatkeControls, useLatkeControls } from './LatkeControls';
import './styles.css';

const assetPath = import.meta.env.BASE_URL + 'latke.webp';

function Icon({ type, size = 18 }) {
  const paths = {
    close: <path d="m6 6 12 12M18 6 6 18" />,
    next: <path d="M4 12h15m-6-6 6 6-6 6" />,
    pointer: <><path d="m5 3 14 9-7 1-3 6z" /><path d="m13 15 3 5" /></>,
    check: <path d="m5 12 4 4 10-10" />,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    {paths[type]}
  </svg>;
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    function change() { setReduced(media.matches); }
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  return reduced;
}

function ballotId() {
  const key = 'lotsa-latkes-ballot';
  const id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (symbol) => {
    const digit = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
    return (symbol === 'x' ? digit : (digit & 3) | 8).toString(16);
  });
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(existing)) return existing;
    localStorage.setItem(key, id);
  } catch {
    // The current page can still submit when browser storage is blocked.
  }
  return id;
}

function Hero({ reduced, voted, onOpen, pollOpen, debug, camera, physics, batch }) {
  return (
    <main className="hero" data-poll-open={pollOpen}>
      <LatkeScene key={batch} reduced={reduced} softened={pollOpen} debug={debug}
        cameraSettings={camera} physics={physics} />
      {debug && <>
        <div className="debug-legend" role="status"><span>Render mesh</span> · <span className="physics-key">Physics cage</span> · <span className="velocity-key">Velocity</span> · <kbd>D</kbd></div>
        <div className="title-safe-guide" aria-hidden="true"><span>Title-safe boundary · bottom third</span></div>
      </>}
      <div className="hero-scrim" />
      <header className="topbar">
        <span className="wordmark">
          <img src={assetPath} alt="" />
          <span>Lotsa Latkes!</span>
        </span>
      </header>
      <svg className="title-filters" aria-hidden="true" width="0" height="0">
        <defs>
          <filter id="ragged-title" x="-5%" y="-18%" width="110%" height="136%">
            <feTurbulence type="fractalNoise" baseFrequency=".055 .21" numOctaves="3" seed="31" result="noise" />
            <feColorMatrix in="noise" type="matrix" values="1 0 0 0 0  0 .38 0 0 .31  0 0 1 0 0  0 0 0 1 0" result="roughness" />
            <feDisplacementMap in="SourceGraphic" in2="roughness" scale="11" xChannelSelector="R" yChannelSelector="G" />
          </filter>
          <filter id="ragged-title-small" x="-6%" y="-16%" width="112%" height="132%">
            <feTurbulence type="fractalNoise" baseFrequency=".075 .26" numOctaves="3" seed="31" result="noise" />
            <feColorMatrix in="noise" type="matrix" values="1 0 0 0 0  0 .38 0 0 .31  0 0 1 0 0  0 0 0 1 0" result="roughness" />
            <feDisplacementMap in="SourceGraphic" in2="roughness" scale="5.5" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      <div className="hero-copy">
        <p className="kicker"><span aria-hidden="true">✦</span> The great Hanukkah latke poll <span aria-hidden="true">✦</span></p>
        <h1>Lotsa Latkes!</h1>
        <p className="lede">Everybody likes their latkes a little differently.<br className="desktop-break" /> How do you like yours?</p>
        <button className="button primary" type="button" aria-haspopup="dialog" onClick={onOpen}>
          {voted ? (deviceOnly ? 'See my ballot' : 'See the stacks') : 'Cast my vote'} <Icon type="next" size={17} />
        </button>
      </div>
      {!reduced && <div className="play-hint"><Icon type="pointer" size={16} />
        <span className="mouse-hint">Drag the latkes around</span><span className="touch-hint">Drag the latkes with your finger</span>
      </div>}
    </main>
  );
}

function VoteForm({ id, onSubmit, open }) {
  const [answers, setAnswers] = useState({});
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef(null);
  const question = questions[step];
  const finished = step === questions.length - 1;

  useEffect(() => {
    if (open) heading.current?.focus({ preventScroll: true });
  }, [open, step]);

  async function advance(event) {
    event.preventDefault();
    if (busy || answers[question.id] === undefined) return;
    if (!finished) {
      setStep(step + 1);
      return;
    }

    setBusy(true);
    setError('');
    try {
      onSubmit(await requestPoll('', {
        method: 'POST',
        headers: { 'Content-Type': ballotContentType },
        body: JSON.stringify({ id, answers }),
      }));
    } catch (failure) {
      const message = failure instanceof SyntaxError || failure instanceof TypeError
        ? 'The poll is temporarily unavailable. Please try again.' : failure.message;
      setError(message);
      setBusy(false);
    }
  }

  return (
    <form className="poll-content" onSubmit={advance}>
      <p className="question-count">Question {step + 1} of {questions.length}</p>
      <h2 id="poll-title" ref={heading} tabIndex={-1}>{question.title}</h2>
      {deviceOnly && step === 0 && <p className="result-tally">This preview saves your ballot in this browser.</p>}
      <fieldset className="options" key={question.id} aria-labelledby="poll-title">
        {question.options.map(({ label, description }, index) => (
          <label className="option" key={label}>
            <input type="radio" name={question.id} value={index} required checked={answers[question.id] === index}
              onChange={() => setAnswers((current) => ({ ...current, [question.id]: index }))} />
            <span className="radio-mark" />
            <span><strong>{label}</strong><small>{description}</small></span>
          </label>
        ))}
      </fieldset>
      <div className="form-actions">
        {step > 0 && <button type="button" className="button secondary" disabled={busy}
          onClick={() => { setError(''); setStep(step - 1); }}>Back</button>}
        <button className="button primary" type="submit" disabled={busy || answers[question.id] === undefined}>
          {busy ? 'Counting your ballot…' : finished ? 'Submit my ballot' : 'Continue'}
          <Icon type={finished ? 'check' : 'next'} size={17} />
        </button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  );
}

function ResultCard({ question, counts, total, reduced }) {
  const stacks = useMemo(() => getStackSizes(counts, total), [counts[0], counts[1], total]);
  const percentages = counts.map((count) => count / total * 100);
  const label = (value) => new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(value) + '%';
  return (
    <article className="result-card">
      <h3 aria-live="polite">{question.title}</h3>
      <div className="chart">
        <div className="chart-grid" aria-hidden="true" />
        <LatkeScene stacks={stacks} reduced={reduced} />
      </div>
      <ul className="chart-labels">
        {question.options.map((option, index) => (
          <li key={option.label}>
            <strong>{label(percentages[index])}</strong>
            <span>{option.label}</span>
            <small>{counts[index].toLocaleString()} {counts[index] === 1 ? 'vote' : 'votes'}</small>
          </li>
        ))}
      </ul>
    </article>
  );
}

function Results({ tally, reduced }) {
  const [selected, setSelected] = useState(0);
  const heading = useRef(null);
  const question = questions[selected];

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  return (
    <section className="poll-content result-content">
      <h2 id="poll-title" ref={heading} tabIndex={-1}>The latkes have spoken.</h2>
      <p className="result-tally">
        {tally.total.toLocaleString()} {tally.total === 1 ? 'ballot' : 'ballots'} counted. One latke is about 8%.
      </p>
      <div className="result-switcher" role="group" aria-label="Result to show">
        {questions.map((item, index) => (
          <button type="button" key={item.id} aria-pressed={selected === index}
            onClick={() => setSelected(index)}>{item.topic}</button>
        ))}
      </div>
      <ResultCard key={question.id} question={question} counts={tally.counts[question.id]}
        total={tally.total} reduced={reduced} />
    </section>
  );
}

function DeviceBallot({ tally }) {
  const heading = useRef(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <section className="poll-content result-content">
      <h2 id="poll-title" ref={heading} tabIndex={-1}>Your latke ballot</h2>
      <p className="result-tally">Saved on this browser. Shared results are offline.</p>
      <dl className="device-ballot">
        {questions.map((question) => (
          <div key={question.id}>
            <dt>{question.topic}</dt>
            <dd>{question.options[tally.counts[question.id][1]].label}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function App() {
  const [id] = useState(ballotId);
  const [tally, setTally] = useState(null);
  const [open, setOpen] = useState(false);
  const [debug, setDebug] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(() => new URLSearchParams(window.location.search).get('controls') === '1');
  const [batch, setBatch] = useState(0);
  const reset = useCallback(() => setBatch((value) => value + 1), []);
  const { store, camera, physics } = useLatkeControls(reset);
  const reduced = useReducedMotion();
  const dialog = useRef(null);
  const voted = Boolean(tally?.voted);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    async function refresh() {
      try {
        const result = await requestPoll('?ballot=' + encodeURIComponent(id), { signal: controller.signal });
        if (active) setTally((previous) => {
          if (previous && (result.total < previous.total || (previous.voted && !result.voted))) return previous;
          return result;
        });
      } catch {
        // The submission path can retry and display a response error.
      }
    }
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const interval = voted ? setInterval(refresh, 30_000) : null;
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener('focus', onFocus);
      clearInterval(interval);
    };
  }, [id, voted]);

  useEffect(() => {
    function shortcuts(event) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'F1') {
        event.preventDefault();
        if (!event.repeat) setControlsVisible((visible) => !visible);
        return;
      }
      if (event.repeat || event.key.toLowerCase() !== 'd') return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      setDebug((visible) => !visible);
    }
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  }, []);

  function showPoll() {
    dialog.current.showModal();
    setOpen(true);
  }

  return (
    <>
      <Hero reduced={reduced} voted={voted} onOpen={showPoll} pollOpen={open}
        debug={debug} camera={camera} physics={physics} batch={batch} />
      {!open && <LatkeControls store={store} visible={controlsVisible} />}
      <dialog ref={dialog} className="poll-dialog" aria-labelledby="poll-title" onClose={() => setOpen(dialog.current.open)}>
        <button className="dialog-close" type="button" aria-label="Close poll" onClick={() => dialog.current.close()}>
          <Icon type="close" size={20} />
        </button>
        {voted ? open && (deviceOnly ? <DeviceBallot tally={tally} /> : <Results tally={tally} reduced={reduced} />)
          : <VoteForm id={id} open={open} onSubmit={setTally} />}
        {open && <LatkeControls store={store} visible={controlsVisible} inQuiz />}
      </dialog>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
