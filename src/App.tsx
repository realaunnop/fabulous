import { ConvexProvider, ConvexReactClient } from "convex/react";
import { Studio } from "./Studio";
import { Watch } from "./Watch";

const convexUrl = import.meta.env.VITE_CONVEX_URL as string | undefined;
const client = convexUrl ? new ConvexReactClient(convexUrl) : null;

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const watchId = params.get("watch");

  if (!client) return <Setup />;

  return (
    <ConvexProvider client={client}>
      {watchId ? <Watch sessionId={watchId} /> : <Studio initialSessionId={params.get("session")} />}
    </ConvexProvider>
  );
}

function Setup() {
  return (
    <main className="setup">
      <h1>Fabulous</h1>
      <p className="tagline">Connect Convex, then come back.</p>
      <p>
        The stylist, the listings, and the jury screen all subscribe to one Convex session. Start that
        first so this page can see it.
      </p>
      <ol>
        <li>
          <code>npx convex dev</code>
          <span>Leave it running. It writes VITE_CONVEX_URL into .env.local.</span>
        </li>
        <li>
          <code>npx convex env set EXA_API_KEY your-key</code>
        </li>
        <li>
          <code>npx convex env set XAI_API_KEY your-key</code>
        </li>
        <li>
          <code>npm run dev</code>
          <span>Start Vite after Convex, so it picks up the URL.</span>
        </li>
      </ol>
    </main>
  );
}
