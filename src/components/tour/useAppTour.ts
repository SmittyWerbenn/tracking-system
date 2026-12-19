// Runs the tutorial tour for the signed-in user's role (driver.js).
// - Starts automatically the first time an account opens its portal: the
//   server keeps, per account, which tour was finished or skipped
//   (GET/POST /api/me/tours), so it does not come back on another device.
// - start() replays it on demand (the "Panduan" button).
import { driver, type Driver, type DriveStep } from "driver.js";
import "driver.js/dist/driver.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../store/AuthContext";
import { api } from "../../utils/apiClient";
import { TOURS, tourKeyForRole, type TourDef, type TourKey } from "./tours";

interface TourRow {
  tourKey: string;
  status: "completed" | "skipped";
  version: number;
}

interface Options {
  /** Called right before the tour shows (e.g. to open the mobile sidebar). */
  onBeforeStart?: () => void;
  /** Called after the tour closes. */
  onEnd?: () => void;
}

const samePath = (a: string, b: string) => (a.replace(/\/+$/, "") || "/") === (b.replace(/\/+$/, "") || "/");

function isVisible(el: Element | null): el is HTMLElement {
  return !!el && (el as HTMLElement).getClientRects().length > 0;
}

/**
 * Indexes (in def.steps) of the steps this user gets: a step whose anchor this role does not see is
 * left out. Worked out once, on the page the tour starts on, and carried along when the tour moves
 * to another page (anchors of the start page are not there).
 */
function visibleOrder(def: TourDef): number[] {
  return def.steps
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !s.target || isVisible(document.querySelector(`[data-tour="${s.target}"]`)))
    .map(({ i }) => i);
}

function buildSteps(def: TourDef, order: number[]): DriveStep[] {
  return order.map((i) => {
    const s = def.steps[i];
    return { element: s.target ? `[data-tour="${s.target}"]` : undefined, popover: { title: s.title, description: s.description } };
  });
}

const stepPath = (def: TourDef, i: number) => def.steps[i]?.path ?? def.homePath;

/** Waits (up to ~3 s) until the page has rendered the anchor of the first step to show (or any anchor). */
async function waitForAnchors(def: TourDef, at: number): Promise<void> {
  const first = def.steps[at]?.target;
  const targets = first ? [first] : (def.steps.map((s) => s.target).filter(Boolean) as string[]);
  for (let i = 0; i < 30; i++) {
    if (targets.some((t) => isVisible(document.querySelector(`[data-tour="${t}"]`)))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Navigation state that carries a running tour to the next page (every page mounts its own layout). */
interface TourNavState {
  startTour?: boolean;
  tourStep?: number;
  tourOrder?: number[];
}
type Want = { mode: "auto" | "manual"; at: number; order?: number[] };

export function useAppTour({ onBeforeStart, onEnd }: Options = {}) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { pathname, state: locState } = useLocation();
  const tourKey: TourKey | null = tourKeyForRole(profile?.role);
  const def = tourKey ? TOURS[tourKey] : null;

  const nav = (locState ?? null) as TourNavState | null;
  const [want, setWant] = useState<Want | null>(() =>
    nav?.tourStep != null ? { mode: "manual", at: nav.tourStep, order: nav.tourOrder } : nav?.startTour ? { mode: "manual", at: 0 } : null,
  );
  // Same layout instance, new page (no remount): pick up a handed-over tour.
  useEffect(() => {
    if (nav?.tourStep != null) setWant((w) => w ?? { mode: "manual", at: nav.tourStep!, order: nav.tourOrder });
  }, [nav?.tourStep, nav?.tourOrder]);
  const runningRef = useRef<Driver | null>(null);
  const unmountingRef = useRef(false);
  const handoffRef = useRef(false);
  const pathnameRef = useRef(pathname);
  const hooksRef = useRef({ onBeforeStart, onEnd });
  useEffect(() => {
    hooksRef.current = { onBeforeStart, onEnd };
    pathnameRef.current = pathname;
  });

  // First visit check, once per account per session.
  useEffect(() => {
    if (!profile || !def) return;
    const seenKey = `gms-tour-checked:${profile.id}:${def.key}`;
    if (sessionStorage.getItem(seenKey)) return;
    let cancelled = false;
    api
      .get<{ items: TourRow[] }>("/api/me/tours")
      .then((d) => {
        if (cancelled) return;
        sessionStorage.setItem(seenKey, "1");
        const done = d.items.some((r) => r.tourKey === def.key && r.version >= def.version);
        if (!done) setWant((w) => w ?? { mode: "auto", at: 0 });
      })
      .catch(() => {
        /* tour is optional: never block the portal */
      });
    return () => {
      cancelled = true;
    };
  }, [profile, def]);

  // Run when requested and the user is on the page of the step to show.
  useEffect(() => {
    if (!want || !def || runningRef.current) return;
    const at = Math.min(Math.max(0, want.at), def.steps.length - 1);
    const page = stepPath(def, at);
    if (!samePath(pathname, page)) {
      if (want.mode === "manual") navigate(page, { state: { tourStep: at, tourOrder: want.order } satisfies TourNavState });
      return; // auto: wait until the user is on the home page
    }
    if (nav?.startTour || nav?.tourStep != null) {
      navigate(pathname, { replace: true, state: null }); // a reload must not replay it again
    }
    let cancelled = false;
    (async () => {
      hooksRef.current.onBeforeStart?.();
      await waitForAnchors(def, at);
      await new Promise((r) => setTimeout(r, 250)); // let a sliding sidebar settle
      if (cancelled || runningRef.current) return;
      const order = want.order?.length ? want.order.filter((i) => def.steps[i]) : visibleOrder(def);
      const steps = buildSteps(def, order);
      if (steps.length === 0) return;
      // First shown step at or after the requested one (that step may be hidden for this role).
      let startIdx = order.findIndex((i) => i >= at);
      if (startIdx < 0) startIdx = steps.length - 1;
      let finished = false;

      // Move to filtered step idx: on the same page in place, else hand the tour over to that page.
      const go = (drv: Driver, idx: number, fallback: () => void) => {
        const orig = order[idx];
        if (orig == null) return fallback();
        const page = stepPath(def, orig);
        if (samePath(pathnameRef.current, page)) return fallback();
        handoffRef.current = true;
        drv.destroy();
        navigate(page, { state: { tourStep: orig, tourOrder: order } satisfies TourNavState });
      };

      const d = driver({
        steps,
        showProgress: true,
        progressText: "{{current}} dari {{total}}",
        nextBtnText: "Selanjutnya",
        prevBtnText: "Kembali",
        doneBtnText: "Selesai",
        showButtons: ["next", "previous"],
        allowClose: true, // Esc = Lewati
        overlayClickBehavior: "none",
        overlayOpacity: 0.55, // the page the step talks about stays readable behind the overlay
        disableActiveInteraction: true,
        smoothScroll: true,
        stagePadding: 6,
        popoverClass: "gms-tour",
        onPopoverRender: (popover, { driver: drv }) => {
          if (drv.isLastStep()) return;
          const skip = document.createElement("button");
          skip.type = "button";
          skip.className = "gms-tour-skip";
          skip.textContent = "Lewati";
          skip.addEventListener("click", () => drv.destroy());
          popover.footerButtons.prepend(skip);
        },
        onNextClick: (_el, _step, { driver: drv }) => {
          if (drv.isLastStep()) {
            finished = true;
            return drv.destroy();
          }
          go(drv, (drv.getActiveIndex() ?? 0) + 1, () => drv.moveNext());
        },
        onPrevClick: (_el, _step, { driver: drv }) => {
          go(drv, (drv.getActiveIndex() ?? 0) - 1, () => drv.movePrevious());
        },
        onDestroyed: () => {
          runningRef.current = null;
          setWant(null);
          if (handoffRef.current) {
            handoffRef.current = false; // continues on the next page
            return;
          }
          if (unmountingRef.current) return; // closed by logout / leaving the portal: not a choice
          hooksRef.current.onEnd?.();
          api
            .post(`/api/me/tours/${def.key}`, { status: finished ? "completed" : "skipped", version: def.version })
            .catch(() => {});
          // Tour over (finished or skipped): back to the home page.
          if (!samePath(pathnameRef.current, def.homePath)) navigate(def.homePath);
        },
      });
      runningRef.current = d;
      d.drive(startIdx);
    })();
    return () => {
      cancelled = true;
    };
  }, [want, def, pathname, nav, navigate]);

  // Close a running tour when the layout unmounts (e.g. logout).
  useEffect(() => {
    unmountingRef.current = false;
    return () => {
      unmountingRef.current = true;
      runningRef.current?.destroy();
    };
  }, []);

  const start = useCallback(() => setWant({ mode: "manual", at: 0 }), []);
  return { available: !!def, start };
}
