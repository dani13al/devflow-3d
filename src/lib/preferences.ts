import { useCallback, useEffect, useState } from 'react';

const REDUCE_EFFECTS_KEY = 'devflow_reduce_effects';
const REDUCE_EVENT = 'devflow:reduce-effects-changed';

export function getReduceEffectsPreference(): boolean | null {
  try {
    const raw = localStorage.getItem(REDUCE_EFFECTS_KEY);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function setReduceEffectsPreference(value: boolean): void {
  try {
    localStorage.setItem(REDUCE_EFFECTS_KEY, value ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(REDUCE_EVENT, { detail: { value } }));
}

export function detectIsMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 768;
}

export function shouldReduceEffects(): boolean {
  const pref = getReduceEffectsPreference();
  if (pref !== null) return pref;
  if (typeof window === 'undefined') return false;
  const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return Boolean(prefersReduced) || window.innerWidth < 768;
}

export function useReduceEffects() {
  const [explicitPref, setExplicitPref] = useState<boolean | null>(() => getReduceEffectsPreference());
  const [isMobile, setIsMobile] = useState<boolean>(() => detectIsMobileViewport());

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<{ value?: boolean }>).detail;
      setExplicitPref(typeof detail?.value === 'boolean' ? detail.value : getReduceEffectsPreference());
    };
    window.addEventListener('resize', onResize);
    window.addEventListener(REDUCE_EVENT, onChange);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener(REDUCE_EVENT, onChange);
    };
  }, []);

  const setReduceEffects = useCallback((next: boolean) => {
    setReduceEffectsPreference(next);
    setExplicitPref(next);
  }, []);

  const prefersReduced =
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const effective = explicitPref !== null ? explicitPref : prefersReduced || isMobile;

  return {
    reduceEffects: effective,
    explicitReduceEffects: explicitPref ?? false,
    isMobile,
    setReduceEffects,
  };
}
