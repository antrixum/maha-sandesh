import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import "./styles/base.css";

// Links from before the React app used hash routes: /#/how, /admin#/subscribers.
if (location.hash.startsWith("#/")) {
  const base = /^\/admin(\/|$)/.test(location.pathname) ? "/admin" : "";
  history.replaceState(null, "", base + location.hash.slice(1));
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
