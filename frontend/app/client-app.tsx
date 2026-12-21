"use client";

import dynamic from "next/dynamic";

// The workspace reads localStorage and browser routing, so it renders only in the browser.
const Workspace = dynamic(() => import("./workspace"), {
  ssr: false,
  loading: () => (
    <div className="boot-screen" role="status" aria-live="polite">
      <div className="boot-mark" aria-hidden="true" />
      <p>Loading MeriGuard</p>
    </div>
  ),
});

export default function ClientApp() {
  return <Workspace />;
}
