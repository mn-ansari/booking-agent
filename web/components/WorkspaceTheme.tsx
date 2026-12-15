"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import "./workspace-theme.css";

const Appearance = createContext({ black: false, toggle: () => {} });
const preferenceKey = "salon-desk-theme";

export function WorkspaceTheme({ children }: { children: ReactNode }) {
  const [black, setBlack] = useState(false);
  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    function sync() {
      let saved = null;
      try { saved = localStorage.getItem(preferenceKey); } catch {}
      setBlack(saved === "dark" || (saved !== "light" && system.matches));
    }
    sync();
    system.addEventListener("change", sync);
    window.addEventListener("storage", sync);
    return () => {
      system.removeEventListener("change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  function toggle() {
    setBlack(!black);
    try { localStorage.setItem(preferenceKey, black ? "light" : "dark"); } catch {}
  }
  return <Appearance.Provider value={{ black, toggle }}>
    <div className="desk-skin" data-appearance={black ? "black" : "light"}>{children}</div>
  </Appearance.Provider>;
}

export function ThemeSwitch() {
  const { black, toggle } = useContext(Appearance);
  return <button type="button" className="theme-switch" aria-label="Black theme" aria-pressed={black}
    title={black ? "Switch to light theme" : "Switch to black theme"} onClick={toggle}>
    {black ? <Sun size={17}/> : <Moon size={17}/>}
  </button>;
}
