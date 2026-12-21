import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { applyAppearance, readAppearance, storeAppearance, type Appearance } from "../theme";

export default function AppearanceToggle() {
  const [appearance, setAppearance] = useState<Appearance>(() => readAppearance());

  useEffect(() => {
    applyAppearance(appearance);
  }, [appearance]);

  const next = appearance === "light" ? "dark" : "light";
  return (
    <button
      type="button"
      className="btn-rg"
      onClick={() => {
        storeAppearance(next);
        setAppearance(next);
      }}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
    >
      {appearance === "light" ? <Moon size={15} /> : <Sun size={15} />}
      <span className="hidden sm:inline">{appearance === "light" ? "Dark mode" : "Light mode"}</span>
    </button>
  );
}
