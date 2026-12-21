export type Appearance = "light" | "dark";

export const APPEARANCE_KEY = "meriguard.appearance";

export function readAppearance(): Appearance {
  try {
    return localStorage.getItem(APPEARANCE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyAppearance(appearance: Appearance) {
  document.documentElement.setAttribute("data-appearance", appearance);
  document.documentElement.style.colorScheme = appearance;
}

export function storeAppearance(appearance: Appearance) {
  applyAppearance(appearance);
  try {
    localStorage.setItem(APPEARANCE_KEY, appearance);
  } catch {
    // The selected appearance still applies for this page when storage is unavailable.
  }
}

export const appearanceScript = `(function(){try{var a=localStorage.getItem("${APPEARANCE_KEY}")==="dark"?"dark":"light";document.documentElement.setAttribute("data-appearance",a);document.documentElement.style.colorScheme=a;}catch(e){document.documentElement.setAttribute("data-appearance","light");}})();`;
