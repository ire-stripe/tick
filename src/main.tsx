import { createRoot } from "react-dom/client";
import GlobePreview from "./pages/GlobePreview.tsx";
import "./index.css";

// This branch ships only the globe preview; the full app stays on its own branch.

createRoot(document.getElementById("root")!).render(<GlobePreview />);
