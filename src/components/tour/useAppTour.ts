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

function buildSteps(def: TourDef): DriveStep[] {
  return def.steps
    .filter((s) => !s.target || isVisible(document.querySelector(`[data-tour="${s.target}"]`)))
    .map((s) => ({
      element: s.target ? `[data-tour="${s.target}"]` : undefined,
      popover: { title: s.title, description: s.description },
    }));
}

/** Waits (up to ~3 s) until the page has rendered at least one tour anchor. */
async function waitForAnchors(def: TourDef): Promise<void> {
  const targets = def.steps.map((s) => s.target).filter(Boolean) as string[];
  for (let i = 0; i < 30; i++) {
    if (targets.some((t) => isVisible(document.querySelector(`[data-tour="${t}"]`)))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

export function useAppTour({ onBeforeStart, onEnd }: Options = {}) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { pathname, state: locState } = useLocation();
  const tourKey: TourKey | null = tourKeyForRole(profile?.role);
  const def = tourKey ? TOURS[tourKey] : null;

  // Every page mounts its own layout, so a replay requested on another page is
  // handed over through the navigation state ({ startTour: true }).
  const [want, setWant] = useState<"auto" | "manual" | null>(() =>
    (locState as { startTour?: boolean } | null)?.startTour ? "manual" : null,
  );
  const runningRef = useRef<Driver | null>(null);
  const unmountingRef = useRef(false);
  const hooksRef = useRef({ onBeforeStart, onEnd });
  useEffect(() => {
    hooksRef.current = { onBeforeStart, onEnd };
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
        if (!done) setWant((w) => w ?? "auto");
      })
      .catch(() => {
        /* tour is optional: never block the portal */
      });
    return () => {
      cancelled = true;
    };
  }, [profile, def]);

  // Run when requested and the user is on the tour's page.
  useEffect(() => {
    if (!want || !def || runningRef.current) return;
    if (!samePath(pathname, def.homePath)) {
      if (want === "manual") navigate(def.homePath, { state: { startTour: true } });
      return; // auto: wait until the user is on the home page
    }
    if ((locState as { startTour?: boolean } | null)?.startTour) {
      navigate(pathname, { replace: true, state: null }); // a reload must not replay it again
    }
    let cancelled = false;
    (async () => {
      hooksRef.current.onBeforeStart?.();
      await waitForAnchors(def);
      await new Promise((r) => setTimeout(r, 250)); // let a sliding sidebar settle
      if (cancelled || runningRef.current) return;
      const steps = buildSteps(def);
      if (steps.length === 0) return;
      let finished = false;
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
          if (drv.isLastStep()) finished = true;
          drv.moveNext();
        },
        onDestroyed: () => {
          runningRef.current = null;
          setWant(null);
          if (unmountingRef.current) return; // closed by logout / leaving the portal: not a choice
          hooksRef.current.onEnd?.();
          api
            .post(`/api/me/tours/${def.key}`, { status: finished ? "completed" : "skipped", version: def.version })
            .catch(() => {});
        },
      });
      runningRef.current = d;
      d.drive();
    })();
    return () => {
      cancelled = true;
    };
  }, [want, def, pathname, locState, navigate]);

  // Close a running tour when the layout unmounts (e.g. logout).
  useEffect(() => {
    unmountingRef.current = false;
    return () => {
      unmountingRef.current = true;
      runningRef.current?.destroy();
    };
  }, []);

  const start = useCallback(() => setWant("manual"), []);
  return { available: !!def, start };
}
