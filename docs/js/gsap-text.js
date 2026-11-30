// Lazily imported by motion-loader.js once the first card approaches.
// Builds GSAP ScrollTrigger timelines for every div.card on the page: the card
// lifts into place while its headline lifts out of a clip mask and supporting
// content follows on a stagger. The hero is skipped here because the loader
// animates it immediately.
const CARD = 'div.card';
const TEXT = ['.k', 'h1', 'h2', 'h3', '.big', '.hero-intro'].join(',');
const EXTRAS = [
  '.tiles .tile',
  '.team-kpi',
  '.summary-kpi',
  '.summary-visual',
  '.tier-row',
  '.comp',
  '.ward-row',
  '.amethi-ac-row',
].join(',');

const unique = (nodes) => [...new Set(nodes)];

export function initCardTextMotion() {
  const { gsap, ScrollTrigger } = window;
  if (!gsap || !ScrollTrigger) return;

  // Reduced motion gets short opacity-only fades instead of the full clipped
  // lift, so the reveals are still perceptible without large movement.
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const hiddenText = reduced
    ? { opacity: 0 }
    : {
        opacity: 0,
        yPercent: 38,
        rotation: 1.4,
        clipPath: 'inset(0% 0% 100% 0%)',
        transformOrigin: '0% 100%',
      };
  const shownText = reduced
    ? { opacity: 1 }
    : {
        opacity: 1,
        yPercent: 0,
        rotation: 0,
        clipPath: 'inset(0% 0% 0% 0%)',
      };
  const fade = { duration: 0.35, ease: 'none' };

  // Keep this entrance in sync with hiddenCard / shownCard in motion-loader.js
  // so every div.card, in a step or not, reveals identically.
  const cardHidden = reduced
    ? { opacity: 0 }
    : { opacity: 0, y: 26, scale: 0.985, transformOrigin: '50% 50%' };
  const cardShown = reduced
    ? { opacity: 1, ...fade }
    : { opacity: 1, y: 0, scale: 1, duration: 0.9 };

  const hero = document.getElementById('hero');
  const heroCard = hero?.querySelector(':scope > div.card') || hero?.querySelector('div.card');
  const cards = [...document.querySelectorAll(CARD)].filter((card) => card !== heroCard);

  cards.forEach((card) => {
    const text = unique([...card.querySelectorAll(TEXT)]);
    const extras = [...card.querySelectorAll(EXTRAS)];

    gsap.set(card, cardHidden);
    if (text.length) gsap.set(text, hiddenText);
    if (extras.length) gsap.set(extras, { opacity: 0, ...(reduced ? {} : { y: 18 }) });

    // Trigger on the card itself (not a surrounding full-height step). Cards
    // are centred in 100vh sections, so a step-based trigger fires while the
    // card is still a viewport away and the animation is missed.
    const tl = gsap.timeline({
      scrollTrigger: {
        trigger: card,
        start: 'top 88%',
        toggleActions: 'play none none none',
        once: true,
        invalidateOnRefresh: true,
      },
      defaults: { ease: 'expo.out' },
    });

    tl.to(card, { ...cardShown }, 0);
    if (text.length) {
      tl.to(
        text,
        reduced
          ? { ...shownText, ...fade }
          : { ...shownText, duration: 1, stagger: 0.12 },
        0.08,
      );
    }
    if (extras.length) {
      tl.to(
        extras,
        reduced
          ? { opacity: 1, ...fade }
          : { opacity: 1, y: 0, duration: 0.7, stagger: 0.055 },
        0.2,
      );
    }
  });

  ScrollTrigger.refresh();
}
