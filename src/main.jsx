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
    external: <path d="M6 18 18 6M8 6h10v10" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    next: <path d="M4 12h15m-6-6 6 6-6 6" />,
    check: <path d="m5 12 4 4 10-10" />,
    share: <><path d="M12 16V3m-5 5 5-5 5 5M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6" /></>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    {paths[type]}
  </svg>;
}

function ShareLink() {
  const [message, setMessage] = useState('');
  const [manual, setManual] = useState(false);
  const [sharing, setSharing] = useState(false);
  const shareUrl = new URL(window.location.href);
  shareUrl.search = '';
  shareUrl.hash = '';
  const url = shareUrl.toString();
  async function share() {
    if (sharing) return;
    setSharing(true);
    setMessage('');
    setManual(false);
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Lotsa Latkes!', text: 'Vote on your favorite way to eat a latke.', url });
          return;
        } catch (error) {
          if (error.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(url);
        setMessage('Copied!');
        window.setTimeout(() => setMessage(''), 2000);
      } catch {
        setManual(true);
        setMessage('Copy this link:');
      }
    } finally {
      setSharing(false);
    }
  }
  return <div className="site-share">
    <button className="share-button" type="button" onClick={share} disabled={sharing}>
      <Icon type="share" size={14} /> {message === 'Copied!' ? 'Copied!' : 'Share'}
    </button>
    <span role="status" aria-live="polite">{message !== 'Copied!' ? message : ''}</span>
    {manual && <input aria-label="Share link" readOnly value={url} onFocus={(event) => event.target.select()} />}
  </div>;
}

function LatkePreloader({ ready }) {
  return <div className={`latke-preloader${ready ? ' is-ready' : ''}`} role="status" aria-live="polite" aria-hidden={ready}>
    <img src={assetPath} alt="" />
    <p>Warming up the skillet…</p>
    <div className="latke-loader-track" aria-hidden="true"><span /></div>
  </div>;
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
  const key = 'lotsa-latkes-ballot-v2';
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
  const [ready, setReady] = useState(false);
  const [showPreloader, setShowPreloader] = useState(true);
  const markReady = useCallback(() => setReady(true), []);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (!ready) setReady(true);
      setShowPreloader(false);
    }, ready ? 400 : 8000);
    return () => window.clearTimeout(timeout);
  }, [ready]);
  return (
    <main className="hero" data-poll-open={pollOpen}>
      <LatkeScene key={batch} reduced={reduced} softened={pollOpen} debug={debug}
        cameraSettings={camera} physics={physics} onReady={markReady} />
      {showPreloader && <LatkePreloader ready={ready} />}
      {debug && <>
        <div className="debug-legend" role="status"><span>Render mesh</span> · <span className="physics-key">Physics cage</span> · <span className="velocity-key">Velocity</span> · <kbd>D</kbd></div>
        <div className="title-safe-guide" aria-hidden="true"><span>Title-safe boundary · bottom third</span></div>
      </>}
      <div className="hero-scrim" />
      <ShareLink />
      <a className="creator-link" href="https://daveseidman.com" target="_blank" rel="noreferrer">
        <span><strong>made</strong>by<strong>dave</strong></span>
        <Icon type="external" size={14} />
      </a>
      <div className="hero-copy">
        <h1>Lotsa Latkes!</h1>
        <p className="lede">Everybody likes their latkes a little differently.<br className="desktop-break" /> How do you like yours?</p>
        <button className="button primary" type="button" aria-haspopup="dialog" onClick={onOpen}>
          {voted ? (deviceOnly ? 'See my ballot' : 'See the stacks') : 'Cast my vote'} <Icon type="next" size={17} />
        </button>
      </div>
    </main>
  );
}

function VoteForm({ id, onSubmit, onCancel, open, initialAnswers }) {
  const [answers, setAnswers] = useState(initialAnswers ?? {});
  const editing = Boolean(initialAnswers);
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [wipe, setWipe] = useState('');
  const transitionTimer = useRef(null);
  const heading = useRef(null);
  const question = questions[step];
  const finished = step === questions.length - 1;

  useEffect(() => {
    if (open) heading.current?.focus({ preventScroll: true });
  }, [open, step]);

  useEffect(() => () => window.clearTimeout(transitionTimer.current), []);

  function moveTo(nextStep) {
    if (wipe) return;
    setError('');
    setWipe('is-out');
    transitionTimer.current = window.setTimeout(() => {
      setStep(nextStep);
      setWipe('is-in');
      transitionTimer.current = window.setTimeout(() => setWipe(''), 360);
    }, 180);
  }

  async function advance(event) {
    event.preventDefault();
    if (busy || wipe || answers[question.id] === undefined) return;
    if (!finished) {
      moveTo(step + 1);
      return;
    }

    setBusy(true);
    setError('');
    try {
      onSubmit(await requestPoll('', {
        method: 'POST',
        headers: { 'Content-Type': ballotContentType },
        body: JSON.stringify({ id, answers, replace: editing }),
      }));
    } catch (failure) {
      const message = failure instanceof SyntaxError || failure instanceof TypeError
        ? 'The poll is temporarily unavailable. Please try again.' : failure.message;
      setError(message);
      setBusy(false);
    }
  }

  return (
    <form className={`poll-content vote-form question-wipe ${wipe}`} onSubmit={advance}>
      <p className="question-count">Question {step + 1} of {questions.length}</p>
      <h2 id="poll-title" className="poll-title" ref={heading} tabIndex={-1}>{question.title}</h2>
      {deviceOnly && step === 0 && <p className="result-tally">This preview saves your ballot in this browser.</p>}
      <fieldset className="options" key={question.id} aria-labelledby="poll-title">
        {question.options.map(({ label, artwork }, index) => (
          <label className="option" key={label}>
            <input type="radio" name={question.id} value={index} required checked={answers[question.id] === index}
              onChange={() => setAnswers((current) => ({ ...current, [question.id]: index }))} />
            <span className="radio-mark" aria-hidden="true" />
            <span className="option-art" aria-hidden="true" style={{
              backgroundPosition: `${(artwork % 3) * 50}% ${Math.floor(artwork / 3) * 100}%`,
              backgroundImage: `url(${import.meta.env.BASE_URL}poll-choices.webp)`,
            }} />
            <strong>{label}</strong>
          </label>
        ))}
      </fieldset>
      <div className="form-actions">
        {editing && step === 0 && <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>}
        {step > 0 && <button type="button" className="button secondary" disabled={busy}
          onClick={() => moveTo(step - 1)}>Back</button>}
        <button className="button primary" type="submit" disabled={busy || answers[question.id] === undefined}>
          {busy ? 'Counting your ballot…' : finished ? (editing ? 'Save changes' : 'Submit my ballot') : 'Continue'}
          <Icon type={finished ? 'check' : 'next'} size={17} />
        </button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  );
}

function ResultCard({ question, counts, total, reduced }) {
  const stacks = useMemo(() => getStackSizes(counts, total), [counts[0], counts[1], total]);
  const percentages = counts.map((count) => total ? count / total * 100 : 0);
  const label = (value) => new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(value) + '%';
  return (
    <article className="result-card">
      <h3 aria-live="polite">{question.title}</h3>
      <div className="chart">
        <div className="chart-grid" aria-hidden="true" />
        <LatkeScene stacks={stacks} reduced={reduced} />
      </div>
      <ul className={`chart-labels${question.options.length > 3 ? ' many-options' : ''}`}
        style={{ '--option-count': question.options.length }}>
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

function Results({ tally, reduced, onEdit }) {
  const [selected, setSelected] = useState(0);
  const heading = useRef(null);
  const question = questions[selected];

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  return (
    <section className="poll-content result-content">
      <h2 id="poll-title" className="poll-title results-title" ref={heading} tabIndex={-1}>The latkes have spoken.</h2>
      <p className="result-tally">
        {tally.total.toLocaleString()} {tally.total === 1 ? 'ballot' : 'ballots'} counted. One latke is about 10%.
      </p>
      <div className="result-switcher" role="group" aria-label="Result to show">
        {questions.map((item, index) => (
          <button type="button" key={item.id} aria-pressed={selected === index}
            onClick={() => setSelected(index)}>{item.topic}</button>
        ))}
      </div>
      <ResultCard key={question.id} question={question} counts={tally.counts[question.id]}
        total={tally.total} reduced={reduced} />
      {tally.answers && <button className="button secondary change-votes" type="button" onClick={onEdit}>Change my votes</button>}
    </section>
  );
}

function DeviceBallot({ tally, onEdit }) {
  const heading = useRef(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <section className="poll-content result-content">
      <h2 id="poll-title" className="poll-title" ref={heading} tabIndex={-1}>Your latke ballot</h2>
      <p className="result-tally">Saved on this browser. Shared results are offline.</p>
      <dl className="device-ballot">
        {questions.map((question) => (
          <div key={question.id}>
            <dt>{question.topic}</dt>
            <dd>{question.options[tally.counts[question.id][1]].label}</dd>
          </div>
        ))}
      </dl>
      <button className="button secondary change-votes" type="button" onClick={onEdit}>Change my votes</button>
    </section>
  );
}

function App() {
  const [id] = useState(ballotId);
  const [tally, setTally] = useState(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [debug, setDebug] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(() => new URLSearchParams(window.location.search).get('controls') === '1');
  const [batch, setBatch] = useState(0);
  const reset = useCallback(() => setBatch((value) => value + 1), []);
  const { store, camera, physics } = useLatkeControls(reset);
  const reduced = useReducedMotion();
  const dialog = useRef(null);
  const voted = Boolean(tally?.voted);

  useEffect(() => {
    if (editing) return;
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
  }, [id, voted, editing]);

  useEffect(() => {
    function shortcuts(event) {
      if (!import.meta.env.DEV) return;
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

  function closePoll() {
    if (dialog.current.open) return;
    setOpen(false);
    setEditing(false);
  }

  function showPoll() {
    dialog.current.showModal();
    setOpen(true);
  }

  return (
    <>
      <Hero reduced={reduced} voted={voted} onOpen={showPoll} pollOpen={open}
        debug={debug} camera={camera} physics={physics} batch={batch} />
      {!open && <LatkeControls store={store} visible={controlsVisible} />}
      <dialog ref={dialog} className="poll-dialog" aria-labelledby="poll-title" onClose={closePoll}>
        <button className="dialog-close" type="button" aria-label="Close poll" onClick={() => dialog.current.close()}>
          <Icon type="close" size={20} />
        </button>
        {voted && !editing ? open && (deviceOnly
          ? <DeviceBallot tally={tally} onEdit={() => setEditing(true)} />
          : <Results tally={tally} reduced={reduced} onEdit={() => setEditing(true)} />)
          : <VoteForm id={id} open={open} initialAnswers={editing ? tally.answers : null}
              onCancel={() => setEditing(false)} onSubmit={(result) => {
                setTally(result);
                setEditing(false);
              }} />}
        {open && <LatkeControls store={store} visible={controlsVisible} inQuiz />}
      </dialog>
    </>
  );
}

function Promo() {
  return (
    <main className="hero promo">
      <LatkeScene promo />
      <div className="hero-scrim" />
      <div className="hero-copy"><h1>Lotsa Latkes</h1></div>
    </main>
  );
}

const promo = new URLSearchParams(window.location.search).get('promo') === '1';
createRoot(document.getElementById('root')).render(promo ? <Promo /> : <App />);
