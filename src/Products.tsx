import { useEffect, useRef, useState } from "react";
import type { ProductView, TraceEvent } from "./types";

const kindLabel: Record<string, string> = {
  think: "Thinking",
  edit: "Editing",
  search: "Looking",
  done: "Decision",
  error: "Needs a fix",
};

export function StylistChat({ events, running }: { events: TraceEvent[]; running: boolean }) {
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const latest = events[events.length - 1];
  const editing = running && latest?.kind === "edit" && latest.message.startsWith("Editing");
  const status = editing ? "Editing" : running ? "Thinking" : events.length > 0 ? "Caught up" : "Waiting";

  useEffect(() => {
    const log = logRef.current;
    if (!log || !stick.current) return;
    log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
  }, [events, running]);

  return (
    <section className="chat" aria-label="Fabulous">
      <header className="chat-head">
        <h2>Fabulous</h2>
        <p className="chat-status" aria-live="polite">
          <span className={status === "Waiting" ? "on" : ""}>Waiting</span>
          <span className={status === "Thinking" ? "on" : ""}>Thinking</span>
          <span className={status === "Editing" ? "on" : ""}>Editing</span>
          <span className={status === "Caught up" ? "on" : ""}>Caught up</span>
        </p>
      </header>
      <div
        className="chat-log"
        ref={logRef}
        role="log"
        aria-relevant="additions"
        onScroll={(event) => {
          const log = event.currentTarget;
          stick.current = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
        }}
      >
        {events.length === 0 && !running ? (
          <p className="chat-empty">
            Fabulous answers here as it reads you and searches the market. Open the jury screen and leave it alone.
          </p>
        ) : (
          events.map((event, index) => (
            <ChatLine key={event._id} event={event} stream={index === events.length - 1} />
          ))
        )}
        <div className={running ? "think-slot on" : "think-slot"}>
          <div>
            <div className="bubble thinking" aria-hidden={!running}>
              <span />
              <span />
              <span />
              {editing ? <em>Editing the photo</em> : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function ChatLine({ event, stream }: { event: TraceEvent; stream: boolean }) {
  const [shown, setShown] = useState(stream ? "" : event.message);
  const reduce = usePrefersReducedMotion();

  useEffect(() => {
    if (!stream || reduce) {
      setShown(event.message);
      return;
    }
    let index = 0;
    const step = Math.max(1, Math.ceil(event.message.length / 28));
    const timer = window.setInterval(() => {
      index = Math.min(event.message.length, index + step);
      setShown(event.message.slice(0, index));
      if (index >= event.message.length) window.clearInterval(timer);
    }, 18);
    return () => window.clearInterval(timer);
  }, [event._id, event.message, reduce, stream]);

  const label = kindLabel[event.kind] ?? "Note";
  const partial = shown.length < event.message.length;

  return (
    <article className={`bubble ${event.kind === "error" ? "bad" : ""}`}>
      <p className="bubble-kind">{label}</p>
      <p>
        {shown}
        {partial ? <span className="caret" aria-hidden="true" /> : null}
      </p>
    </article>
  );
}

function usePrefersReducedMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduce(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
  return reduce;
}

function photoSrc(product: ProductView): string | null {
  const src = product.storedImageUrl || product.imageUrl;
  if (!src) return null;
  if (src.includes("convex.cloud") || src.includes("convex.site")) return src;
  if (/logo|icon|\/g\/tps\/|favicon|sprite|\.svg|placeholder|nophoto|no-image|noimage|blank|spacer|1x1/i.test(src)) return null;
  return src;
}

function PickPhoto({ product }: { product: ProductView }) {
  const [failed, setFailed] = useState(false);
  const src = photoSrc(product);
  if (!src || failed) return <span className="swatch">{product.shop.slice(0, 1)}</span>;
  return (
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      onLoad={(event) => {
        const image = event.currentTarget;
        if (image.naturalWidth < 24 || image.naturalHeight < 24) setFailed(true);
      }}
      onError={() => setFailed(true)}
    />
  );
}

export function ProductList({
  products,
  selectedId,
  onSelect,
}: {
  products: ProductView[];
  selectedId?: string;
  onSelect: (product: ProductView) => void;
}) {
  if (products.length === 0) {
    return (
      <p className="empty-picks">
        Shopee and Lazada product pages show up here as the search finds them.
      </p>
    );
  }
  return (
    <ul className="picks">
      {products.map((product) => {
        const selected = product._id === selectedId;
        return (
          <li key={product._id} className={selected ? "pick selected" : "pick"}>
            <button type="button" onClick={() => onSelect(product)}>
              <PickPhoto product={product} />
              <span className="pick-copy">
                <span className="pick-shop">
                  {product.shop}
                  {product.rank ? ` · Pick ${product.rank}` : " · Checking"}
                  {selected ? " · On you" : ""}
                </span>
                <strong>{product.title}</strong>
                {product.price ? <em>{product.price}</em> : null}
                {product.reason ? <small>{product.reason}</small> : null}
              </span>
            </button>
            <a href={product.url} target="_blank" rel="noreferrer">
              Buy on {product.shop}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
