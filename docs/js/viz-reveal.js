// Scroll-in reveal for the data-viz panels (डेटा एनालिटिक्स). The charts are
// fully drawn in server-rendered markup; this script only arms them and plays
// the draw-in the first time each panel reaches the viewport. If the script is
// blocked, IntersectionObserver is missing, or reduced motion is requested,
// every bar, glyph and stack stays visible without animation.
(() => {
  const panels = [...document.querySelectorAll('[data-viz]')];
  if (!panels.length) return;

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduced || !('IntersectionObserver' in window)) {
    panels.forEach((panel) => panel.classList.add('is-live'));
    return;
  }

  panels.forEach((panel) => panel.classList.add('is-armed'));

  const observer = new IntersectionObserver(
    (entries, instance) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-live');
        entry.target.classList.remove('is-armed');
        instance.unobserve(entry.target);
      }
    },
    { threshold: 0.15, rootMargin: '0px 0px -6% 0px' },
  );

  panels.forEach((panel) => observer.observe(panel));
})();
