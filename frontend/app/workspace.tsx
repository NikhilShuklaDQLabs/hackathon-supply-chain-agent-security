"use client";

import { BrowserRouter } from "react-router-dom";
import App from "../src/App";
import { ReviewProvider } from "../src/state";

export default function Workspace() {
  return (
    <BrowserRouter>
      <ReviewProvider>
        <App />
      </ReviewProvider>
    </BrowserRouter>
  );
}
