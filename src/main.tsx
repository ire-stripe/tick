import { createRoot } from "react-dom/client";
import GlobePreview from "./pages/GlobePreview.tsx";
import "./index.css";
import { applyTheme } from "@/lib/userSettings";

// This branch ships only the globe preview; the full app stays on its own branch.
applyTheme("dark");

createRoot(document.getElementById("root")!).render(<GlobePreview />);
