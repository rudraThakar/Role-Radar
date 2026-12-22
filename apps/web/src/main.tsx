import React from "react";
import { createRoot } from "react-dom/client";

import { warmUpApi } from "./api.js";
import { App } from "./App.js";
import { NicheBoard } from "./NicheBoard.js";
import "./styles.css";

warmUpApi();

createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {window.location.pathname.startsWith("/boards") ? <NicheBoard /> : <App />}
  </React.StrictMode>
);

