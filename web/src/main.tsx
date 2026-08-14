import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { MascotChoiceProvider } from "./MascotChoice";
import "./styles.css";
import "./mascot.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MascotChoiceProvider>
      <App />
    </MascotChoiceProvider>
  </React.StrictMode>,
);
