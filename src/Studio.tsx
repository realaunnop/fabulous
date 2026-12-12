import { useAction, useMutation, useQuery } from "convex/react";
import { anyApi } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { CameraStage, type CameraHandle } from "./CameraStage";
import { ProductList, StylistChat } from "./Products";
import { garmentSrc, type ProductView, type SessionView, type TraceEvent } from "./types";

function polishCap(events: TraceEvent[]) {
  const step = [...events].reverse().find((event) => event.kind === "edit" || event.kind === "search");
  if (!step) return 28;
  if (step.message.startsWith("Editing the photo again")) return 86;
  if (step.kind === "search") return 92;
  if (step.message === "Edit complete.") return 74;
  if (step.message.startsWith("Editing")) return 62;
  return 40;
}

const api = anyApi;

type ShopFor = "women" | "men" | "either";

type Readiness = { exa: boolean; xai: boolean };

export function Studio({ initialSessionId }: { initialSessionId: string | null }) {
  const cameraRef = useRef<CameraHandle | null>(null);
  const autoPick = useRef<string | null>(null);
  const bodyRatio = useRef(1.45);
  const cutting = useRef<Set<string>>(new Set());
  const fitting = useRef<Set<string>>(new Set());
  const pendingStill = useRef<Blob | null>(null);
  const stillToken = useRef(0);
  const hydrated = useRef(false);
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId);
  const [height, setHeight] = useState("170");
  const [weight, setWeight] = useState("62");
  const [size, setSize] = useState("M");
  const [shopFor, setShopFor] = useState<ShopFor>("either");
  const [note, setNote] = useState("");
  const [localRunning, setLocalRunning] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [frameReady, setFrameReady] = useState(false);
  const [stillTick, setStillTick] = useState(0);
  const [polishLocal, setPolishLocal] = useState(false);
  const [polishPercent, setPolishPercent] = useState(0);
  const [polishHold, setPolishHold] = useState(false);

  const session = useQuery(
    api.stylist.getSession,
    sessionId ? { sessionId } : "skip",
  ) as SessionView | null | undefined;
  const events = (useQuery(
    api.stylist.listEvents,
    sessionId ? { sessionId } : "skip",
  ) ?? []) as TraceEvent[];
  const products = (useQuery(
    api.stylist.listProducts,
    sessionId ? { sessionId } : "skip",
  ) ?? []) as ProductView[];
  const readiness = useQuery(api.stylist.readiness, {}) as Readiness | undefined;

  const createSession = useMutation(api.stylist.createSession);
  const selectProduct = useMutation(api.stylist.selectProduct);
  const run = useAction(api.stylist.run);
  const generateGarment = useAction(api.stylist.generateGarment);
  const generateUploadUrl = useMutation(api.stylist.generateUploadUrl);
  const saveStill = useMutation(api.stylist.saveStill);
  const fitOnPerson = useAction(api.stylist.fitOnPerson);

  useEffect(() => {
    if (!session || hydrated.current) return;
    hydrated.current = true;
    setHeight(String(session.heightCm));
    setWeight(String(session.weightKg));
    setSize(session.size);
    if (session.shopFor === "women" || session.shopFor === "men" || session.shopFor === "either") {
      setShopFor(session.shopFor);
    }
    setNote(session.note ?? "");
  }, [session]);

  useEffect(() => {
    if (!sessionId || products.length === 0 || session?.selectedProductId) return;
    const next = products.find((product) => product.rank === 1) ?? products[0];
    if (!next || autoPick.current === next._id) return;
    autoPick.current = next._id;
    void selectProduct({ sessionId, productId: next._id });
  }, [products, selectProduct, session, sessionId]);

  const running = localRunning || session?.status === "running";
  const selected = products.find((product) => product._id === session?.selectedProductId);

  useEffect(() => {
    if (!sessionId || !frameReady) return;
    const queue = [...products]
      .sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9))
      .filter((product) => {
        const source = product.storedImageUrl || product.imageUrl;
        if (!source) return false;
        if (product.garmentStatus === "cutting" || product.garmentStatus === "ready") return false;
        return !cutting.current.has(product._id);
      })
      .slice(0, 4);
    for (const product of queue) {
      const source = product.storedImageUrl || product.imageUrl;
      if (!source) continue;
      cutting.current.add(product._id);
      void generateGarment({
        sessionId,
        productId: product._id,
        imageUrl: source,
        title: product.title,
        frameAspect: bodyRatio.current,
      }).catch(() => {
        cutting.current.delete(product._id);
      });
    }
  }, [frameReady, generateGarment, products, sessionId]);

  useEffect(() => {
    const blob = pendingStill.current;
    if (!sessionId || !blob || stillTick === 0) return;
    const token = stillTick;
    let cancel = false;
    void (async () => {
      const uploadUrl = (await generateUploadUrl({})) as string;
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": blob.type || "image/jpeg" },
        body: blob,
      });
      if (!response.ok) throw new Error("The captured frame could not be saved.");
      const payload = (await response.json()) as { storageId: string };
      if (cancel || token !== stillToken.current) return;
      await saveStill({ sessionId, stillId: payload.storageId });
    })().catch((error: unknown) => {
      if (!cancel) {
        setLocalError(error instanceof Error ? error.message : "The captured frame could not be saved.");
      }
    });
    return () => {
      cancel = true;
    };
  }, [generateUploadUrl, saveStill, sessionId, stillTick]);

  const polishingNow =
    polishLocal || (selected?.fitStatus === "fitting" && selected.fitStillId === session?.stillId);
  const polished =
    selected?.fitStatus === "ready" && selected.fitStillId === session?.stillId && Boolean(selected.fittedImageUrl);
  const canPolish = Boolean(
    sessionId &&
      session?.stillId &&
      selected &&
      (selected.generatedImageUrl || selected.storedImageUrl || selected.imageUrl) &&
      !polishingNow &&
      !polished,
  );

  useEffect(() => {
    if (!polishingNow) return;
    const cap = polishCap(events);
    const timer = window.setInterval(() => {
      setPolishPercent((current) => {
        const base = current < 4 ? 4 : current;
        return Math.min(cap, base + Math.max(1, Math.round((cap - base) * 0.18)));
      });
    }, 320);
    return () => window.clearInterval(timer);
  }, [events, polishingNow]);

  useEffect(() => {
    if (polishingNow) {
      setPolishHold(true);
      return;
    }
    if (!polishHold) return;
    setPolishPercent(100);
    const timer = window.setTimeout(() => {
      setPolishHold(false);
      setPolishPercent(0);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [polishHold, polishingNow]);
  const problem = session?.error || localError;
  const missingKeys = readiness && (!readiness.exa || !readiness.xai);

  async function findClothes() {
    const heightCm = Number(height);
    const weightKg = Number(weight);
    if (!Number.isFinite(heightCm) || heightCm < 120 || heightCm > 230) {
      setLocalError("Height needs to be between 120 and 230 cm.");
      return;
    }
    if (!Number.isFinite(weightKg) || weightKg < 30 || weightKg > 250) {
      setLocalError("Weight needs to be between 30 and 250 kg.");
      return;
    }
    if (!size.trim()) {
      setLocalError("Add a size.");
      return;
    }
    const imageDataUrl = cameraRef.current?.capture();
    if (!imageDataUrl) {
      setLocalError("The camera is not ready yet. Stay in frame and try again.");
      return;
    }

    setLocalError(null);
    setLocalRunning(true);
    try {
      let id = sessionId;
      if (!id) {
        id = (await createSession({
          heightCm,
          weightKg,
          size: size.trim(),
          shopFor,
          ...(note.trim() ? { note: note.trim() } : {}),
        })) as string;
        setSessionId(id);
        const url = new URL(window.location.href);
        url.searchParams.set("session", id);
        window.history.replaceState({}, "", url);
      }
      await run({
        sessionId: id,
        imageDataUrl,
        heightCm,
        weightKg,
        size: size.trim(),
        shopFor,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "The stylist run failed.");
    } finally {
      setLocalRunning(false);
    }
  }

  async function polish() {
    if (!sessionId || !selected || !session?.stillId || !canPolish) return;
    const key = `${selected._id}:${session.stillId}`;
    if (fitting.current.has(key)) return;
    fitting.current.add(key);
    setPolishPercent(4);
    setPolishLocal(true);
    try {
      await fitOnPerson({ sessionId, productId: selected._id });
    } catch (error) {
      fitting.current.delete(key);
      setLocalError(error instanceof Error ? error.message : "The shirt could not be fitted.");
    } finally {
      setPolishLocal(false);
    }
  }

  function openJury() {
    if (!sessionId) return;
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("watch", sessionId);
    window.open(url.toString(), "fabulous-jury");
  }

  return (
    <main className="shell">
      <CameraStage
        garmentUrl={garmentSrc(selected)}
        fittedUrl={
          selected?.fitStatus === "ready" && selected.fitStillId === session?.stillId
            ? selected.fittedImageUrl
            : null
        }
        polishing={polishingNow || polishHold}
        polishPercent={polishPercent}
        canPolish={canPolish}
        onPolish={() => {
          void polish();
        }}
        statusNote={
          polishingNow
            ? "Polishing this photo."
            : selected && !session?.stillId
              ? "Capture a frame, then press AI polish."
              : selected?.garmentStatus === "cutting"
                ? "Cutting the shirt so Follow can move it."
                : selected?.fitStatus === "error"
                  ? "The polish failed. Press AI polish to try again."
                  : null
        }
        onFrame={(aspect) => {
          bodyRatio.current = aspect;
        }}
        onCommit={(aspect) => {
          bodyRatio.current = aspect;
          setFrameReady(true);
        }}
        onStill={(blob) => {
          pendingStill.current = blob;
          stillToken.current += 1;
          setStillTick(stillToken.current);
        }}
        bind={(handle) => {
          cameraRef.current = handle;
        }}
      />
      <section className="rail">
        <header className="rail-head">
          <div>
            <h1>Fabulous</h1>
            <p className="tagline">Real clothes, on you, before you buy.</p>
          </div>
          <button type="button" className="ghost" onClick={openJury} disabled={!sessionId}>
            Jury screen
          </button>
        </header>

        {missingKeys ? (
          <p className="banner">
            Convex is up, and the run still needs {readiness.exa ? "" : "EXA_API_KEY"}
            {!readiness.exa && !readiness.xai ? " and " : ""}
            {readiness.xai ? "" : "XAI_API_KEY"} set with <code>npx convex env set</code>.
          </p>
        ) : null}

        <form
          className="measure"
          onSubmit={(event) => {
            event.preventDefault();
            void findClothes();
          }}
        >
          <label>
            Height cm
            <input value={height} onChange={(event) => setHeight(event.target.value)} inputMode="decimal" />
          </label>
          <label>
            Weight kg
            <input value={weight} onChange={(event) => setWeight(event.target.value)} inputMode="decimal" />
          </label>
          <label>
            Size
            <input value={size} onChange={(event) => setSize(event.target.value)} maxLength={12} />
          </label>
          <fieldset>
            <legend>Shop for</legend>
            {(["women", "men", "either"] as const).map((option) => (
              <label key={option} className={shopFor === option ? "seg on" : "seg"}>
                <input
                  type="radio"
                  name="shopFor"
                  value={option}
                  checked={shopFor === option}
                  onChange={() => setShopFor(option)}
                />
                {option}
              </label>
            ))}
          </fieldset>
          <label className="note">
            Anything the stylist should know
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="A shirt that looks sharp on a pitch camera"
              maxLength={180}
            />
          </label>
          <button type="submit" className="go" disabled={running}>
            {running ? "Reading the market" : "Find clothes on me"}
          </button>
        </form>

        {problem ? <p className="banner bad">{problem}</p> : null}
        {session?.styleRead ? <p className="read">{session.styleRead}</p> : null}
        {session?.lesson ? (
          <blockquote>
            <span>Remember this</span>
            {session.lesson}
          </blockquote>
        ) : null}

        <StylistChat
          events={events}
          running={running || selected?.garmentStatus === "cutting" || selected?.fitStatus === "fitting"}
        />
        <ProductList
          products={products}
          selectedId={session?.selectedProductId}
          onSelect={(product) => {
            if (!sessionId) return;
            void selectProduct({ sessionId, productId: product._id });
          }}
        />
        <p className="fine">
          Capture a frame, then press AI polish. Follow moves the cut shirt with your shoulders. The
          polished photo stays on Still.
        </p>
      </section>
    </main>
  );
}
