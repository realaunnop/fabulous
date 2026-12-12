import { useMutation, useQuery } from "convex/react";
import { anyApi } from "convex/server";
import { ProductList, StylistChat } from "./Products";
import type { ProductView, SessionView, TraceEvent } from "./types";

const api = anyApi;

export function Watch({ sessionId }: { sessionId: string }) {
  const session = useQuery(api.stylist.getSession, { sessionId }) as SessionView | null | undefined;
  const events = (useQuery(api.stylist.listEvents, { sessionId }) ?? []) as TraceEvent[];
  const products = (useQuery(api.stylist.listProducts, { sessionId }) ?? []) as ProductView[];
  const selectProduct = useMutation(api.stylist.selectProduct);

  if (session === undefined) {
    return (
      <main className="watch">
        <h1>Fabulous</h1>
        <p className="tagline">Subscribing to this session.</p>
      </main>
    );
  }
  if (session === null) {
    return (
      <main className="watch">
        <h1>Fabulous</h1>
        <p className="tagline">This session is not in Convex.</p>
      </main>
    );
  }

  const selected = products.find((product) => product._id === session.selectedProductId);
  const running = session.status === "running" || selected?.fitStatus === "fitting" || selected?.garmentStatus === "cutting";
  const fitted =
    selected?.fitStatus === "ready" && selected.fitStillId === session.stillId ? selected.fittedImageUrl : null;

  return (
    <main className="watch">
      <header>
        <h1>Fabulous</h1>
        <p className="tagline">
          {running ? "The stylist is working." : "Leave this screen alone. It updates when the studio writes."}
        </p>
      </header>
      {fitted ? (
        <figure className="fit">
          <img src={fitted} alt="The shirt fitted on the captured photo" />
          <figcaption>Fitted on the captured frame. The studio’s Follow view stays live.</figcaption>
        </figure>
      ) : null}
      {session.snapshotUrl ? <img className="still" src={session.snapshotUrl} alt="The frame the stylist read" /> : null}
      {session.styleRead ? <p className="read">{session.styleRead}</p> : null}
      {session.lesson ? (
        <blockquote>
          <span>Remember this</span>
          {session.lesson}
        </blockquote>
      ) : null}
      {session.error ? <p className="banner bad">{session.error}</p> : null}
      <StylistChat events={events} running={running} />
      <ProductList
        products={products}
        selectedId={session.selectedProductId}
        onSelect={(product) => {
          void selectProduct({ sessionId, productId: product._id });
        }}
      />
    </main>
  );
}
